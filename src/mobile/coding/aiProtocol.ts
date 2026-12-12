import { getMobileBridge } from '../mobileTypes';
import {
  buildProjectBriefSummary,
  isProtectedPath,
  validatePatchSafety,
} from './codeChecks';
import { analyzeCodeDiagnostics } from './diagnostics';
import {
  createStarterProject,
  deleteVirtualNode,
  installPackageIntoNodes,
  makeNodeId,
  normalizeVirtualPath,
  renameVirtualNode,
  uninstallPackageFromNodes,
  upsertVirtualNode,
} from './storage';
export { installPackageIntoNodes, uninstallPackageFromNodes };
import { runTerminalCommand } from './terminalEngine';
import {
  convertImageToResponsiveWebp,
  extractRequestedProductSubjects,
  mergeCreditEntries,
  upsertProductsJson,
  type CreditEntry,
  type ProductCatalogItem,
} from './imageTools';
import {
  getKnownServiceSpec,
  hasStudioApiKey,
  performProxiedStudioApiRequest,
  readTransientSessionKeyForProxy,
  type StudioApiKeyRequirement,
} from './studioSecrets';
import {
  inferLanguageFromPath,
  type CodingMessage,
  type LanguageId,
  type ProjectTemplateId,
  type ProposedFilePatch,
  type StudioProject,
} from './types';

export function isSmallTargetedEditPrompt(prompt: string, projectFileCount = 1): boolean {
  const clean = String(prompt || '').trim();
  if (!clean || clean.length > 260 || projectFileCount <= 0) return false;
  const low = clean.toLowerCase();
  if (
    /\b(?:build\s+(?:a|an|full|complete|new)|create\s+(?:a|an|full|complete|new)|make\s+(?:a|an|new)\s+(?:website|app|store|dashboard|game)|from\s+scratch|scaffold|entire\s+app)\b/i.test(
      low,
    )
  ) {
    return false;
  }
  return true;
}

