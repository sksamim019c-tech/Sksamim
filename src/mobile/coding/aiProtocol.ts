import { getMobileBridge } from '../mobileTypes';
import { analyzeCodeDiagnostics } from './diagnostics';
import { normalizeVirtualPath, upsertVirtualNode } from './storage';
import {
  inferLanguageFromPath,
  type CodingMessage,
  type LanguageId,
  type ProposedFilePatch,
  type StudioProject,
} from './types';

export function buildWorkspaceContext(
  project: StudioProject,
  selectedCode?: string,
  terminalTail?: string[],
): string {
  const files = project.nodes.filter((n) => n.kind === 'file');
  const fileTree = project.nodes
    .map((n) => (n.kind === 'folder' ? `${n.path}/` : `${n.path} (${(n.content || '').length}B)`))
    .slice(0, 60)
    .join('\n');

  const activeFile = project.activePath
    ? files.find((f) => f.path === project.activePath)
    : undefined;

  const parts: string[] = [
    `Project: ${project.name} (template: ${project.template})`,
    `Files:\n${fileTree || '(empty project)'}`,
  ];

  if (activeFile) {
    const content = activeFile.content || '';
    const diags = analyzeCodeDiagnostics(content, activeFile.language || 'text');
    parts.push(
      `Active File: ${activeFile.path} (${activeFile.language || 'text'})`,
      `Active File Code:\n\`\`\`${activeFile.language || 'text'}\n${content.slice(0, 12_000)}\n\`\`\``,
    );
    if (diags.length) {
      parts.push(
        `Current Editor Diagnostics:\n${diags
          .slice(0, 10)
          .map((d) => `- Line ${d.line} [${d.severity}]: ${d.message}`)
          .join('\n')}`,
      );
    }
  }

  if (selectedCode && selectedCode.trim()) {
    parts.push(`Selected Code Snippet:\n\`\`\`\n${selectedCode.trim().slice(0, 4_000)}\n\`\`\``);
  }

  if (terminalTail && terminalTail.length) {
    parts.push(`Recent Terminal Output:\n${terminalTail.slice(-6).join('\n').slice(0, 2_500)}`);
  }

  // Include secondary key files (up to 3 smaller files) for cross-file awareness
  const secondaryFiles = files
    .filter((f) => f.path !== activeFile?.path && !f.path.startsWith('dist/'))
    .slice(0, 3);
  for (const sf of secondaryFiles) {
    parts.push(
      `Related File (${sf.path}):\n\`\`\`${sf.language || 'text'}\n${(sf.content || '').slice(0, 3_000)}\n\`\`\``,
    );
  }

  return parts.join('\n\n');
}

function mapFenceToLanguage(rawFence: string, path: string): LanguageId {
  const f = rawFence.trim().toLowerCase();
  if (f === 'html' || f === 'htm') return 'html';
  if (f === 'css') return 'css';
  if (f === 'js' || f === 'javascript' || f === 'jsx') return 'javascript';
  if (f === 'py' || f === 'python') return 'python';
  if (f === 'java') return 'java';
  if (f === 'cpp' || f === 'c++' || f === 'cxx') return 'cpp';
  if (f === 'c') return 'c';
  if (f === 'json') return 'json';
  if (f === 'md' || f === 'markdown') return 'markdown';
  return inferLanguageFromPath(path);
}

/** Extract `FILE: path/to/file.ext` + fenced code blocks for 1-click file application. */
export function extractProposedFilePatches(
  replyText: string,
  fallbackActivePath: string | null,
): ProposedFilePatch[] {
  const patches: ProposedFilePatch[] = [];
  const seenPaths = new Set<string>();

  const explicitPattern =
    /(?:^|\n)(?:\*\*|###?\s*)?(?:FILE|File|Path)\s*:\s*`?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)`?\*{0,2}\s*\n+```([A-Za-z0-9+-]*)\n([\s\S]*?)```/g;

  let match: RegExpExecArray | null;
  while ((match = explicitPattern.exec(replyText)) !== null) {
    try {
      const safePath = normalizeVirtualPath(match[1]);
      if (!safePath || seenPaths.has(safePath)) continue;
      seenPaths.add(safePath);
      patches.push({
        path: safePath,
        language: mapFenceToLanguage(match[2] || '', safePath),
        content: match[3],
      });
    } catch {
      /* ignore invalid path */
    }
  }

  if (patches.length === 0 && fallbackActivePath) {
    const singleFence = /```([A-Za-z0-9+-]*)\n([\s\S]*?)```/g;
    const fenceMatches: Array<{ lang: string; code: string }> = [];
    while ((match = singleFence.exec(replyText)) !== null) {
      fenceMatches.push({ lang: match[1] || '', code: match[2] });
    }
    if (fenceMatches.length === 1 && fenceMatches[0].code.trim().length > 10) {
      patches.push({
        path: fallbackActivePath,
        language: mapFenceToLanguage(fenceMatches[0].lang, fallbackActivePath),
        content: fenceMatches[0].code,
      });
    }
  }

  return patches;
}

export function applyPatchesToProject(
  project: StudioProject,
  patches: ProposedFilePatch[],
): StudioProject {
  let nodes = [...project.nodes];
  const openPaths = [...project.openPaths];
  let lastPath = project.activePath;

  for (const patch of patches) {
    const safePath = normalizeVirtualPath(patch.path);
    if (!safePath) continue;
    nodes = upsertVirtualNode(nodes, safePath, 'file', patch.content);
    if (!openPaths.includes(safePath)) {
      openPaths.push(safePath);
    }
    lastPath = safePath;
  }

  return {
    ...project,
    nodes,
    openPaths,
    activePath: lastPath,
    updatedAt: Date.now(),
  };
}

/** Build natural spoken text summarizing AI coding responses without reading raw symbols aloud. */
export function buildSpokenCodingSummary(replyText: string): string {
  const withoutBlocks = replyText
    .replace(/```[\s\S]*?```/g, ' Code has been generated and is ready in the editor. ')
    .replace(/(?:FILE|File|Path)\s*:\s*`?[A-Za-z0-9_./-]+`?/g, '')
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutBlocks) {
    return 'Code is ready in Coding Studio. You can apply it to your project or review the editor.';
  }
  return withoutBlocks.slice(0, 1400);
}

export async function requestCodingAssistant(params: {
  id: string;
  prompt: string;
  history: CodingMessage[];
  context: string;
  model: string;
  language: string;
  speakReply: boolean;
  onChunk?: (partial: string) => void;
}): Promise<{ text: string; viaNative: boolean }> {
  const bridge = getMobileBridge();
  if (bridge?.codingChat) {
    return { text: '', viaNative: true };
  }

  const res = await fetch('/api/coding-studio/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: params.id,
      prompt: params.prompt,
      history: params.history
        .filter((m) => m.role === 'user' || m.role === 'model')
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text })),
      context: params.context,
      model: params.model,
      language: params.language,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Coding Assistant failed (HTTP ${res.status}).`);
  }
  return {
    text: String(payload.text || '').trim(),
    viaNative: false,
  };
}
