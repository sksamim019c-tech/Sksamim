import type { CodeDiagnostic, LanguageId } from './types';

function lineColToOffset(text: string, line: number, col: number): { from: number; to: number } {
  const lines = text.split('\n');
  const clampedLine = Math.max(1, Math.min(lines.length, line));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i++) {
    offset += lines[i].length + 1;
  }
  const lineText = lines[clampedLine - 1] || '';
  const from = Math.min(text.length, offset + Math.max(0, col - 1));
  const to = Math.min(text.length, Math.max(from + 1, offset + lineText.length));
  return { from, to };
}

function checkBalancedDelimiters(text: string, languageLabel: string): CodeDiagnostic[] {
  const diags: CodeDiagnostic[] = [];
  const stack: Array<{ ch: string; offset: number; line: number; col: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closingToOpen: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let line = 1;
  let col = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] || '';

    if (ch === '\n') {
      inLineComment = false;
      line += 1;
      col = 1;
      continue;
    }

    if (inLineComment) {
      col += 1;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
        col += 2;
      } else {
        col += 1;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') {
        i += 1;
        col += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      col += 1;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i += 1;
        col += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      col += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      col += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      col += 2;
      continue;
    }
    if (ch === "'" ) {
      inSingle = true;
      col += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      col += 1;
      continue;
    }

    if (pairs[ch]) {
      stack.push({ ch, offset: i, line, col });
    } else if (closingToOpen[ch]) {
      const top = stack[stack.length - 1];
      if (!top || top.ch !== closingToOpen[ch]) {
        diags.push({
          from: i,
          to: Math.min(text.length, i + 1),
          line,
          col,
          severity: 'error',
          message: `Unexpected closing "${ch}" in ${languageLabel}.`,
        });
      } else {
        stack.pop();
      }
    }
    col += 1;
  }

  for (const unclosed of stack) {
    diags.push({
      from: unclosed.offset,
      to: Math.min(text.length, unclosed.offset + 1),
      line: unclosed.line,
      col: unclosed.col,
      severity: 'error',
      message: `Unclosed "${unclosed.ch}" opened at line ${unclosed.line}.`,
    });
  }

  return diags;
}

export interface FileMetadataInspection {
  encoding: 'UTF-8' | 'UTF-8 BOM' | 'ASCII' | 'Binary/Control';
  lineEnding: 'LF' | 'CRLF' | 'Mixed' | 'Single-line';
  lineCount: number;
  wordCount: number;
  charCount: number;
  byteCount: number;
  controlCharCount: number;
}

export function inspectFileMetadata(text: string): FileMetadataInspection {
  const safe = String(text || '');
  const hasBom = safe.charCodeAt(0) === 0xfeff;
  const hasCrlf = /\r\n/.test(safe);
  const strippedCrlf = safe.replace(/\r\n/g, '');
  const hasBareLf = /\n/.test(strippedCrlf);
  const lineEnding: FileMetadataInspection['lineEnding'] =
    hasCrlf && hasBareLf
      ? 'Mixed'
      : hasCrlf
        ? 'CRLF'
        : safe.includes('\n')
          ? 'LF'
          : 'Single-line';

  let controlCharCount = 0;
  let nonAscii = false;
  for (let i = 0; i < safe.length; i++) {
    const code = safe.charCodeAt(i);
    if (code > 127) nonAscii = true;
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
      controlCharCount += 1;
    }
  }
  const encoding: FileMetadataInspection['encoding'] = controlCharCount > 0
    ? 'Binary/Control'
    : hasBom
      ? 'UTF-8 BOM'
      : nonAscii
        ? 'UTF-8'
        : 'ASCII';

  const lines = safe.length ? safe.split('\n') : [];
  const words = safe.trim() ? safe.trim().split(/\s+/).length : 0;
  const byteCount = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(safe).length : safe.length;

  return {
    encoding,
    lineEnding,
    lineCount: lines.length,
    wordCount: words,
    charCount: safe.length,
    byteCount,
    controlCharCount,
  };
}

