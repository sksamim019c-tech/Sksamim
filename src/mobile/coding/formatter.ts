import type { LanguageId } from './types';

function expandBraceLines(code: string): string {
  const normalized = code.replace(/\r\n/g, '\n');
  if (normalized.includes('\n')) return normalized;
  let out = '';
  let inQuote: string | null = null;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuote) {
      out += ch;
      if (ch === '\\' && i + 1 < normalized.length) {
        out += normalized[++i];
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inQuote = ch;
      out += ch;
      continue;
    }
    if (ch === '{') {
      out += '{\n';
    } else if (ch === '}') {
      out += '\n}\n';
    } else if (ch === ';') {
      out += ';\n';
    } else {
      out += ch;
    }
  }
  return out;
}

function formatBraceLanguage(code: string, indentUnit: string): string {
  const normalized = expandBraceLines(code);
  const lines = normalized.split('\n');
  const out: string[] = [];
  let level = 0;

  for (let rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') {
        out.push('');
      }
      continue;
    }

    const startsWithClosing = /^[}\])]/.test(trimmed);
    if (startsWithClosing && level > 0) {
      level -= 1;
    }

    const prefix = indentUnit.repeat(level);
    out.push(`${prefix}${trimmed}`);

    // Count net brace balance ignoring quoted strings and line comments.
    let scrubbed = trimmed
      .replace(/\/\/.*$/, '')
      .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '');
    const opens = (scrubbed.match(/\{/g) || []).length;
    const closes = (scrubbed.match(/\}/g) || []).length;
    let delta = opens - closes;
    if (startsWithClosing && trimmed.startsWith('}')) {
      delta += 1;
    }
    level = Math.max(0, level + delta);
  }

  return out.join('\n').replace(/\n+$/, '\n');
}

function formatHtmlCode(code: string, indentUnit: string): string {
  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let depth = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }

    const isClosing = /^<\/[a-zA-Z0-9-]+>/.test(trimmed);
    if (isClosing && depth > 0) depth -= 1;

    out.push(`${indentUnit.repeat(depth)}${trimmed}`);

    const openMatch = trimmed.match(/^<([a-zA-Z0-9-]+)(?:\s|>|$)/);
    if (openMatch && !trimmed.startsWith('</') && !trimmed.startsWith('<!')) {
      const tag = openMatch[1].toLowerCase();
      const selfClosing = trimmed.endsWith('/>') || voidTags.has(tag);
      const inlineClose = new RegExp(`</${tag}>\\s*$`, 'i').test(trimmed);
      if (!selfClosing && !inlineClose) {
        depth += 1;
      }
    }
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

function formatPythonCode(code: string, tabSize: number): string {
  const indentUnit = ' '.repeat(Math.max(2, tabSize));
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  return (
    lines
      .map((line) => {
        const leadingMatch = line.match(/^[\t ]*/);
        const leading = leadingMatch ? leadingMatch[0].replace(/\t/g, indentUnit) : '';
        const body = line.slice(leadingMatch ? leadingMatch[0].length : 0).replace(/\s+$/, '');
        if (!body) return '';
        return `${leading}${body}`;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\n+$/, '') + '\n'
  );
}

export function formatCodeForLanguage(
  code: string,
  language: LanguageId,
  tabSize = 2,
): string {
  const unit = ' '.repeat(Math.max(2, tabSize));
  if (language === 'json') {
    try {
      return `${JSON.stringify(JSON.parse(code), null, Math.max(2, tabSize))}\n`;
    } catch {
      return code;
    }
  }
  if (language === 'html') {
    return formatHtmlCode(code, unit);
  }
  if (language === 'python') {
    return formatPythonCode(code, Math.max(4, tabSize));
  }
  if (
    language === 'css' ||
    language === 'javascript' ||
    language === 'kotlin' ||
    language === 'java' ||
    language === 'c' ||
    language === 'cpp'
  ) {
    return formatBraceLanguage(code, unit);
  }
  return code
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n');
}