export function buildWorkspaceContext(
  project: StudioProject,
  selectedCode?: string,
  terminalTail?: string[],
  runtimeLogs?: string[],
  promptHint?: string,
): string {
  const files = project.nodes.filter((n) => n.kind === 'file');
  const fileTree = project.nodes
    .map((n) => (n.kind === 'folder' ? `${n.path}/` : `${n.path} (${(n.content || '').length}B)`))
    .slice(0, 120)
    .join('\n');

  const activeFile = project.activePath
    ? files.find((f) => f.path === project.activePath)
    : undefined;

  const parts: string[] = [
    `Project: ${project.name} (template: ${project.template}, totalFiles: ${files.length})`,
    buildProjectBriefSummary(project),
    `Files:\n${fileTree || '(empty project)'}`,
  ];

  // Include project-wide static diagnostics summary across all non-dist files
  const allProjectDiags: string[] = [];
  for (const f of files) {
    if (f.path.startsWith('dist/')) continue;
    const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text');
    for (const d of diags) {
      allProjectDiags.push(`${f.path}:${d.line}:${d.col} [${d.severity}] ${d.message}`);
    }
  }
  if (allProjectDiags.length) {
    parts.push(`Project Diagnostics Summary:\n${allProjectDiags.slice(0, 20).join('\n')}`);
  }

  if (runtimeLogs && runtimeLogs.length) {
    parts.push(`Live Preview Runtime Logs/Errors:\n${runtimeLogs.slice(-10).join('\n').slice(0, 2_500)}`);
  }

  if (activeFile) {
    const content = activeFile.content || '';
    const diags = analyzeCodeDiagnostics(content, activeFile.language || 'text');
    parts.push(
      `Active File: ${activeFile.path} (${activeFile.language || 'text'})`,
      `Active File Code:\n\`\`\`${activeFile.language || 'text'}\n${content.slice(0, 14_000)}\n\`\`\``,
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

  const hintKeywords = Array.from(
    new Set(
      String(promptHint || '')
        .toLowerCase()
        .split(/[^a-z0-9._-]+/)
        .filter((tok) => tok.length >= 3),
    ),
  ).slice(0, 18);

  const priorityPaths = new Set(
    allProjectDiags.map((line) => line.split(':')[0]),
  );

  const scoreFile = (f: StudioProject['nodes'][number]): number => {
    const pathLow = f.path.toLowerCase();
    let score =
      (f.path === 'package.json' || f.path === 'requirements.txt' ? 10 : 0) +
      (f.path === 'index.html' ? 8 : 0) +
      (priorityPaths.has(f.path) ? 6 : 0);

    if (hintKeywords.length > 0) {
      const contentSample = (f.content || '').slice(0, 2500).toLowerCase();
      for (const kw of hintKeywords) {
        if (pathLow.includes(kw)) score += 14;
        else if (contentSample.includes(kw)) score += 4;
      }
      if (/\b(?:css|style|color|theme|font|dark|light|responsive|layout)\b/i.test(promptHint || '') && /\.(?:css|scss)$/i.test(pathLow)) {
        score += 12;
      }
      if (/\b(?:product|price|item|catalog|menu|shop|store|cart)\b/i.test(promptHint || '') && /(?:products\.json|cart|shop|store)/i.test(pathLow)) {
        score += 12;
      }
      if (/\b(?:test|assert|unit)\b/i.test(promptHint || '') && /test/i.test(pathLow)) {
        score += 12;
      }
    }
    return score;
  };

  const secondaryFiles = files
    .filter((f) => f.path !== activeFile?.path && !f.path.startsWith('dist/'))
    .sort((a, b) => scoreFile(b) - scoreFile(a))
    .slice(0, 6);

  for (const sf of secondaryFiles) {
    parts.push(
      `Related File (${sf.path}):\n\`\`\`${sf.language || 'text'}\n${(sf.content || '').slice(0, 3_500)}\n\`\`\``,
    );
  }

  return parts.join('\n\n').slice(0, 38_000);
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

export interface StreamingActiveFile {
  path: string;
  language: LanguageId;
  content: string;
  lineCount: number;
}

export interface StreamingFilesProgress {
  completedPatches: ProposedFilePatch[];
  activeFile: StreamingActiveFile | null;
}

/**
 * Parses partially streamed assistant markdown to extract:
 * - all completed FILE: blocks so far
 * - the currently open/writing FILE: block (unclosed ``` fence) for live CodeMirror streaming.
 */
export function parseStreamingFilesProgress(
  partialText: string,
  fallbackActivePath: string | null = null,
): StreamingFilesProgress {
  const completedPatches = extractProposedFilePatches(partialText, null);
  let activeFile: StreamingActiveFile | null = null;

  const openFilePattern =
    /(?:^|\n)(?:\*\*|###?\s*)?(?:FILE|File|Path)\s*:\s*`?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)`?\*{0,2}\s*\n+```([A-Za-z0-9+-]*)\n/g;
  let lastOpen: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = openFilePattern.exec(partialText)) !== null) {
    lastOpen = m;
  }

  if (lastOpen) {
    const codeStart = lastOpen.index + lastOpen[0].length;
    const remainder = partialText.slice(codeStart);
    const hasClosed = /(?:^|\n)```(?:\s|$)/.test(remainder);
    if (!hasClosed) {
      try {
        const safePath = normalizeVirtualPath(lastOpen[1]);
        if (safePath) {
          const content = remainder;
          const lineCount = content ? content.split('\n').length : 1;
          activeFile = {
            path: safePath,
            language: mapFenceToLanguage(lastOpen[2] || '', safePath),
            content,
            lineCount,
          };
        }
      } catch {
        /* ignore incomplete/invalid path */
      }
    }
  } else if (fallbackActivePath) {
    const bareFencePattern = /```([A-Za-z0-9+-]*)\n/g;
    let openCount = 0;
    let firstLang = '';
    let firstEnd = -1;
    while ((m = bareFencePattern.exec(partialText)) !== null) {
      openCount += 1;
      if (openCount === 1) {
        firstLang = m[1] || '';
        firstEnd = m.index + m[0].length;
      }
    }
    if (openCount === 1 && firstEnd >= 0) {
      const remainder = partialText.slice(firstEnd);
      if (!/(?:^|\n)```(?:\s|$)/.test(remainder)) {
        const lineCount = remainder ? remainder.split('\n').length : 1;
        activeFile = {
          path: fallbackActivePath,
          language: mapFenceToLanguage(firstLang, fallbackActivePath),
          content: remainder,
          lineCount,
        };
      }
    }
  }

  return { completedPatches, activeFile };
}

export interface WorkspaceOperations {
  patches: ProposedFilePatch[];
  deletes: string[];
  renames: Array<{ from: string; to: string }>;
  installs: Array<{ manager: 'npm' | 'pip'; pkg: string }>;
}

export function extractWorkspaceOperations(
  replyText: string,
  fallbackActivePath: string | null,
): WorkspaceOperations {
  const patches = extractProposedFilePatches(replyText, fallbackActivePath);
  const deletes: string[] = [];
  const renames: Array<{ from: string; to: string }> = [];
  const installs: Array<{ manager: 'npm' | 'pip'; pkg: string }> = [];

  const delRe = /(?:^|\n)\s*DELETE_FILE\s*:\s*`?([A-Za-z0-9_./-]+)`?/gi;
  let m: RegExpExecArray | null;
  while ((m = delRe.exec(replyText)) !== null) {
    try {
      const safe = normalizeVirtualPath(m[1]);
      if (safe && !deletes.includes(safe)) deletes.push(safe);
    } catch {
      /* ignore invalid path */
    }
  }

  const renRe = /(?:^|\n)\s*RENAME_FILE\s*:\s*`?([A-Za-z0-9_./-]+)`?\s*(?:->|to)\s*`?([A-Za-z0-9_./-]+)`?/gi;
  while ((m = renRe.exec(replyText)) !== null) {
    try {
      const from = normalizeVirtualPath(m[1]);
      const to = normalizeVirtualPath(m[2]);
      if (from && to) renames.push({ from, to });
    } catch {
      /* ignore invalid path */
    }
  }

  const instRe = /(?:^|\n)\s*INSTALL_PACKAGE\s*:\s*`?([a-zA-Z0-9@/._-]+)`?/gi;
  while ((m = instRe.exec(replyText)) !== null) {
    const rawPkg = m[1].trim();
    if (!rawPkg) continue;
    const manager: 'npm' | 'pip' = rawPkg.startsWith('pip:') ? 'pip' : 'npm';
    const pkg = rawPkg.replace(/^(?:npm|pip):/, '').trim();
    if (pkg) installs.push({ manager, pkg });
  }

  return { patches, deletes, renames, installs };
}

export function applyWorkspaceOperations(
  project: StudioProject,
  ops: WorkspaceOperations,
): StudioProject {
  let updated = applyPatchesToProject(project, ops.patches);
  let nodes = [...updated.nodes];
  let openPaths = [...updated.openPaths];
  let activePath = updated.activePath;

  for (const ren of ops.renames) {
    if (isProtectedPath(ren.from).protected || isProtectedPath(ren.to).protected) continue;
    if (nodes.some((n) => n.path === ren.from)) {
      nodes = renameVirtualNode(nodes, ren.from, ren.to);
      openPaths = openPaths.map((p) => (p === ren.from ? ren.to : p));
      if (activePath === ren.from) activePath = ren.to;
    }
  }

  for (const del of ops.deletes) {
    if (isProtectedPath(del).protected) continue;
    if (nodes.some((n) => n.path === del)) {
      nodes = deleteVirtualNode(nodes, del);
      const prefix = `${del}/`;
      openPaths = openPaths.filter((p) => p !== del && !p.startsWith(prefix));
      if (activePath === del || (activePath || '').startsWith(prefix)) {
        activePath = openPaths[0] || null;
      }
    }
  }

  for (const inst of ops.installs) {
    try {
      const res = installPackageIntoNodes(nodes, inst.pkg, inst.manager);
      nodes = res.nodes;
      const manifestPath = inst.manager === 'pip' ? 'requirements.txt' : 'package.json';
      if (!openPaths.includes(manifestPath)) openPaths.push(manifestPath);
    } catch {
      /* skip invalid package identifier */
    }
  }

  return {
    ...updated,
    nodes,
    openPaths,
    activePath,
    updatedAt: Date.now(),
  };
}

export function applyPatchesToProject(
  project: StudioProject,
  patches: ProposedFilePatch[],
): StudioProject {
  const { accepted } = validatePatchSafety(project, patches);
  let nodes = [...project.nodes];
  const openPaths = [...project.openPaths];
  let lastPath = project.activePath;

  for (const patch of accepted) {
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

export const OFFICE_VOICE_TOOL = {
  name: 'office_workspace_action',
  description:
    'Inspect or modify files, install packages, run terminal checks/builds, or create projects inside the active DARK MASK AI Developer Office workspace.',
  parameters: {
    type: 'OBJECT',
    properties: {
      operation: {
        type: 'STRING',
        description:
          'One of: list_files, read_file, write_file, delete_file, rename_file, install_package, inspect_errors, run_command, build_project, create_project',
      },
      path: {
        type: 'STRING',
        description: 'Relative file path (e.g., index.html, styles.css, app.js)',
      },
      new_path: {
        type: 'STRING',
        description: 'Destination path for rename_file',
      },
      content: {
        type: 'STRING',
        description: 'Complete file content for write_file',
      },
      package_name: {
        type: 'STRING',
        description: 'Package name for install_package',
      },
      manager: {
        type: 'STRING',
        description: 'npm or pip',
      },
      command: {
        type: 'STRING',
        description: 'Terminal command for run_command (ls, check, lint, run, test, build)',
      },
      project_name: {
        type: 'STRING',
        description: 'Project name for create_project',
      },
      template: {
        type: 'STRING',
        description: 'web-app, portfolio-site, python-cli, java-cli, c-app, cpp-app',
      },
    },
    required: ['operation'],
  },
};

export interface OfficeToolExecutionHooks {
  getProject: () => StudioProject;
  setProject: (next: StudioProject, opSummary?: { operation: string; detail: string; status?: 'ok' | 'error' }) => void;
  createAndSelectProject: (name: string, template: ProjectTemplateId) => StudioProject;
  getRuntimeLogs?: () => string[];
  runCommandWithGuard?: (command: string) => Promise<{ ok: boolean; cancelled?: boolean; output: string }>;
}

export async function executeOfficeWorkspaceAction(
  args: Record<string, any>,
  hooks: OfficeToolExecutionHooks,
): Promise<Record<string, any>> {
  const operation = String(args?.operation || '').trim().toLowerCase();
  const project = hooks.getProject();

  try {
    if (operation === 'list_files') {
      const files = project.nodes
        .filter((n) => !n.path.startsWith('dist/'))
        .map((n) => ({ path: n.path, kind: n.kind, bytes: (n.content || '').length }));
      return { ok: true, project: project.name, activePath: project.activePath, files };
    }

    if (operation === 'read_file') {
      const safePath = normalizeVirtualPath(String(args?.path || project.activePath || ''));
      const node = project.nodes.find((n) => n.kind === 'file' && n.path === safePath);
      if (!node) return { ok: false, error: `File "${safePath}" does not exist.` };
      return {
        ok: true,
        path: node.path,
        language: node.language || 'text',
        content: (node.content || '').slice(0, 20_000),
      };
    }

    if (operation === 'write_file') {
      const safePath = normalizeVirtualPath(String(args?.path || ''));
      if (!safePath) return { ok: false, error: 'File path is required for write_file.' };
      const prot = isProtectedPath(safePath);
      if (prot.protected) return { ok: false, error: prot.reason };
      const content = String(args?.content ?? '');
      const safety = validatePatchSafety(project, [
        { path: safePath, language: inferLanguageFromPath(safePath), content },
      ]);
      if (safety.blocked.length > 0) {
        return { ok: false, error: safety.blocked[0].reason };
      }
      const nextNodes = upsertVirtualNode(project.nodes, safePath, 'file', content);
      const nextOpen = project.openPaths.includes(safePath)
        ? project.openPaths
        : [...project.openPaths, safePath];
      const nextProj: StudioProject = {
        ...project,
        nodes: nextNodes,
        openPaths: nextOpen,
        activePath: safePath,
        updatedAt: Date.now(),
      };
      hooks.setProject(nextProj, {
        operation: 'write_file',
        detail: `${safePath} (${content.length}B)`,
        status: 'ok',
      });
      const diags = analyzeCodeDiagnostics(content, inferLanguageFromPath(safePath));
      return {
        ok: true,
        path: safePath,
        bytes: content.length,
        diagnostics: diags.slice(0, 8),
      };
    }

    if (operation === 'delete_file') {
      const safePath = normalizeVirtualPath(String(args?.path || ''));
      const prot = isProtectedPath(safePath);
      if (prot.protected) return { ok: false, error: prot.reason };
      if (!safePath || !project.nodes.some((n) => n.path === safePath)) {
        return { ok: false, error: `Path "${safePath}" not found.` };
      }
      const nextNodes = deleteVirtualNode(project.nodes, safePath);
      const prefix = `${safePath}/`;
      const nextOpen = project.openPaths.filter((p) => p !== safePath && !p.startsWith(prefix));
      const nextActive =
        project.activePath === safePath || (project.activePath || '').startsWith(prefix)
          ? nextOpen[0] || null
          : project.activePath;
      hooks.setProject(
        { ...project, nodes: nextNodes, openPaths: nextOpen, activePath: nextActive, updatedAt: Date.now() },
        { operation: 'delete_file', detail: safePath, status: 'ok' },
      );
      return { ok: true, deleted: safePath };
    }

    if (operation === 'rename_file') {
      const oldPath = normalizeVirtualPath(String(args?.path || ''));
      const newPath = normalizeVirtualPath(String(args?.new_path || ''));
      if (isProtectedPath(oldPath).protected || isProtectedPath(newPath).protected) {
        return { ok: false, error: 'Protected secret/credential files cannot be renamed.' };
      }
      const nextNodes = renameVirtualNode(project.nodes, oldPath, newPath);
      const nextOpen = project.openPaths.map((p) => (p === oldPath ? newPath : p));
      hooks.setProject(
        {
          ...project,
          nodes: nextNodes,
          openPaths: nextOpen,
          activePath: project.activePath === oldPath ? newPath : project.activePath,
          updatedAt: Date.now(),
        },
        { operation: 'rename_file', detail: `${oldPath} -> ${newPath}`, status: 'ok' },
      );
      return { ok: true, from: oldPath, to: newPath };
    }

    if (operation === 'install_package') {
      const pkg = String(args?.package_name || '').trim();
      const manager: 'npm' | 'pip' = String(args?.manager || '').toLowerCase() === 'pip' ? 'pip' : 'npm';
      const { nodes: nextNodes, installedLabel } = installPackageIntoNodes(project.nodes, pkg, manager);
      const manifestPath = manager === 'pip' ? 'requirements.txt' : 'package.json';
      const nextOpen = project.openPaths.includes(manifestPath)
        ? project.openPaths
        : [...project.openPaths, manifestPath];
      hooks.setProject(
        { ...project, nodes: nextNodes, openPaths: nextOpen, updatedAt: Date.now() },
        { operation: 'install_package', detail: installedLabel, status: 'ok' },
      );
      return { ok: true, installed: installedLabel };
    }

    if (operation === 'inspect_errors') {
      const issues: Array<{ path: string; line: number; col: number; severity: string; message: string }> = [];
      for (const f of project.nodes) {
        if (f.kind !== 'file' || f.path.startsWith('dist/')) continue;
        const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text');
        for (const d of diags) {
          issues.push({ path: f.path, line: d.line, col: d.col, severity: d.severity, message: d.message });
        }
      }
      const runtimeLogs = hooks.getRuntimeLogs?.() || [];
      return { ok: true, staticIssues: issues.slice(0, 30), runtimeLogs: runtimeLogs.slice(-15) };
    }

    if (operation === 'run_command' || operation === 'build_project') {
      const cmd = operation === 'build_project' ? 'build' : String(args?.command || 'check');
      if (hooks.runCommandWithGuard) {
        const guarded = await hooks.runCommandWithGuard(cmd);
        return {
          ok: guarded.ok,
          cancelled: Boolean(guarded.cancelled),
          output: guarded.output,
        };
      }
      const res = await runTerminalCommand(cmd, project, '', []);
      if (res.nextProject) {
        hooks.setProject(res.nextProject, {
          operation,
          detail: cmd,
          status: res.entries.some((e) => e.kind === 'stderr') ? 'error' : 'ok',
        });
      }
      return {
        ok: !res.entries.some((e) => e.kind === 'stderr'),
        output: res.entries.map((e) => e.text).join('\n'),
      };
    }

    if (operation === 'create_project') {
      const allowedTemplates: ProjectTemplateId[] = [
        'web-app',
        'landing-page',
        'portfolio-site',
        'admin-dashboard',
        'pwa-app',
        'game-app',
        'api-app',
        'management-system',
        'login-system',
        'kotlin-android',
        'python-cli',
        'java-cli',
        'c-app',
        'cpp-app',
      ];
      const tplRaw = String(args?.template || 'web-app') as ProjectTemplateId;
      const tpl = allowedTemplates.includes(tplRaw) ? tplRaw : 'web-app';
      const name = String(args?.project_name || 'AI Built Project').trim() || 'AI Built Project';
      const created = hooks.createAndSelectProject(name, tpl);
      return {
        ok: true,
        projectId: created.id,
        name: created.name,
        template: created.template,
        files: created.nodes.map((n) => n.path),
      };
    }

    return { ok: false, error: `Unsupported workspace operation "${operation}".` };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Workspace action failed.' };
  }
}

/** Build natural spoken text summarizing AI coding responses without reading raw symbols aloud. */
export function buildSpokenCodingSummary(replyText: string): string {
  const withoutBlocks = replyText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/(?:FILE|File|Path|DELETE_FILE|RENAME_FILE|INSTALL_PACKAGE|NEED_API_KEY|FETCH_PRODUCT_PHOTOS)\s*:\s*[^\n]+/g, '')
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutBlocks) {
    return 'Done building your update in AI Agent.';
  }
  const sentences = withoutBlocks.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, 2).join(' ').slice(0, 380);
}

export interface CodingImageInput {
  name?: string;
  mimeType?: string;
  dataUrl: string;
}

export async function requestCodingAssistant(params: {
  id: string;
  prompt: string;
  history: CodingMessage[];
  context: string;
  model: string;
  language: string;
  speakReply: boolean;
  images?: CodingImageInput[];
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
      images: (params.images || []).slice(0, 4),
      stream: Boolean(params.onChunk),
    }),
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload?.error || `Coding Assistant failed (HTTP ${res.status}).`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (params.onChunk && contentType.includes('ndjson') && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let finalText = '';

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev: any;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (ev?.type === 'chunk' && typeof ev.text === 'string') {
        accumulated += ev.text;
        params.onChunk?.(accumulated);
      } else if (ev?.type === 'done' && typeof ev.text === 'string') {
        finalText = ev.text;
      } else if (ev?.type === 'error') {
        throw new Error(ev.error || 'Coding Assistant stream failed.');
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        handleLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
      }
    }
    if (buffer.trim()) {
      handleLine(buffer);
    }

    const resolved = (finalText || accumulated).trim();
    if (!resolved) {
      throw new Error('Coding Assistant stream ended with empty output.');
    }
    return {
      text: resolved,
      viaNative: false,
    };
  }

  const payload = await res.json().catch(() => ({}));
  const text = String(payload.text || '').trim();
  if (text && params.onChunk) {
    params.onChunk(text);
  }
  return {
    text,
    viaNative: false,
  };
}

export interface NluWorkspaceAction {
  action:
    | 'open_terminal_window'
    | 'show_split_files'
    | 'open_file'
    | 'open_preview'
    | 'open_browser_preview'
    | 'run_code'
    | 'fix_error'
    | 'build_project'
    | 'export_zip'
    | 'create_project'
    | 'open_project'
    | 'open_voice_call'
    | 'clarify'
    | 'chat_or_code';
  targetPath?: string;
  secondaryPath?: string;
  projectName?: string;
  template?: string;
  clarificationQuestion?: string;
  explanation: string;
}

/**
 * Deterministic instant NLU matching for workspace orchestration phrases (English, Hindi, Hinglish, Bengali)
 * with server AI classification fallback for free-form workspace commands.
 */
export async function resolveNaturalLanguageWorkspaceAction(
  rawPrompt: string,
  project: StudioProject,
  projects: StudioProject[],
): Promise<NluWorkspaceAction> {
  const q = rawPrompt.trim();
  const lower = q.toLowerCase();
  const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));

  if (/open\s+(?:another|new|second|extra)\s+(?:terminal|termux)(?:\s+(?:window|tab|session))?|naya\s+(?:terminal|termux)|new\s+termux/i.test(lower)) {
    return {
      action: 'open_terminal_window',
      explanation: 'Opening a fresh TERMUX session tab with independent shell state.',
    };
  }

  if (/(?:show|open|view|compare)\s+(?:two|2)\s+files?\s+side\s+by\s+side|split\s+(?:editor|files?)|do\s+files?\s+side\s+by\s+side/i.test(lower)) {
    const primary = project.activePath || files[0]?.path;
    const secondary = files.find((f) => f.path !== primary)?.path || primary;
    return {
      action: 'show_split_files',
      targetPath: primary,
      secondaryPath: secondary,
      explanation: `Opening dual side-by-side editor (${primary || 'primary'} | ${secondary || 'secondary'}).`,
    };
  }

  if (/open\s+browser\s+preview|browser\s+me\s+preview|detached\s+preview/i.test(lower)) {
    return {
      action: 'open_browser_preview',
      explanation: 'Expanding sandboxed Browser Preview window.',
    };
  }

  if (/^(?:please\s+)?(?:open|show)\s+(?:the\s+)?(?:project\s+)?preview(?:\s+window)?$|^preview\s+(?:dikhao|kholo)$/i.test(lower)) {
    return {
      action: 'open_preview',
      explanation: 'Opening Live Project Preview.',
    };
  }

  if (/^(?:please\s+)?(?:run|execute)\s+(?:this|the|my)?\s*(?:code|project|app)$|^code\s+(?:chalao|run\s+karo)$/i.test(lower)) {
    return {
      action: 'run_code',
      explanation: 'Running workspace execution checks and live preview.',
    };
  }

  if (/^(?:please\s+)?build\s+(?:the|my)?\s*project$|^project\s+build\s+karo$/i.test(lower)) {
    return {
      action: 'build_project',
      explanation: 'Bundling deployable workspace artifacts into dist/.',
    };
  }

  if (/^(?:export|download)\s+(?:project|zip)$/i.test(lower)) {
    return {
      action: 'export_zip',
      explanation: 'Exporting workspace ZIP bundle.',
    };
  }

  // Only invoke server classifier when prompt looks like a short workspace/window command
  const looksLikeNavCommand =
    q.length <= 90 &&
    /\b(?:open|show|switch|close|run|build|export|split|termux|terminal|preview|project|file|kholo|dikhao|chalao)\b/i.test(lower) &&
    !/\b(?:create\s+(?:a|an)\s+(?:website|app|game|dashboard|login|page)|write|generate|refactor|add\s+a\s+button|change\s+color)\b/i.test(lower);

  if (!looksLikeNavCommand || getMobileBridge()?.codingChat) {
    return { action: 'chat_or_code', explanation: '' };
  }

  try {
    const res = await fetch('/api/coding/nlu-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: q,
        files: files.map((f) => f.path),
        projects: projects.map((p) => p.name),
      }),
    });
    if (!res.ok) return { action: 'chat_or_code', explanation: '' };
    const payload = await res.json().catch(() => null);
    if (payload?.ok && payload.result?.action) {
      return payload.result as NluWorkspaceAction;
    }
  } catch {
    /* ignore NLU classification fallback errors and proceed with regular chat */
  }
  return { action: 'chat_or_code', explanation: '' };
}

export interface AutonomousBuildPlanFile {
  path: string;
  action: 'create' | 'edit';
  description: string;
  imports?: string[];
}

export type AutonomousBuildEvent =
  | { type: 'phase'; phase: string; message: string }
  | { type: 'plan'; summary: string; entryPoint: string; files: AutonomousBuildPlanFile[] }
  | {
      type: 'file_state';
      path: string;
      state: 'waiting' | 'writing' | 'done' | 'fixing' | 'failed';
      bytes?: number;
    }
  | {
      type: 'done';
      ok: boolean;
      summary: string;
      files: Array<{ path: string; content: string }>;
      reviewProblems: Array<{ path: string; problem: string }>;
    }
  | { type: 'error'; error: string };

export async function requestAutonomousBuild(params: {
  prompt: string;
  project: StudioProject;
  onEvent?: (ev: AutonomousBuildEvent) => void;
  signal?: AbortSignal;
}): Promise<{
  summary: string;
  files: ProposedFilePatch[];
  reviewProblems: Array<{ path: string; problem: string }>;
}> {
  const existingFiles = params.project.nodes
    .filter((n) => n.kind === 'file' && !n.path.startsWith('dist/') && !isProtectedPath(n.path).protected)
    .slice(0, 60)
    .map((n) => ({ path: n.path, content: (n.content || '').slice(0, 24_000) }));

  const resp = await fetch('/api/coding-studio/autonomous-build', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      prompt: params.prompt,
      files: existingFiles,
    }),
  });

  if (!resp.ok) {
    const payload = await resp.json().catch(() => ({}));
    throw new Error(payload?.error || `Autonomous build failed (HTTP ${resp.status}).`);
  }

  if (!resp.body || typeof resp.body.getReader !== 'function') {
    throw new Error('Streaming response unavailable for autonomous build.');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalDone: Extract<AutonomousBuildEvent, { type: 'done' }> | null = null;
  let errorMsg = '';

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const ev = JSON.parse(trimmed) as AutonomousBuildEvent;
      params.onEvent?.(ev);
      if (ev.type === 'done') finalDone = ev;
      if (ev.type === 'error') errorMsg = ev.error || 'Autonomous build failed.';
    } catch {
      /* ignore partial line */
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      processLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  if (errorMsg) {
    throw new Error(errorMsg);
  }
  if (!finalDone) {
    throw new Error('Autonomous build stream ended without completion payload.');
  }

  const patches: ProposedFilePatch[] = [];
  for (const f of finalDone.files || []) {
    try {
      const cleanPath = normalizeVirtualPath(f.path);
      if (!cleanPath || isProtectedPath(cleanPath).protected) continue;
      patches.push({
        path: cleanPath,
        language: inferLanguageFromPath(cleanPath),
        content: String(f.content || ''),
      });
    } catch {
      /* skip invalid path */
    }
  }

  return {
    summary: finalDone.summary || `Generated ${patches.length} file(s).`,
    files: patches,
    reviewProblems: Array.isArray(finalDone.reviewProblems) ? finalDone.reviewProblems : [],
  };
}

export interface CodeReviewFinding {
  path: string;
  line?: number;
  severity: string;
  issue: string;
  fixHint: string;
}

export interface DeepResearchResult {
  mode: 'review' | 'research';
  summary: string;
  findings?: CodeReviewFinding[];
  report?: string;
  sources?: Array<{ index: number; title: string; url: string }>;
}

export async function requestDeepResearchOrReview(params: {
  mode: 'review' | 'research';
  query: string;
  project: StudioProject;
  runtimeLogs?: string[];
}): Promise<DeepResearchResult> {
  const context = buildWorkspaceContext(params.project, '', [], params.runtimeLogs || []);
  const resp = await fetch('/api/coding-studio/deep-research', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: params.mode,
      query: params.query,
      context,
    }),
  });
  const payload = await resp.json().catch(() => ({}));
  if (!resp.ok || !payload?.ok) {
    throw new Error(payload?.error || `Request failed (HTTP ${resp.status}).`);
  }
  return {
    mode: payload.mode === 'research' ? 'research' : 'review',
    summary: String(payload.summary || ''),
    findings: Array.isArray(payload.findings) ? payload.findings : [],
    report: typeof payload.report === 'string' ? payload.report : undefined,
    sources: Array.isArray(payload.sources) ? payload.sources : [],
  };
}

export function extractFetchPhotoQueries(replyText: string): string[] {
  const queries: string[] = [];
  const re = /(?:^|\n)\s*FETCH_PRODUCT_PHOTOS\s*:\s*([^\n]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(replyText || '')) !== null) {
    for (const part of m[1].split(',')) {
      const cleaned = part.replace(/[`*]/g, '').trim();
      if (cleaned && !queries.includes(cleaned)) {
        queries.push(cleaned);
      }
    }
  }
  return queries.slice(0, 8);
}

export function promptRequestsMediaAssets(promptText: string): boolean {
  return (
    /\b(?:add|put|include|fetch|find|generate|use|real|stock|product)\b[\s\S]{0,30}\b(?:photos?|images?|pictures?|thumbnails?)\b/i.test(
      promptText || '',
    ) ||
    /\b(?:add|put|show|create|populate|fill|generate)\s+(?:some\s+|sample\s+|real\s+|more\s+)?products?\b/i.test(
      promptText || '',
    ) ||
    /\b(?:grocery|sneaker|fashion|coffee|bakery|restaurant|online)\s+(?:store|shop|market|menu|catalog)\b|\becommerce\s+(?:site|website|store|app)\b/i.test(
      promptText || '',
    )
  );
}

export async function runAutonomousMediaEnrichment(params: {
  project: StudioProject;
  prompt: string;
  replyText: string;
  alreadyHasAttachedPhotos?: boolean;
}): Promise<{
  project: StudioProject;
  addedCount: number;
  creditsMarkdown?: string;
  needsApiKey?: StudioApiKeyRequirement | null;
}> {
  if (params.alreadyHasAttachedPhotos) {
    return { project: params.project, addedCount: 0 };
  }

  const explicitQueries = extractFetchPhotoQueries(params.replyText);
  const queries =
    explicitQueries.length > 0
      ? explicitQueries
      : promptRequestsMediaAssets(params.prompt)
        ? extractRequestedProductSubjects(params.prompt)
        : [];

  if (queries.length === 0) {
    return { project: params.project, addedCount: 0 };
  }

  try {
    const bridge = (typeof window !== 'undefined' ? (window as unknown as { MyraaNative?: { markProviderKeyNeeded?: (s: string, b: boolean) => void; studioProxyFetch?: (json: string) => string } }).MyraaNative : undefined);
    const providerKeys: Record<string, string> = {};
    for (const svc of ['unsplash', 'pexels', 'pixabay'] as const) {
      const localKey = readTransientSessionKeyForProxy(svc);
      if (localKey) providerKeys[svc] = localKey;
    }

    let items: Array<{
      query?: string;
      title?: string;
      alt?: string;
      source?: string;
      creator?: string;
      license?: string;
      sourceUrl?: string;
      dataUrl?: string;
      category?: string;
      suggestedPrice?: string;
    }> = [];

    // When running bundled inside Android APK with Keystore keys, fetch Unsplash/Pexels/Pixabay metadata via native Keystore proxy first.
    if (
      bridge?.studioProxyFetch &&
      (hasStudioApiKey('unsplash') || hasStudioApiKey('pexels') || hasStudioApiKey('pixabay'))
    ) {
      for (const q of queries.slice(0, 6)) {
        let imgUrl = '';
        let title = q;
        let creator = 'Contributor';
        let source = 'Stock';
        let license = 'Free commercial use';
        let sourceUrl = '';
        if (hasStudioApiKey('unsplash')) {
          const r = await performProxiedStudioApiRequest({
            url: `https://api.unsplash.com/search/photos?query=${encodeURIComponent(q)}&per_page=1&orientation=squarish`,
            service: 'unsplash',
          });
          const hit = (r.data as any)?.results?.[0];
          if (r.ok && hit?.urls?.small) {
            imgUrl = String(hit.urls.small);
            title = String(hit.alt_description || q);
            creator = String(hit.user?.name || 'Unsplash Contributor');
            source = 'Unsplash';
            license = 'Unsplash License (Free commercial use)';
            sourceUrl = String(hit.links?.html || 'https://unsplash.com');
          }
        }
        if (!imgUrl && hasStudioApiKey('pexels')) {
          const r = await performProxiedStudioApiRequest({
            url: `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=1`,
            service: 'pexels',
          });
          const hit = (r.data as any)?.photos?.[0];
          if (r.ok && hit?.src?.medium) {
            imgUrl = String(hit.src.medium);
            title = String(hit.alt || q);
            creator = String(hit.photographer || 'Pexels Contributor');
            source = 'Pexels';
            license = 'Pexels License (Free commercial use)';
            sourceUrl = String(hit.url || 'https://www.pexels.com');
          }
        }
        if (!imgUrl && hasStudioApiKey('pixabay')) {
          const r = await performProxiedStudioApiRequest({
            url: `https://pixabay.com/api/?key={{API_KEY}}&q=${encodeURIComponent(q)}&image_type=photo&per_page=3&safesearch=true`,
            service: 'pixabay',
          });
          const hit = (r.data as any)?.hits?.[0];
          if (r.ok && (hit?.webformatURL || hit?.previewURL)) {
            imgUrl = String(hit.webformatURL || hit.previewURL);
            title = String(hit.tags || q);
            creator = String(hit.user || 'Pixabay Contributor');
            source = 'Pixabay';
            license = 'Pixabay Content License (Free commercial use)';
            sourceUrl = String(hit.pageURL || 'https://pixabay.com');
          }
        }
        if (imgUrl) {
          items.push({ query: q, title, alt: `${q} photo`, source, creator, license, sourceUrl, dataUrl: imgUrl });
        }
      }
    }

    if (items.length === 0) {
      const resp = await fetch('/api/studio/media-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries,
          providerKeys,
        }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(payload?.items) || payload.items.length === 0) {
        if (payload?.needsApiKey && !hasStudioApiKey('unsplash') && !hasStudioApiKey('pexels') && !hasStudioApiKey('pixabay')) {
          bridge?.markProviderKeyNeeded?.('unsplash', true);
          const spec = getKnownServiceSpec('unsplash');
          return {
            project: params.project,
            addedCount: 0,
            needsApiKey: {
              ...spec,
              reason:
                payload.error ||
                'Enter an Unsplash Access Key once to fetch live stock photos (saved encrypted in Keystore).',
            },
          };
        }
        return { project: params.project, addedCount: 0 };
      }
      items = payload.items;
    }

    let nextNodes = [...params.project.nodes];
    const existingPaths = nextNodes.map((n) => n.path);
    const creditEntries: CreditEntry[] = [];
    const catalogAdditions: ProductCatalogItem[] = [];
    let count = 0;

    for (const item of items) {
      if (!item?.dataUrl) continue;
      const queryLabel = String(item.query || item.title || `product-${count + 1}`);
      const variant = await convertImageToResponsiveWebp(
        String(item.dataUrl),
        queryLabel,
        String(item.alt || `${queryLabel} product photo`),
        existingPaths,
      );
      existingPaths.push(variant.path, variant.smallPath);
      nextNodes = upsertVirtualNode(nextNodes, variant.path, 'file', variant.dataUrl);
      nextNodes = upsertVirtualNode(nextNodes, variant.smallPath, 'file', variant.smallDataUrl);

      creditEntries.push({
        assetPath: variant.path,
        title: String(item.title || queryLabel),
        source: String(item.source || 'Licensed Stock'),
        creator: String(item.creator || 'Contributor'),
        license: String(item.license || 'Free commercial license'),
        sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined,
      });

      const titleCase = queryLabel
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
      catalogAdditions.push({
        id: variant.path.replace(/^assets\/|\.webp$/gi, ''),
        name: titleCase,
        price: typeof item.suggestedPrice === 'string' ? item.suggestedPrice : '$4.99',
        category: typeof item.category === 'string' ? item.category : 'Featured',
        image: variant.path,
        imageSmall: variant.smallPath,
        alt: variant.alt,
      });
      count += 1;
    }

    if (count === 0) {
      return { project: params.project, addedCount: 0 };
    }

    const existingCredits = nextNodes.find(
      (n) => n.kind === 'file' && (n.path === 'CREDITS.md' || n.path === 'CREDITS'),
    )?.content;
    const creditsMarkdown = mergeCreditEntries(existingCredits, creditEntries);
    nextNodes = upsertVirtualNode(nextNodes, 'CREDITS.md', 'file', creditsMarkdown);

    const existingCatalog = nextNodes.find(
      (n) => n.kind === 'file' && n.path.toLowerCase() === 'products.json',
    )?.content;
    const nextCatalog = upsertProductsJson(existingCatalog, catalogAdditions);
    nextNodes = upsertVirtualNode(nextNodes, 'products.json', 'file', nextCatalog);

    // Ensure HTML attribution footer is present whenever attributed stock media was added
    const htmlNode = nextNodes.find((n) => n.kind === 'file' && n.path.toLowerCase() === 'index.html');
    if (htmlNode?.content && !/CREDITS\.md|data-dm-credits/i.test(htmlNode.content)) {
      const creditLinks = creditEntries
        .slice(0, 4)
        .map((c) => `${c.title} (${c.source} · ${c.creator})`)
        .join(' · ');
      const footerBlock = `<footer data-dm-credits style="padding:12px 16px;font-size:12px;opacity:0.8;text-align:center;">Media credits (${creditEntries[0]?.license || 'Licensed'}): ${creditLinks}</footer>`;
      const patchedHtml = /<\/body>/i.test(htmlNode.content)
        ? htmlNode.content.replace(/<\/body>/i, `${footerBlock}\n</body>`)
        : `${htmlNode.content}\n${footerBlock}`;
      nextNodes = upsertVirtualNode(nextNodes, htmlNode.path, 'file', patchedHtml);
    }

    return {
      project: {
        ...params.project,
        nodes: nextNodes,
        updatedAt: Date.now(),
      },
      addedCount: count,
      creditsMarkdown,
    };
  } catch {
    return { project: params.project, addedCount: 0 };
  }
}