export function analyzeCodeDiagnostics(text: string, language: LanguageId): CodeDiagnostic[] {
  if (!text.trim()) return [];

  if (language === 'json') {
    try {
      const parsed = JSON.parse(text);
      const diags: CodeDiagnostic[] = [];
      if (parsed && typeof parsed === 'object' && ('dependencies' in parsed || 'devDependencies' in parsed || 'scripts' in parsed)) {
        const deps = parsed.dependencies;
        if (deps && typeof deps === 'object') {
          for (const [k, v] of Object.entries(deps)) {
            if (typeof v !== 'string' || !v.trim()) {
              diags.push({
                from: 0,
                to: Math.min(text.length, 40),
                line: 1,
                col: 1,
                severity: 'warning',
                message: `Dependency "${k}" in package.json should specify a valid version string.`,
              });
            }
          }
        }
      }
      return diags;
    } catch (err: any) {
      const msg = String(err?.message || 'Invalid JSON syntax');
      return [
        {
          from: 0,
          to: Math.min(text.length, 40),
          line: 1,
          col: 1,
          severity: 'error',
          message: msg,
        },
      ];
    }
  }

  if (language === 'javascript') {
    try {
      // Syntax-check only without executing user code.
      new Function(text);
      return [];
    } catch (err: any) {
      const msg = String(err?.message || 'JavaScript syntax error');
      const match = String(err?.stack || '').match(/<anonymous>:(\d+):(\d+)/);
      const line = match ? Math.max(1, Number(match[1]) - 2) : 1;
      const col = match ? Number(match[2]) : 1;
      const range = lineColToOffset(text, line, col);
      return [
        {
          ...range,
          line,
          col,
          severity: 'error',
          message: msg,
        },
      ];
    }
  }

  if (language === 'html' || language === 'xml') {
    const voidTags = new Set([
      'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
      'link', 'meta', 'param', 'source', 'track', 'wbr',
    ]);
    const isHtml = language === 'html';
    const diags: CodeDiagnostic[] = [];
    const stack: Array<{ tag: string; offset: number; line: number }> = [];
    const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:_-]*)([^>]*)>/g;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(text)) !== null) {
      const raw = match[0];
      const tag = isHtml ? match[1].toLowerCase() : match[1];
      const attrChunk = match[2] || '';
      const offset = match.index;
      const line = text.slice(0, offset).split('\n').length;
      if (raw.startsWith('<!') || raw.startsWith('<?')) continue;

      if (!raw.startsWith('</') && !isHtml) {
        // Strict XML attribute validation: catch unquoted attributes & duplicate attribute names
        const seenAttrs = new Set<string>();
        const cleanedAttrs = attrChunk.replace(/\/$/, '').trim();
        const attrPairRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"[^"]*"|'[^']*'|([^\s"'=<>`]+))/g;
        let aMatch: RegExpExecArray | null;
        while ((aMatch = attrPairRe.exec(cleanedAttrs)) !== null) {
          const attrName = aMatch[1];
          if (seenAttrs.has(attrName)) {
            const range = lineColToOffset(text, line, 1);
            diags.push({
              ...range,
              line,
              col: 1,
              severity: 'error',
              message: `Duplicate XML attribute "${attrName}" on <${tag}>.`,
            });
          }
          seenAttrs.add(attrName);
          if (aMatch[2] !== undefined) {
            const range = lineColToOffset(text, line, 1);
            diags.push({
              ...range,
              line,
              col: 1,
              severity: 'error',
              message: `Unquoted XML attribute value for "${attrName}" on <${tag}>.`,
            });
          }
        }
      }

      if ((isHtml && voidTags.has(tag)) || raw.endsWith('/>')) continue;
      if (raw.startsWith('</')) {
        const top = stack[stack.length - 1];
        if (!top || top.tag !== tag) {
          diags.push({
            from: offset,
            to: offset + raw.length,
            line,
            col: 1,
            severity: 'error',
            message: `Mismatched closing tag </${tag}>${top ? ` (expected </${top.tag}>)` : ''}.`,
          });
        } else {
          stack.pop();
        }
      } else {
        stack.push({ tag, offset, line });
      }
    }
    for (const open of stack) {
      diags.push({
        from: open.offset,
        to: Math.min(text.length, open.offset + open.tag.length + 2),
        line: open.line,
        col: 1,
        severity: isHtml ? 'warning' : 'error',
        message: `Unclosed <${open.tag}> tag from line ${open.line}.`,
      });
    }
    return diags;
  }

  if (language === 'python') {
    const diags: CodeDiagnostic[] = [];
    const lines = text.split('\n');
    const blockHeader = /^\s*(def|class|if|elif|else|for|while|try|except|finally|with|async\s+def|async\s+for|async\s+with)\b.*$/;
    lines.forEach((lineStr, idx) => {
      const trimmed = lineStr.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      if (trimmed.includes('\t') && /^ +/.test(lineStr)) {
        const range = lineColToOffset(text, idx + 1, 1);
        diags.push({
          ...range,
          line: idx + 1,
          col: 1,
          severity: 'warning',
          message: 'Mixed tabs and spaces in indentation.',
        });
      }
      if (blockHeader.test(lineStr) && !trimmed.endsWith(':') && !trimmed.endsWith('\\') && !trimmed.includes('#')) {
        const openParens = (trimmed.match(/[([]/g) || []).length;
        const closeParens = (trimmed.match(/[)\]]/g) || []).length;
        if (openParens === closeParens) {
          const range = lineColToOffset(text, idx + 1, 1);
          diags.push({
            ...range,
            line: idx + 1,
            col: lineStr.length,
            severity: 'error',
            message: 'Missing ":" at end of Python block header.',
          });
        }
      }
    });
    return [...diags, ...checkBalancedDelimiters(text, 'Python')];
  }

  if (language === 'css' || language === 'java' || language === 'kotlin' || language === 'c' || language === 'cpp') {
    const label = language === 'cpp' ? 'C++' : language === 'kotlin' ? 'Kotlin' : language.toUpperCase();
    const diags = checkBalancedDelimiters(text, label);
    if (language === 'c' || language === 'cpp') {
      const lines = text.split('\n');
      lines.forEach((lineStr, idx) => {
        const t = lineStr.trim();
        if (
          t &&
          !t.startsWith('#') &&
          !t.startsWith('//') &&
          !t.startsWith('/*') &&
          !t.startsWith('*') &&
          /^(return|printf|std::cout)\b/.test(t) &&
          !t.endsWith(';') &&
          !t.endsWith('{') &&
          !t.endsWith('\\')
        ) {
          const range = lineColToOffset(text, idx + 1, 1);
          diags.push({
            ...range,
            line: idx + 1,
            col: lineStr.length,
            severity: 'warning',
            message: `Statement may be missing a trailing ";" on line ${idx + 1}.`,
          });
        }
      });
    }
    return diags;
  }

  if (language === 'sql') {
    const diags = checkBalancedDelimiters(text, 'SQL');
    const trimmed = text.replace(/--.*$/gm, '').trim();
    if (
      trimmed &&
      /^(CREATE|INSERT|UPDATE|DELETE|SELECT|ALTER|DROP)\b/i.test(trimmed) &&
      !trimmed.endsWith(';')
    ) {
      const lines = text.split('\n');
      const lastLine = Math.max(1, lines.length);
      const range = lineColToOffset(text, lastLine, 1);
      diags.push({
        ...range,
        line: lastLine,
        col: (lines[lastLine - 1] || '').length,
        severity: 'warning',
        message: 'SQL statement may be missing a trailing ";".',
      });
    }
    return diags;
  }

  if (language === 'text' || language === 'markdown') {
    const meta = inspectFileMetadata(text);
    const diags: CodeDiagnostic[] = [];
    if (meta.controlCharCount > 0) {
      diags.push({
        from: 0,
        to: Math.min(text.length, 40),
        line: 1,
        col: 1,
        severity: 'warning',
        message: `Detected ${meta.controlCharCount} invisible/control character(s) (${meta.encoding}).`,
      });
    }
    if (meta.lineEnding === 'Mixed') {
      diags.push({
        from: 0,
        to: Math.min(text.length, 40),
        line: 1,
        col: 1,
        severity: 'info',
        message: 'Mixed LF and CRLF line endings detected.',
      });
    }
    const lines = text.split('\n');
    let logHits = 0;
    for (let i = 0; i < lines.length && logHits < 5; i++) {
      if (/\b(?:FATAL|ERROR|Unhandled|Traceback|Exception)\b/.test(lines[i])) {
        const range = lineColToOffset(text, i + 1, 1);
        diags.push({
          ...range,
          line: i + 1,
          col: 1,
          severity: 'info',
          message: `Log alert on line ${i + 1}: ${lines[i].trim().slice(0, 90)}`,
        });
        logHits += 1;
      }
    }
    return diags;
  }

  return [];
}
