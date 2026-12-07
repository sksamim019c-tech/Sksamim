/**
 * DARK MASK AI Coding Safeguards & Architectural Briefs
 *
 * Secret-path guards, dropped-data detection, truncation checks, and citation
 * validation adapted with attribution from MARK LVIII (JARVIS) by FatihMakes
 * (https://github.com/FatihMakes/Mark-LVIII — CC BY-NC 4.0).
 */

import { analyzeCodeDiagnostics } from './diagnostics';
import type { ProposedFilePatch, StudioProject } from './types';

const SECRET_PATH_RE =
  /(^|\/)(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks)|.*(secret|credential|password|passwd|token|api[_-]?keys?).*\.(json|ya?ml|toml|ini|cfg|conf|txt|env|properties|xml))$/i;

const PLACEHOLDER_TRUNCATION_RE =
  /(rest of (the )?(file|code)|remaining code|unchanged code|code unchanged|same as before|existing code here|\.\.\.\s*\(?(?:rest\s+(?:of\s+(?:the\s+)?)?(?:file\s+|code\s+)?)?unchanged)/i;

export function isProtectedPath(rawPath: string): { protected: boolean; reason: string } {
  const clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) {
    return { protected: true, reason: 'Empty file path is not allowed.' };
  }
  if (SECRET_PATH_RE.test(clean)) {
    return {
      protected: true,
      reason: 'Protected secret/credential data file cannot be overwritten by AI.',
    };
  }
  return { protected: false, reason: '' };
}

function extractConfigKeys(relPath: string, text: string): Set<string> | null {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const out = new Set<string>();
      for (const [k, v] of Object.entries(parsed)) {
        out.add(k);
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          for (const sub of Object.keys(v)) {
            out.add(`${k}.${sub}`);
          }
        }
      }
      return out;
    } catch {
      return null;
    }
  }

  if (lower.endsWith('.toml')) {
    const out = new Set<string>();
    let section = '';
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const secMatch = line.match(/^\[([A-Za-z0-9_.-]+)\]$/);
      if (secMatch) {
        section = secMatch[1];
        out.add(section);
        continue;
      }
      const kvMatch = line.match(/^([A-Za-z0-9_.-]+)\s*=/);
      if (kvMatch) {
        out.add(section ? `${section}.${kvMatch[1]}` : kvMatch[1]);
      }
    }
    return out.size > 0 ? out : null;
  }

  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
    const out = new Set<string>();
    let parent = '';
    for (const rawLine of text.split(/\r?\n/)) {
      if (/^\s*#/.test(rawLine) || !rawLine.trim()) continue;
      const topMatch = rawLine.match(/^([A-Za-z0-9_.-]+)\s*:/);
      if (topMatch) {
        parent = topMatch[1];
        out.add(parent);
        continue;
      }
      const childMatch = rawLine.match(/^\s{2,}([A-Za-z0-9_.-]+)\s*:/);
      if (childMatch && parent) {
        out.add(`${parent}.${childMatch[1]}`);
      }
    }
    return out.size > 0 ? out : null;
  }

  return null;
}

/** Detect structured config keys silently dropped when rewriting JSON/YAML/TOML files. */
export function detectDroppedDataKeys(relPath: string, oldContent: string, newContent: string): string[] {
  if (!oldContent || !newContent) return [];
  const before = extractConfigKeys(relPath, oldContent);
  const after = extractConfigKeys(relPath, newContent);
  if (!before || !after) return [];
  const lost: string[] = [];
  for (const key of before) {
    if (!after.has(key)) {
      lost.push(key);
    }
  }
  return lost.sort().slice(0, 12);
}

/** Detect incomplete AI outputs that use "...rest of file unchanged" or truncate large files. */
export function detectTruncatedRewrite(oldContent: string, newContent: string): string {
  const next = String(newContent || '');
  if (!next.trim()) {
    return 'Generated file content is empty.';
  }
  if (PLACEHOLDER_TRUNCATION_RE.test(next) && !PLACEHOLDER_TRUNCATION_RE.test(oldContent || '')) {
    return 'AI returned an ellipsis/unchanged-code placeholder instead of the complete file.';
  }
  if (oldContent && oldContent.length > 2000 && next.length < oldContent.length * 0.3) {
    return `Rewrite collapsed file from ${oldContent.length}B to ${next.length}B (possible truncation).`;
  }
  return '';
}

