import { getMobileBridge } from '../mobileTypes';
import {
  DEFAULT_STUDIO_SETTINGS,
  inferLanguageFromPath,
  type CodingStudioPersistedState,
  type ProjectTemplateId,
  type StudioNode,
  type StudioProject,
} from './types';

const CODING_STORAGE_KEY = 'darkmask.coding.studio.v1';

export function makeNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `node_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Reject path traversal, leading slashes, Windows drive prefixes and empty segments. */
export function normalizeVirtualPath(rawPath: string): string {
  const cleaned = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
  if (!cleaned) return '';
  if (/^[a-zA-Z]:/.test(cleaned)) {
    throw new Error('Drive letters are not allowed in project paths.');
  }
  const parts = cleaned.split('/').filter(Boolean);
  if (!parts.length) return '';
  for (const part of parts) {
    if (part === '.' || part === '..' || /[\0<>:"|?*]/.test(part)) {
      throw new Error(`Invalid path segment "${part}".`);
    }
  }
  return parts.join('/');
}

export function getParentPath(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '';
}

export function getBaseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function createStarterProject(
  template: ProjectTemplateId = 'web-app',
  customName?: string,
): StudioProject {
  const now = Date.now();
  const id = makeNodeId();
  if (template === 'python-cli') {
    return {
      id,
      name: customName?.trim() || 'Python Algorithm Lab',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.py', 'README.md'],
      activePath: 'main.py',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.py',
          path: 'main.py',
          kind: 'file',
          language: 'python',
          updatedAt: now,
          content: [
            '# DARK MASK AI — Python Workspace (SK Sefa Official)',
            'def fibonacci(limit: int) -> list[int]:',
            '    seq = [0, 1]',
            '    while len(seq) < limit:',
            '        seq.append(seq[-1] + seq[-2])',
            '    return seq[:limit]',
            '',
            'if __name__ == "__main__":',
            '    numbers = fibonacci(10)',
            '    print("Fibonacci:", numbers)',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'README.md',
          path: 'README.md',
          kind: 'file',
          language: 'markdown',
          updatedAt: now,
          content: '# Python Algorithm Lab\n\nEdit `main.py`, ask the AI Coding Assistant to generate modules, or export as ZIP.\n',
        },
      ],
    };
  }

  if (template === 'java-cli') {
    return {
      id,
      name: customName?.trim() || 'Java Core App',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['src/Main.java'],
      activePath: 'src/Main.java',
      nodes: [
        { id: makeNodeId(), name: 'src', path: 'src', kind: 'folder', updatedAt: now },
        {
          id: makeNodeId(),
          name: 'Main.java',
          path: 'src/Main.java',
          kind: 'file',
          language: 'java',
          updatedAt: now,
          content: [
            'public class Main {',
            '    public static void main(String[] args) {',
            '        String studio = "DARK MASK AI Coding Studio";',
            '        System.out.println("Initialized: " + studio);',
            '    }',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'c-app') {
    return {
      id,
      name: customName?.trim() || 'C Systems Utility',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.c'],
      activePath: 'main.c',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.c',
          path: 'main.c',
          kind: 'file',
          language: 'c',
          updatedAt: now,
          content: [
            '#include <stdio.h>',
            '',
            'int main(void) {',
            '    printf("DARK MASK AI — C Workspace Ready\\n");',
            '    return 0;',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'cpp-app') {
    return {
      id,
      name: customName?.trim() || 'C++ Engine Core',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.cpp'],
      activePath: 'main.cpp',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.cpp',
          path: 'main.cpp',
          kind: 'file',
          language: 'cpp',
          updatedAt: now,
          content: [
            '#include <iostream>',
            '#include <vector>',
            '',
            'int main() {',
            '    std::vector<int> values = {2, 4, 8, 16};',
            '    for (int v : values) {',
            '        std::cout << v << " ";',
            '    }',
            '    std::cout << std::endl;',
            '    return 0;',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  return {
    id,
    name: customName?.trim() || 'Nova Web Starter',
    template: 'web-app',
    createdAt: now,
    updatedAt: now,
    openPaths: ['index.html', 'styles.css', 'app.js'],
    activePath: 'index.html',
    nodes: [
      {
        id: makeNodeId(),
        name: 'index.html',
        path: 'index.html',
        kind: 'file',
        language: 'html',
        updatedAt: now,
        content: [
          '<!DOCTYPE html>',
          '<html lang="en">',
          '<head>',
          '  <meta charset="UTF-8" />',
          '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
          '  <title>DARK MASK Studio App</title>',
          '  <link rel="stylesheet" href="styles.css" />',
          '</head>',
          '<body>',
          '  <main class="shell">',
          '    <span class="tag">LIVE PREVIEW</span>',
          '    <h1>Nova Interactive Counter</h1>',
          '    <p id="subtitle">Built inside DARK MASK AI Coding Studio</p>',
          '    <div class="card">',
          '      <div class="readout" id="count">0</div>',
          '      <div class="actions">',
          '        <button id="dec" type="button">-1</button>',
          '        <button id="reset" type="button">Reset</button>',
          '        <button id="inc" type="button">+1</button>',
          '      </div>',
          '    </div>',
          '  </main>',
          '  <script src="app.js"></script>',
          '</body>',
          '</html>',
        ].join('\n'),
      },
      {
        id: makeNodeId(),
        name: 'styles.css',
        path: 'styles.css',
        kind: 'file',
        language: 'css',
        updatedAt: now,
        content: [
          ':root {',
          '  color-scheme: dark;',
          '  --bg: #070b14;',
          '  --card: #0f172a;',
          '  --accent: #22d3ee;',
          '  --text: #f8fafc;',
          '}',
          '* { box-sizing: border-box; margin: 0; padding: 0; }',
          'body {',
          '  min-height: 100vh;',
          '  display: grid;',
          '  place-items: center;',
          '  background: radial-gradient(circle at top, #0e2239 0%, var(--bg) 68%);',
          '  color: var(--text);',
          '  font-family: system-ui, -apple-system, sans-serif;',
          '  padding: 20px;',
          '}',
          '.shell { width: min(100%, 380px); text-align: center; }',
          '.tag { font-size: 11px; letter-spacing: 0.16em; color: var(--accent); font-weight: 700; }',
          'h1 { margin-top: 8px; font-size: 24px; }',
          'p { margin-top: 6px; font-size: 13px; color: #94a3b8; }',
          '.card {',
          '  margin-top: 20px;',
          '  background: var(--card);',
          '  border: 1px solid rgba(34, 211, 238, 0.25);',
          '  border-radius: 16px;',
          '  padding: 22px;',
          '}',
          '.readout { font-size: 48px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--accent); }',
          '.actions { margin-top: 16px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }',
          'button {',
          '  padding: 10px;',
          '  border-radius: 10px;',
          '  border: 1px solid rgba(255,255,255,0.12);',
          '  background: rgba(255,255,255,0.06);',
          '  color: var(--text);',
          '  font-weight: 600;',
          '  cursor: pointer;',
          '}',
          'button#inc { background: rgba(34,211,238,0.18); border-color: rgba(34,211,238,0.45); }',
        ].join('\n'),
      },
      {
        id: makeNodeId(),
        name: 'app.js',
        path: 'app.js',
        kind: 'file',
        language: 'javascript',
        updatedAt: now,
        content: [
          'let count = 0;',
          'const readout = document.getElementById("count");',
          'function render() {',
          '  if (readout) readout.textContent = String(count);',
          '}',
          'document.getElementById("inc")?.addEventListener("click", () => {',
          '  count += 1;',
          '  console.log("Incremented count:", count);',
          '  render();',
          '});',
          'document.getElementById("dec")?.addEventListener("click", () => {',
          '  count -= 1;',
          '  console.log("Decremented count:", count);',
          '  render();',
          '});',
          'document.getElementById("reset")?.addEventListener("click", () => {',
          '  count = 0;',
          '  console.log("Reset counter");',
          '  render();',
          '});',
          'render();',
        ].join('\n'),
      },
    ],
  };
}

export function createDefaultCodingState(): CodingStudioPersistedState {
  const starter = createStarterProject('web-app');
  return {
    version: 1,
    projects: [starter],
    activeProjectId: starter.id,
    recentProjectIds: [starter.id],
    chatsByProject: {
      [starter.id]: [],
    },
    terminalHistoryByProject: {
      [starter.id]: [],
    },
    settings: { ...DEFAULT_STUDIO_SETTINGS, voice: { ...DEFAULT_STUDIO_SETTINGS.voice } },
  };
}

export function loadCodingStudioState(): CodingStudioPersistedState {
  const bridge = getMobileBridge();
  let raw = '';
  if (bridge?.getCodingStudioState) {
    try {
      raw = bridge.getCodingStudioState() || '';
    } catch {
      raw = '';
    }
  }
  if (!raw && typeof window !== 'undefined') {
    try {
      raw = window.localStorage.getItem(CODING_STORAGE_KEY) || '';
    } catch {
      raw = '';
    }
  }
  if (!raw) return createDefaultCodingState();
  try {
    const parsed = JSON.parse(raw) as Partial<CodingStudioPersistedState>;
    if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
      return createDefaultCodingState();
    }
    const activeId =
      parsed.activeProjectId && parsed.projects.some((p) => p.id === parsed.activeProjectId)
        ? parsed.activeProjectId
        : parsed.projects[0].id;
    return {
      version: 1,
      projects: parsed.projects,
      activeProjectId: activeId,
      recentProjectIds: Array.isArray(parsed.recentProjectIds) && parsed.recentProjectIds.length
        ? parsed.recentProjectIds.filter((id) => parsed.projects!.some((p) => p.id === id))
        : [activeId],
      chatsByProject: parsed.chatsByProject && typeof parsed.chatsByProject === 'object' ? parsed.chatsByProject : {},
      terminalHistoryByProject:
        parsed.terminalHistoryByProject && typeof parsed.terminalHistoryByProject === 'object'
          ? parsed.terminalHistoryByProject
          : {},
      settings: {
        ...DEFAULT_STUDIO_SETTINGS,
        ...(parsed.settings || {}),
        voice: {
          ...DEFAULT_STUDIO_SETTINGS.voice,
          ...(parsed.settings?.voice || {}),
        },
      },
    };
  } catch {
    return createDefaultCodingState();
  }
}

export function saveCodingStudioState(state: CodingStudioPersistedState): void {
  const json = JSON.stringify(state);
  const bridge = getMobileBridge();
  if (bridge?.saveCodingStudioState) {
    try {
      bridge.saveCodingStudioState(json);
    } catch {
      /* ignore native write error */
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CODING_STORAGE_KEY, json);
    } catch {
      /* ignore quota error */
    }
  }
}

/** Ensure any parent folders for `filePath` exist inside `nodes` and upsert file/folder. */
export function upsertVirtualNode(
  nodes: StudioNode[],
  rawPath: string,
  kind: 'file' | 'folder',
  content = '',
): StudioNode[] {
  const path = normalizeVirtualPath(rawPath);
  if (!path) throw new Error('Path cannot be empty.');
  const now = Date.now();
  const next = [...nodes];

  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join('/');
    if (!next.some((n) => n.path === folderPath && n.kind === 'folder')) {
      next.push({
        id: makeNodeId(),
        name: parts[i - 1],
        path: folderPath,
        kind: 'folder',
        updatedAt: now,
      });
    }
  }

  const existingIdx = next.findIndex((n) => n.path === path);
  if (existingIdx >= 0) {
    if (next[existingIdx].kind !== kind) {
      throw new Error(`A ${next[existingIdx].kind} already exists at "${path}".`);
    }
    if (kind === 'file') {
      next[existingIdx] = {
        ...next[existingIdx],
        content,
        language: next[existingIdx].language || inferLanguageFromPath(path),
        updatedAt: now,
      };
    }
  } else {
    next.push({
      id: makeNodeId(),
      name: getBaseName(path),
      path,
      kind,
      language: kind === 'file' ? inferLanguageFromPath(path) : undefined,
      content: kind === 'file' ? content : undefined,
      updatedAt: now,
    });
  }

  return sortNodes(next);
}

export function renameVirtualNode(nodes: StudioNode[], oldRawPath: string, newRawPath: string): StudioNode[] {
  const oldPath = normalizeVirtualPath(oldRawPath);
  const newPath = normalizeVirtualPath(newRawPath);
  if (!oldPath || !newPath) throw new Error('Source and destination paths are required.');
  if (oldPath === newPath) return nodes;
  if (nodes.some((n) => n.path === newPath)) {
    throw new Error(`Target path "${newPath}" already exists.`);
  }
  const target = nodes.find((n) => n.path === oldPath);
  if (!target) throw new Error(`"${oldPath}" not found.`);

  const now = Date.now();
  const prefix = `${oldPath}/`;
  let updated = nodes.map((n) => {
    if (n.path === oldPath) {
      return {
        ...n,
        path: newPath,
        name: getBaseName(newPath),
        language: n.kind === 'file' ? inferLanguageFromPath(newPath) : undefined,
        updatedAt: now,
      };
    }
    if (target.kind === 'folder' && n.path.startsWith(prefix)) {
      const remapped = `${newPath}/${n.path.slice(prefix.length)}`;
      return {
        ...n,
        path: remapped,
        updatedAt: now,
      };
    }
    return n;
  });

  const parts = newPath.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join('/');
    if (!updated.some((n) => n.path === folderPath && n.kind === 'folder')) {
      updated.push({
        id: makeNodeId(),
        name: parts[i - 1],
        path: folderPath,
        kind: 'folder',
        updatedAt: now,
      });
    }
  }

  return sortNodes(updated);
}

export function deleteVirtualNode(nodes: StudioNode[], rawPath: string): StudioNode[] {
  const path = normalizeVirtualPath(rawPath);
  if (!path) return nodes;
  const prefix = `${path}/`;
  return nodes.filter((n) => n.path !== path && !n.path.startsWith(prefix));
}

export function sortNodes(nodes: StudioNode[]): StudioNode[] {
  return [...nodes].sort((a, b) => {
    const aDepth = a.path.split('/').length;
    const bDepth = b.path.split('/').length;
    if (getParentPath(a.path) === getParentPath(b.path) && a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1;
    }
    if (aDepth !== bDepth) {
      const aParts = a.path.split('/');
      const bParts = b.path.split('/');
      const len = Math.min(aParts.length, bParts.length);
      for (let i = 0; i < len; i++) {
        if (aParts[i] !== bParts[i]) {
          return aParts[i].localeCompare(bParts[i]);
        }
      }
      return aParts.length - bParts.length;
    }
    return a.path.localeCompare(b.path);
  });
}