export function validatePatchSafety(
  project: StudioProject,
  patches: ProposedFilePatch[],
): {
  accepted: ProposedFilePatch[];
  blocked: Array<{ path: string; reason: string }>;
} {
  const existingMap = new Map<string, string>();
  for (const node of project.nodes) {
    if (node.kind === 'file') {
      existingMap.set(node.path, node.content || '');
    }
  }

  const accepted: ProposedFilePatch[] = [];
  const blocked: Array<{ path: string; reason: string }> = [];

  for (const patch of patches) {
    const prot = isProtectedPath(patch.path);
    if (prot.protected) {
      blocked.push({ path: patch.path, reason: prot.reason });
      continue;
    }
    const prevContent = existingMap.get(patch.path) ?? '';
    const truncReason = detectTruncatedRewrite(prevContent, patch.content);
    if (truncReason) {
      blocked.push({ path: patch.path, reason: truncReason });
      continue;
    }
    if (prevContent) {
      const dropped = detectDroppedDataKeys(patch.path, prevContent, patch.content);
      if (dropped.length > 0) {
        blocked.push({
          path: patch.path,
          reason: `Rewrite silently dropped config key(s): ${dropped.join(', ')}`,
        });
        continue;
      }
    }
    accepted.push(patch);
  }

  return { accepted, blocked };
}

/** Deterministic architecture brief injected into multi-file prompts so modules stay consistent. */
export function buildProjectBriefSummary(project: StudioProject): string {
  const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));
  const entryCandidates = files
    .map((f) => f.path)
    .filter((p) => /^(index\.html|main\.py|app\.js|src\/index\.|src\/App\.|src\/Main\.java)/i.test(p));

  const pkgFile = files.find((f) => f.path === 'package.json');
  const reqFile = files.find((f) => f.path === 'requirements.txt');
  const exportSignatures: string[] = [];

  for (const f of files.slice(0, 20)) {
    const text = f.content || '';
    const matches = text.match(/^(?:export\s+(?:async\s+)?function|export\s+const|def\s+|class\s+|public\s+class\s+)[A-Za-z0-9_]+/gm);
    if (matches && matches.length > 0) {
      exportSignatures.push(`${f.path}: ${matches.slice(0, 6).join(', ')}`);
    }
  }

  let errorCount = 0;
  for (const f of files) {
    errorCount += analyzeCodeDiagnostics(f.content || '', f.language || 'text').filter(
      (d) => d.severity === 'error',
    ).length;
  }

  const lines = [
    `Project Brief: ${project.name} (${project.template})`,
    `Entry Point(s): ${entryCandidates.join(', ') || project.activePath || '(none)'}`,
    `Source Files: ${files.length} | Static Errors: ${errorCount}`,
  ];
  if (pkgFile?.content) {
    lines.push(`package.json present (${pkgFile.content.length}B)`);
  }
  if (reqFile?.content) {
    lines.push(`requirements.txt present (${reqFile.content.trim().split('\n').length} packages)`);
  }
  if (exportSignatures.length > 0) {
    lines.push(`Key Exports / Symbols:\n${exportSignatures.slice(0, 10).map((s) => `- ${s}`).join('\n')}`);
  }
  return lines.join('\n');
}

/**
 * Mark-LVIII citation guardrail: every [n] or [n, m] citation in research output
 * must reference a real verified source index, otherwise it is replaced with [?].
 */
export function fixInvalidCitations(body: string, validIndices: Set<number>): string {
  return String(body || '').replace(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g, (_full, inner: string) => {
    const parts = inner.split(',').map((s) => s.trim());
    const checked = parts.map((p) => {
      const n = Number(p);
      return Number.isInteger(n) && validIndices.has(n) ? p : '?';
    });
    return `[${checked.join(', ')}]`;
  });
}
