import { analyzeCodeDiagnostics } from './diagnostics';
import {
  copyVirtualNode,
  deleteVirtualNode,
  installPackageIntoNodes,
  makeNodeId,
  normalizeVirtualPath,
  renameVirtualNode,
  uninstallPackageFromNodes,
  upsertVirtualNode,
} from './storage';
import { getMobileBridge } from '../mobileTypes';
import type {
  HostToolchainStatus,
  StudioNode,
  StudioProject,
  TerminalAiPlan,
  TerminalDiscoveryResult,
  TerminalEntry,
  TerminalPackageManager,
} from './types';
import { buildPreviewHtmlFromProject } from './zipService';
import {
  TERMUX_API_TOOLS,
  inspectIntegrationCredential,
  isTermuxApiCommandName,
  readTermuxBridgeDiagnostics,
  requestAndroidTermuxPermission,
  verifyTextMatchesSha256Hex,
} from './termux/termuxApiBridge';
import {
  inspectPackageBeforeInstall,
  resolveOfficialPackageName,
} from './termux/packageManager';
import {
  autocompleteTerminalInput,
  createTermuxSession,
  formatTermuxPromptPath,
} from './termux/sessionManager';

export {
  TERMUX_API_TOOLS,
  autocompleteTerminalInput,
  createTermuxSession,
  formatTermuxPromptPath,
  inspectIntegrationCredential,
  inspectPackageBeforeInstall,
  isTermuxApiCommandName,
  readTermuxBridgeDiagnostics,
  requestAndroidTermuxPermission,
  resolveOfficialPackageName,
  verifyTextMatchesSha256Hex,
};

export interface TerminalCommandResult {
  entries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>>;
  nextCwd: string;
  nextProject?: StudioProject;
  clearTerminal?: boolean;
  openFilePath?: string;
  triggerUndo?: boolean;
  exitCode?: number;
  durationMs?: number;
}

export function resolveTerminalPath(cwd: string, target: string): string {
  const trimmed = target.trim();
  if (!trimmed || trimmed === '.') return cwd;
  if (trimmed === '/') return '';
  const baseParts = trimmed.startsWith('/') ? [] : cwd ? cwd.split('/') : [];
  const rawParts = trimmed.replace(/^\/+/, '').split('/').filter(Boolean);
  for (const part of rawParts) {
    if (part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      if (/[\0<>:"|?*]/.test(part)) {
        throw new Error(`Invalid path segment "${part}".`);
      }
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

/** Execute JavaScript safely inside an isolated ephemeral Web Worker with console capture and hard timeout. */
export function executeJavaScriptIsolated(
  code: string,
  timeoutMs = 5000,
): { promise: Promise<{ ok: boolean; logs: Array<{ kind: 'stdout' | 'stderr'; text: string }>; durationMs: number }>; abort: () => void } {
  let settled = false;
  let worker: Worker | null = null;
  let blobUrl = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortReject: (() => void) | null = null;

  const cleanup = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (worker) {
      try {
        worker.terminate();
      } catch {
        /* ignore */
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        /* ignore */
      }
      blobUrl = '';
    }
  };

  const promise = new Promise<{
    ok: boolean;
    logs: Array<{ kind: 'stdout' | 'stderr'; text: string }>;
    durationMs: number;
  }>((resolve) => {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
      resolve({
        ok: false,
        logs: [
          {
            kind: 'stderr',
            text: 'Isolated Web Worker runtime is unavailable in this environment.',
          },
        ],
        durationMs: 0,
      });
      return;
    }

    const logs: Array<{ kind: 'stdout' | 'stderr'; text: string }> = [];
    const started = Date.now();
    const wrapper = `
      const __emit = (kind, args) => {
        const text = Array.from(args).map((a) => {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a); } catch { return String(a); } }
          return String(a);
        }).join(' ');
        self.postMessage({ type: 'log', kind, text });
      };
      console.log = (...a) => __emit('stdout', a);
      console.info = (...a) => __emit('stdout', a);
      console.warn = (...a) => __emit('stderr', a);
      console.error = (...a) => __emit('stderr', a);
      try {
        const __result = (function() { "use strict";\n${code}\n})();
        if (__result !== undefined) {
          __emit('stdout', [__result]);
        }
        self.postMessage({ type: 'done', ok: true });
      } catch (err) {
        self.postMessage({ type: 'log', kind: 'stderr', text: err && (err.stack || err.message) ? (err.stack || err.message) : String(err) });
        self.postMessage({ type: 'done', ok: false });
      }
    `;

    try {
      const blob = new Blob([wrapper], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
    } catch (err: any) {
      cleanup();
      resolve({
        ok: false,
        logs: [{ kind: 'stderr', text: `Failed to start JS sandbox worker: ${err?.message || err}` }],
        durationMs: Date.now() - started,
      });
      return;
    }

    abortReject = () => {
      if (settled) return;
      settled = true;
      cleanup();
      logs.push({ kind: 'stderr', text: 'Execution stopped by user.' });
      resolve({ ok: false, logs, durationMs: Date.now() - started });
    };

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      logs.push({ kind: 'stderr', text: `Execution timed out after ${timeoutMs}ms.` });
      resolve({ ok: false, logs, durationMs: Date.now() - started });
    }, timeoutMs);

    worker.onmessage = (e: MessageEvent) => {
      if (settled) return;
      const msg = e.data;
      if (msg?.type === 'log') {
        logs.push({ kind: msg.kind === 'stderr' ? 'stderr' : 'stdout', text: String(msg.text || '') });
        if (logs.length > 300) {
          settled = true;
          cleanup();
          logs.push({ kind: 'stderr', text: 'Output limit exceeded (300 lines).' });
          resolve({ ok: false, logs, durationMs: Date.now() - started });
        }
      } else if (msg?.type === 'done') {
        settled = true;
        cleanup();
        resolve({ ok: Boolean(msg.ok), logs, durationMs: Date.now() - started });
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      logs.push({ kind: 'stderr', text: err.message || 'Uncaught worker script error.' });
      resolve({ ok: false, logs, durationMs: Date.now() - started });
    };
  });

  return {
    promise,
    abort: () => abortReject?.(),
  };
}

function listDirectoryEntries(nodes: StudioNode[], cwd: string): StudioNode[] {
  const prefix = cwd ? `${cwd}/` : '';
  return nodes.filter((n) => {
    if (!n.path.startsWith(prefix)) return false;
    const rest = n.path.slice(prefix.length);
    return rest.length > 0 && !rest.includes('/');
  });
}

export async function runTerminalCommand(
  rawInput: string,
  project: StudioProject,
  cwd: string,
  commandHistory: string[],
  onSpawnWorkerAbort?: (abortFn: (() => void) | null) => void,
): Promise<TerminalCommandResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { entries: [], nextCwd: cwd };
  }

  const tokens = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  const args = tokens.map((t) =>
    (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))
      ? t.slice(1, -1)
      : t,
  );
  const cmd = (args[0] || '').toLowerCase();
  const rest = args.slice(1);

  if (cmd === 'clear' || cmd === 'cls') {
    return { entries: [], nextCwd: cwd, clearTerminal: true };
  }

  if (cmd === 'undo' || cmd === 'rollback') {
    return {
      nextCwd: cwd,
      triggerUndo: true,
      exitCode: 0,
      entries: [{ kind: 'info', text: 'Reverting last AI/workspace snapshot...' }],
    };
  }

  if (cmd === 'help') {
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'info',
          text: [
            'DARK MASK AI Termux & Developer Terminal (Isolated Project Workspace)',
            '  Ask in Natural Language (English, Hindi, Hinglish, Bengali) OR run shell commands:',
            '  ls / cd / pwd / cat / touch / mkdir / mv / rm / grep / find',
            '  check [file]          Run syntax & structural checks on files',
            '  lint / debug          Scan entire workspace for errors & warnings',
            '  undo                  Revert last AI/workspace edit snapshot cleanly',
            '  pkg search/show <pkg> Query live official Termux package repository',
            '  pkg install <tool>    Install/track Android Termux toolchain (python, nodejs, git, php, openjdk-17)',
            '  pkg ls / pkg update   Inspect or refresh declared Termux packages',
            '  termux-battery-status / termux-device-info / termux-toast   Run Termux:API bridges (Android)',
            '  npm install <pkg>     Add ESM dependency to package.json (live in Preview)',
            '  npm uninstall <pkg>   Remove dependency from package.json',
            '  npm ls / npm run <k>  Inspect dependencies or run build/check/test',
            '  pip install <pkg>     Add Python dependency to requirements.txt',
            '  env / export K=V      Inspect or update workspace .env variables',
            '  git status / --version Inspect project files & git metadata',
            '  python / node / php / java --version   Honest runtime compatibility check',
            '  run / node <file.js>  Execute JS inside isolated sandbox worker',
            '  build / clean / test  Validate, generate dist/, clean, or run *.test.js',
            '  history / clear       Show recent commands or clear terminal output',
            '  uname / whoami / which  Inspect runtime environment & declared tools',
            '  ps / jobs / kill      Inspect or abort active sandbox tasks',
          ].join('\n'),
        },
      ],
    };
  }

  if (cmd === 'uname') {
    const flag = rest.join(' ');
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'stdout',
          text: flag.includes('-a')
            ? 'Linux android-aarch64 Termux-Workspace DARK-MASK-AI (WebView JS Worker; native ELF binaries execute inside Android Termux app)'
            : 'Linux (TERMUX Workspace)',
        },
      ],
    };
  }

  if (cmd === 'whoami') {
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stdout', text: 'darkmask-dev (uid=1000 sandboxed non-root)' }],
    };
  }

  if (cmd === 'which') {
    const tool = (rest[0] || '').trim().toLowerCase();
    if (!tool) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: which <command>', failedCommand: trimmed }] };
    }
    const pkgFile = project.nodes.find((n) => n.kind === 'file' && n.path === '.termux-packages.json');
    let declared = false;
    if (pkgFile?.content) {
      try {
        const parsed = JSON.parse(pkgFile.content);
        declared = Boolean(parsed?.packages?.[tool]);
      } catch { /* ignore */ }
    }
    if (['ls', 'cd', 'pwd', 'cat', 'touch', 'mkdir', 'mv', 'rm', 'find', 'grep', 'check', 'lint', 'run', 'build', 'test', 'npm', 'pip', 'pkg'].includes(tool)) {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stdout', text: `/usr/local/termux-workspace/bin/${tool} (built-in workspace shell)` }],
      };
    }
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: declared ? 'info' : 'stderr',
          text: declared
            ? `${tool} is declared in .termux-packages.json (executes natively in Android Termux /data/data/com.termux/files/usr/bin/${tool}).`
            : `which: no ${tool} in workspace PATH. Search or install via "pkg search ${tool}".`,
          failedCommand: declared ? undefined : trimmed,
        },
      ],
    };
  }

  if (cmd === 'ps' || cmd === 'jobs') {
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'stdout',
          text: `PID   SESSION          STATE\n101   darkmask-termux  active (workspace shell)\nUse Stop button if a JS worker run is active.`,
        },
      ],
    };
  }

  if (cmd === 'kill') {
    onSpawnWorkerAbort?.(null);
    return {
      nextCwd: cwd,
      entries: [{ kind: 'info', text: 'Signalled active sandbox worker termination (if running).' }],
    };
  }

  if (cmd === 'pwd') {
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stdout', text: `/${cwd}` }],
    };
  }

  if (cmd === 'history') {
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'stdout',
          text: commandHistory.length
            ? commandHistory.slice(-25).map((c, idx) => `${idx + 1}  ${c}`).join('\n')
            : '(no command history yet)',
        },
      ],
    };
  }

  if (cmd === 'ls' || cmd === 'dir') {
    let targetDir = cwd;
    if (rest[0]) {
      try {
        targetDir = resolveTerminalPath(cwd, rest[0]);
      } catch (err: any) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
      }
    }
    if (targetDir && !project.nodes.some((n) => n.path === targetDir && n.kind === 'folder')) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `ls: cannot access '${rest[0]}': No such directory`, failedCommand: trimmed }] };
    }
    const items = listDirectoryEntries(project.nodes, targetDir);
    if (!items.length) {
      return { nextCwd: cwd, entries: [{ kind: 'info', text: '(empty directory)' }] };
    }
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'stdout',
          text: items.map((i) => (i.kind === 'folder' ? `${i.name}/` : i.name)).join('   '),
        },
      ],
    };
  }

  if (cmd === 'cd') {
    const dest = rest[0] || '';
    if (!dest) return { nextCwd: '', entries: [] };
    try {
      const next = resolveTerminalPath(cwd, dest);
      if (next && !project.nodes.some((n) => n.path === next && n.kind === 'folder')) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `cd: ${dest}: No such directory`, failedCommand: trimmed }] };
      }
      return { nextCwd: next, entries: [] };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'cat') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: cat <file>', failedCommand: trimmed }] };
    }
    try {
      const target = resolveTerminalPath(cwd, rest[0]);
      const file = project.nodes.find((n) => n.path === target && n.kind === 'file');
      if (!file) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `cat: ${rest[0]}: No such file`, failedCommand: trimmed }] };
      }
      return { nextCwd: cwd, entries: [{ kind: 'stdout', text: file.content || '(empty file)' }] };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'touch' || cmd === 'mkdir') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} <path>`, failedCommand: trimmed }] };
    }
    try {
      const target = normalizeVirtualPath(resolveTerminalPath(cwd, rest[0]));
      const nextNodes = upsertVirtualNode(project.nodes, target, cmd === 'mkdir' ? 'folder' : 'file', '');
      const openPaths =
        cmd === 'touch' && !project.openPaths.includes(target)
          ? [...project.openPaths, target]
          : project.openPaths;
      return {
        nextCwd: cwd,
        nextProject: {
          ...project,
          nodes: nextNodes,
          openPaths,
          activePath: cmd === 'touch' ? target : project.activePath,
          updatedAt: Date.now(),
        },
        entries: [{ kind: 'success', text: `Created ${cmd === 'mkdir' ? 'folder' : 'file'} ${target}` }],
      };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'mv') {
    if (!rest[0] || !rest[1]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: mv <source> <destination>', failedCommand: trimmed }] };
    }
    try {
      const src = resolveTerminalPath(cwd, rest[0]);
      const dst = resolveTerminalPath(cwd, rest[1]);
      const nextNodes = renameVirtualNode(project.nodes, src, dst);
      const nextOpen = project.openPaths.map((p) => (p === src ? dst : p));
      return {
        nextCwd: cwd,
        nextProject: {
          ...project,
          nodes: nextNodes,
          openPaths: nextOpen,
          activePath: project.activePath === src ? dst : project.activePath,
          updatedAt: Date.now(),
        },
        entries: [{ kind: 'success', text: `Moved ${src} -> ${dst}` }],
      };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'cp') {
    const cleanArgs = rest.filter((a) => !a.startsWith('-'));
    if (cleanArgs.length < 2) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: cp [-r] <source> <destination>', failedCommand: trimmed }] };
    }
    try {
      const src = resolveTerminalPath(cwd, cleanArgs[0]);
      const dst = resolveTerminalPath(cwd, cleanArgs[1]);
      const nextNodes = copyVirtualNode(project.nodes, src, dst);
      return {
        nextCwd: cwd,
        nextProject: {
          ...project,
          nodes: nextNodes,
          updatedAt: Date.now(),
        },
        entries: [{ kind: 'success', text: `Copied ${src} -> ${dst}` }],
      };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'nano' || cmd === 'vi' || cmd === 'edit') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} <file>`, failedCommand: trimmed }] };
    }
    try {
      const target = normalizeVirtualPath(resolveTerminalPath(cwd, rest[0]));
      const existing = project.nodes.find((n) => n.path === target);
      if (existing && existing.kind === 'folder') {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `${cmd}: ${target} is a directory`, failedCommand: trimmed }] };
      }
      const nextNodes = existing ? project.nodes : upsertVirtualNode(project.nodes, target, 'file', '');
      const openPaths = project.openPaths.includes(target) ? project.openPaths : [...project.openPaths, target];
      return {
        nextCwd: cwd,
        openFilePath: target,
        nextProject: {
          ...project,
          nodes: nextNodes,
          openPaths,
          activePath: target,
          updatedAt: existing ? project.updatedAt : Date.now(),
        },
        entries: [{ kind: 'success', text: `Opened ${target} in Code Editor.` }],
      };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'head' || cmd === 'tail' || cmd === 'wc' || cmd === 'sort') {
    let lineCount = 10;
    const fileArgs: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '-n' && rest[i + 1]) {
        lineCount = Math.max(1, Math.min(200, Number(rest[i + 1]) || 10));
        i++;
      } else if (!rest[i].startsWith('-')) {
        fileArgs.push(rest[i]);
      }
    }
    if (!fileArgs[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} <file>`, failedCommand: trimmed }] };
    }
    try {
      const target = resolveTerminalPath(cwd, fileArgs[0]);
      const file = project.nodes.find((n) => n.path === target && n.kind === 'file');
      if (!file) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `${cmd}: ${fileArgs[0]}: No such file`, failedCommand: trimmed }] };
      }
      const text = file.content || '';
      const lines = text.split('\n');
      if (cmd === 'head') {
        return { nextCwd: cwd, entries: [{ kind: 'stdout', text: lines.slice(0, lineCount).join('\n') }] };
      }
      if (cmd === 'tail') {
        return { nextCwd: cwd, entries: [{ kind: 'stdout', text: lines.slice(-lineCount).join('\n') }] };
      }
      if (cmd === 'sort') {
        return { nextCwd: cwd, entries: [{ kind: 'stdout', text: [...lines].sort().join('\n') }] };
      }
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      return { nextCwd: cwd, entries: [{ kind: 'stdout', text: `  ${lines.length}  ${words}  ${text.length} ${file.path}` }] };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'chmod') {
    if (rest.length < 2) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: chmod <mode> <path>', failedCommand: trimmed }] };
    }
    const target = resolveTerminalPath(cwd, rest[rest.length - 1]);
    if (!project.nodes.some((n) => n.path === target)) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `chmod: cannot access '${rest[rest.length - 1]}': No such file or directory`, failedCommand: trimmed }] };
    }
    return { nextCwd: cwd, entries: [{ kind: 'success', text: `Updated permissions (${rest[0]}) for ${target}` }] };
  }

  if (cmd === 'echo') {
    return { nextCwd: cwd, entries: [{ kind: 'stdout', text: rest.join(' ') }] };
  }

  if (cmd === 'rm') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: rm <path>', failedCommand: trimmed }] };
    }
    try {
      const target = resolveTerminalPath(cwd, rest[0]);
      if (!project.nodes.some((n) => n.path === target)) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `rm: ${rest[0]}: No such file or directory`, failedCommand: trimmed }] };
      }
      const nextNodes = deleteVirtualNode(project.nodes, target);
      const prefix = `${target}/`;
      const nextOpen = project.openPaths.filter((p) => p !== target && !p.startsWith(prefix));
      const activeGone = project.activePath === target || (project.activePath || '').startsWith(prefix);
      return {
        nextCwd: cwd,
        nextProject: {
          ...project,
          nodes: nextNodes,
          openPaths: nextOpen,
          activePath: activeGone ? nextOpen[0] || null : project.activePath,
          updatedAt: Date.now(),
        },
        entries: [{ kind: 'info', text: `Removed ${target}` }],
      };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message, failedCommand: trimmed }] };
    }
  }

  if (cmd === 'find') {
    const pattern = (rest[0] || '').toLowerCase();
    const matches = project.nodes
      .filter((n) => !pattern || n.path.toLowerCase().includes(pattern))
      .map((n) => (n.kind === 'folder' ? `${n.path}/` : n.path));
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stdout', text: matches.length ? matches.join('\n') : '(no matches)' }],
    };
  }

  if (cmd === 'grep') {
    const needle = rest[0];
    if (!needle) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: grep <search-text> [file]', failedCommand: trimmed }] };
    }
    const targetFile = rest[1] ? resolveTerminalPath(cwd, rest[1]) : null;
    const files = project.nodes.filter(
      (n) => n.kind === 'file' && (!targetFile || n.path === targetFile),
    );
    const hits: string[] = [];
    for (const f of files) {
      const lines = (f.content || '').split('\n');
      lines.forEach((line, idx) => {
        if (line.includes(needle)) {
          hits.push(`${f.path}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stdout', text: hits.length ? hits.join('\n') : '(no matches found)' }],
    };
  }

  if (cmd === 'env') {
    const envFile = project.nodes.find((n) => n.kind === 'file' && n.path === '.env');
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: envFile?.content?.trim() ? 'stdout' : 'info',
          text: envFile?.content?.trim() || '(no .env variables defined yet — use: export KEY=VALUE)',
        },
      ],
    };
  }

  if (cmd === 'export') {
    const rawAssign = rest.join(' ').trim();
    const eq = rawAssign.indexOf('=');
    if (eq <= 0) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: export KEY=VALUE', failedCommand: trimmed }] };
    }
    const key = rawAssign.slice(0, eq).trim();
    const val = rawAssign.slice(eq + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Invalid environment variable name "${key}".`, failedCommand: trimmed }] };
    }
    const existing = project.nodes.find((n) => n.kind === 'file' && n.path === '.env')?.content || '';
    const lines = existing.split('\n').filter((l) => l.trim() && !l.startsWith(`${key}=`));
    lines.push(`${key}=${val}`);
    const nextNodes = upsertVirtualNode(project.nodes, '.env', 'file', `${lines.join('\n')}\n`);
    return {
      nextCwd: cwd,
      nextProject: { ...project, nodes: nextNodes, updatedAt: Date.now() },
      entries: [{ kind: 'success', text: `Set ${key} in workspace .env` }],
    };
  }

  if (cmd === 'pkg' || cmd === 'apt' || cmd === 'apt-get') {
    const sub = (rest[0] || '').toLowerCase();
    const pkgFile = project.nodes.find((n) => n.kind === 'file' && n.path === '.termux-packages.json');
    let pkgData: { packages: Record<string, { version: string; installedAt: string; note: string }> } = {
      packages: {},
    };
    if (pkgFile?.content) {
      try {
        const parsed = JSON.parse(pkgFile.content);
        if (parsed && typeof parsed.packages === 'object') pkgData = parsed;
      } catch {
        /* reset malformed */
      }
    }

    if (sub === 'install' || sub === 'add') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} install <package>`, failedCommand: trimmed }] };
      }
      const added: string[] = [];
      for (const rawPkg of targets) {
        const cleanPkg = rawPkg.trim().toLowerCase();
        if (!/^[a-z0-9._+-]{1,64}$/.test(cleanPkg)) {
          return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Invalid Termux package name "${rawPkg}".`, failedCommand: trimmed }] };
        }
        const canonical = cleanPkg === 'node' ? 'nodejs' : cleanPkg === 'java' ? 'openjdk-17' : cleanPkg;
        pkgData.packages[canonical] = {
          version: 'declared-termux',
          installedAt: new Date().toISOString(),
          note: `Run in Android Termux shell: pkg install ${canonical}`,
        };
        added.push(canonical);
      }
      const nextNodes = upsertVirtualNode(
        project.nodes,
        '.termux-packages.json',
        'file',
        JSON.stringify(pkgData, null, 2),
      );
      return {
        nextCwd: cwd,
        nextProject: { ...project, nodes: nextNodes, updatedAt: Date.now() },
        entries: [
          {
            kind: 'success',
            text: [
              `Recorded Termux package(s) in .termux-packages.json: ${added.join(', ')}.`,
              `Honest runtime note: native ELF binaries execute inside the Android Termux app shell (pkg install ${added.join(' ')}); browser/WebView runs JavaScript via the isolated worker + ESM importmap.`,
            ].join('\n'),
          },
        ],
      };
    }

    if (sub === 'remove' || sub === 'uninstall' || sub === 'purge') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-')).map((s) => s.toLowerCase());
      const removed: string[] = [];
      for (const t of targets) {
        const canonical = t === 'node' ? 'nodejs' : t === 'java' ? 'openjdk-17' : t;
        if (pkgData.packages[canonical]) {
          delete pkgData.packages[canonical];
          removed.push(canonical);
        }
      }
      if (!removed.length) {
        return { nextCwd: cwd, entries: [{ kind: 'info', text: 'No matching Termux packages found in .termux-packages.json.' }] };
      }
      const nextNodes = upsertVirtualNode(
        project.nodes,
        '.termux-packages.json',
        'file',
        JSON.stringify(pkgData, null, 2),
      );
      return {
        nextCwd: cwd,
        nextProject: { ...project, nodes: nextNodes, updatedAt: Date.now() },
        entries: [{ kind: 'info', text: `Removed ${removed.join(', ')} from .termux-packages.json.` }],
      };
    }

    if (sub === 'ls' || sub === 'list' || sub === 'list-installed') {
      const entriesList = Object.entries(pkgData.packages);
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: 'stdout',
            text: entriesList.length
              ? entriesList.map(([name, meta]) => `${name} (${meta.version})`).join('\n')
              : '(no Termux packages declared yet — use pkg install <tool>)',
          },
        ],
      };
    }

    if (sub === 'search' || sub === 'show') {
      const q = rest.slice(1).join(' ').trim();
      if (!q) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} ${sub} <package>`, failedCommand: trimmed }] };
      }
      const res = await discoverPackagesFromRegistry('pkg', q, sub === 'show' ? q : '');
      if (!res || res.items.length === 0) {
        return {
          nextCwd: cwd,
          entries: [{ kind: 'info', text: `No matching Termux package metadata found for "${q}". Try exact package name (e.g. python, nodejs, git, php, openssh, clang).` }],
        };
      }
      const lines = res.items.map(
        (it) =>
          `${it.name} (${it.version}) [${res.trustedSource}]\n  ${it.description}\n  Dependencies: ${it.dependencies.join(', ') || 'none'}\n  Install: ${it.installCommand} · ${it.runtimeCompatibility}`,
      );
      return {
        nextCwd: cwd,
        exitCode: 0,
        entries: [{ kind: 'stdout', text: lines.join('\n\n') }],
      };
    }

    if (sub === 'update' || sub === 'upgrade') {
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: 'info',
            text: 'Workspace package registry uses live HTTPS lookup for npm (registry.npmjs.org), PyPI (pypi.org), and Termux official repository. On Android Termux, run: pkg update && pkg upgrade -y',
          },
        ],
      };
    }

    return {
      nextCwd: cwd,
      entries: [{ kind: 'stderr', text: `Supported ${cmd} commands: search <q>, show <pkg>, install <pkg>, uninstall <pkg>, ls, update`, failedCommand: trimmed }],
    };
  }

  if (isTermuxApiCommandName(cmd)) {
    const bridge = getMobileBridge();
    const spec = TERMUX_API_TOOLS.find((t) => t.command === cmd);
    if (bridge?.runTermuxApiCommand) {
      if (!bridge.isTermuxInstalled?.() || !bridge.isTermuxApiInstalled?.()) {
        return {
          nextCwd: cwd,
          exitCode: 127,
          entries: [
            {
              kind: 'stderr',
              text: `${cmd}: Requires both Termux (com.termux) and Termux:API (com.termux.api) Android apps installed + "pkg install termux-api".`,
              failedCommand: trimmed,
            },
          ],
        };
      }
      const reqId = `tapi_${makeNodeId()}`;
      bridge.runTermuxApiCommand(reqId, cmd, JSON.stringify(rest));
      return {
        nextCwd: cwd,
        exitCode: 0,
        entries: [{ kind: 'info', text: `Dispatched ${cmd} to Android Termux:API (awaiting PendingIntent response)...` }],
      };
    }
    return {
      nextCwd: cwd,
      exitCode: 127,
      entries: [
        {
          kind: 'stderr',
          text: `${cmd}${spec ? ` (${spec.purpose})` : ''}: Termux:API Android hardware bridge is only available inside the DARK MASK AI Android APK with com.termux + com.termux.api installed.`,
          failedCommand: trimmed,
        },
      ],
    };
  }

  if (cmd === 'git') {
    const sub = (rest[0] || '').toLowerCase();
    if (sub === '--version' || sub === 'version' || sub === '-v') {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'info', text: 'Workspace VCS tracker active (WebView has no native git binary; export ZIP or run git inside Android Termux).' }],
      };
    }
    if (sub === 'status') {
      const fileCount = project.nodes.filter((n) => n.kind === 'file').length;
      const distCount = project.nodes.filter((n) => n.kind === 'file' && n.path.startsWith('dist/')).length;
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: 'stdout',
            text: `Project "${project.name}"\nTracked workspace files: ${fileCount}\nGenerated dist/ artifacts: ${distCount}\nLast saved: ${new Date(project.updatedAt).toLocaleString()}`,
          },
        ],
      };
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: 'info', text: `Git binary executes on host OS / Android Termux. Supported here: git status, git --version, or use File Manager ZIP Export.` }],
    };
  }

  if (cmd === 'python' || cmd === 'python3' || cmd === 'php' || cmd === 'java' || cmd === 'javac' || cmd === 'gcc' || cmd === 'g++') {
    if (rest.includes('--version') || rest.includes('-v') || rest.includes('-version') || !rest.length) {
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: 'info',
            text: `${cmd}: Native compiler/interpreter binary is not bundled inside the WebView sandbox. Syntax checks run locally here; execute full ${cmd} runtime inside Android Termux (pkg install ${cmd === 'python' || cmd === 'python3' ? 'python' : cmd === 'java' || cmd === 'javac' ? 'openjdk-17' : cmd === 'gcc' || cmd === 'g++' ? 'clang' : cmd}).`,
          },
        ],
      };
    }
    const targetPath = resolveTerminalPath(cwd, rest[0]);
    const file = project.nodes.find((n) => n.path === targetPath && n.kind === 'file');
    if (!file) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `${cmd}: file not found "${rest[0]}"`, failedCommand: trimmed }] };
    }
    const diags = analyzeCodeDiagnostics(file.content || '', file.language || 'text');
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'info',
          text: `${cmd} ran structural syntax validation on ${file.path} (native execution requires Termux/host toolchain):`,
        },
        {
          kind: diags.some((d) => d.severity === 'error') ? 'stderr' : 'success',
          text: diags.length ? diags.map((d) => `${d.severity.toUpperCase()} ${file.path}:${d.line} — ${d.message}`).join('\n') : `${file.path}: 0 syntax issues.`,
          failedCommand: diags.some((d) => d.severity === 'error') ? trimmed : undefined,
        },
      ],
    };
  }

  if (cmd === 'check') {
    const targetPath = rest[0] ? resolveTerminalPath(cwd, rest[0]) : project.activePath;
    const targets = targetPath
      ? project.nodes.filter((n) => n.path === targetPath && n.kind === 'file')
      : project.nodes.filter((n) => n.kind === 'file');
    if (!targets.length) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'No matching file to check.', failedCommand: trimmed }] };
    }
    const lines: string[] = [];
    let errorsCount = 0;
    for (const f of targets) {
      const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text');
      if (!diags.length) {
        lines.push(`OK  ${f.path} (0 diagnostics)`);
      } else {
        for (const d of diags) {
          if (d.severity === 'error') errorsCount += 1;
          lines.push(`${d.severity.toUpperCase()}  ${f.path}:${d.line}:${d.col}  ${d.message}`);
        }
      }
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: errorsCount > 0 ? 'stderr' : 'success', text: lines.join('\n'), failedCommand: errorsCount > 0 ? trimmed : undefined }],
    };
  }

  if (cmd === 'run' || cmd === 'node') {
    if (cmd === 'node' && (rest[0] === '-v' || rest[0] === '--version')) {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stdout', text: 'Sandbox JS Engine: Browser/WebView ES2022 Web Worker (ESM Preview via esm.sh)' }],
      };
    }
    const targetPath = rest[0]
      ? resolveTerminalPath(cwd, rest[0])
      : project.activePath || project.nodes.find((n) => n.kind === 'file' && n.path.endsWith('.js'))?.path || '';
    const file = project.nodes.find((n) => n.path === targetPath && n.kind === 'file');
    if (!file) {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stderr', text: `Cannot find runnable file "${targetPath || '(none)'}".`, failedCommand: trimmed }],
      };
    }

    const lang = file.language || 'text';
    if (lang === 'javascript') {
      const runner = executeJavaScriptIsolated(file.content || '');
      onSpawnWorkerAbort?.(runner.abort);
      const outcome = await runner.promise;
      onSpawnWorkerAbort?.(null);
      const entries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>> = outcome.logs.map((l) => ({
        kind: l.kind,
        text: l.text,
        failedCommand: l.kind === 'stderr' ? trimmed : undefined,
      }));
      entries.push({
        kind: outcome.ok ? 'success' : 'stderr',
        text: outcome.ok
          ? `Process exited with code 0 (${outcome.durationMs}ms)`
          : `Process exited with errors (${outcome.durationMs}ms)`,
        failedCommand: outcome.ok ? undefined : trimmed,
      });
      return { nextCwd: cwd, entries };
    }

    if (lang === 'html' || lang === 'xml') {
      const diags = analyzeCodeDiagnostics(file.content || '', lang);
      const errors = diags.filter((d) => d.severity === 'error');
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: errors.length ? 'stderr' : 'success',
            text: errors.length
              ? errors.map((e) => `${file.path}:${e.line} ${e.message}`).join('\n')
              : `${file.path} validated cleanly.${lang === 'html' ? ' Open Live Preview tab to interact with the rendered app.' : ''}`,
            failedCommand: errors.length ? trimmed : undefined,
          },
        ],
      };
    }

    const diags = analyzeCodeDiagnostics(file.content || '', lang);
    const header =
      lang === 'python'
        ? 'Python interpreter binary is not bundled in Android WebView; ran structural & syntax validation:'
        : `${lang.toUpperCase()} native compiler toolchain (javac/gcc/g++) is not bundled inside Android WebView; ran structural & syntax validation:`;
    const hasErr = diags.some((d) => d.severity === 'error');
    const report = diags.length
      ? diags.map((d) => `${d.severity.toUpperCase()} ${file.path}:${d.line} — ${d.message}`).join('\n')
      : `${file.path}: Syntax & delimiter checks passed with 0 issues. Export ZIP to compile/run on host toolchain.`;
    return {
      nextCwd: cwd,
      entries: [
        { kind: 'info', text: header },
        { kind: hasErr ? 'stderr' : 'success', text: report, failedCommand: hasErr ? trimmed : undefined },
      ],
    };
  }

  if (cmd === 'build') {
    const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));
    if (!files.length) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Build failed: project has no source files.', failedCommand: trimmed }] };
    }
    const issues: string[] = [];
    for (const f of files) {
      const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text').filter(
        (d) => d.severity === 'error',
      );
      for (const d of diags) {
        issues.push(`${f.path}:${d.line}:${d.col} — ${d.message}`);
      }
    }
    if (issues.length) {
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: 'stderr',
            text: `Build aborted with ${issues.length} syntax error(s):\n${issues.join('\n')}`,
            failedCommand: trimmed,
          },
        ],
      };
    }

    let nextNodes = deleteVirtualNode(project.nodes, 'dist');
    const htmlEntry = files.find((f) => f.path.toLowerCase() === 'index.html') || files.find((f) => f.language === 'html');
    const totalBytes = files.reduce((acc, f) => acc + (f.content || '').length, 0);
    const manifest = JSON.stringify(
      {
        project: project.name,
        builtAt: new Date().toISOString(),
        files: files.map((f) => ({ path: f.path, bytes: (f.content || '').length, language: f.language })),
        totalBytes,
        entryHtml: htmlEntry?.path || null,
      },
      null,
      2,
    );
    nextNodes = upsertVirtualNode(nextNodes, 'dist/build-manifest.json', 'file', manifest);
    if (htmlEntry) {
      const bundled = buildPreviewHtmlFromProject(project);
      nextNodes = upsertVirtualNode(nextNodes, 'dist/index.html', 'file', bundled.html || htmlEntry.content || '');
    }
    return {
      nextCwd: cwd,
      nextProject: {
        ...project,
        nodes: nextNodes,
        updatedAt: Date.now(),
      },
      entries: [
        {
          kind: 'success',
          text: `Build succeeded (${files.length} files, ${totalBytes} bytes). Generated dist/build-manifest.json${htmlEntry ? ' & bundled dist/index.html' : ''}.`,
        },
      ],
    };
  }

  if (cmd === 'clean') {
    const hasDist = project.nodes.some((n) => n.path === 'dist' || n.path.startsWith('dist/'));
    if (!hasDist) {
      return { nextCwd: cwd, entries: [{ kind: 'info', text: 'Workspace already clean (no dist/ folder).' }] };
    }
    const nextNodes = deleteVirtualNode(project.nodes, 'dist');
    const nextOpen = project.openPaths.filter((p) => p !== 'dist' && !p.startsWith('dist/'));
    return {
      nextCwd: cwd,
      nextProject: {
        ...project,
        nodes: nextNodes,
        openPaths: nextOpen,
        activePath: project.activePath?.startsWith('dist/') ? nextOpen[0] || null : project.activePath,
        updatedAt: Date.now(),
      },
      entries: [{ kind: 'success', text: 'Removed dist/ build output directory.' }],
    };
  }

  if (cmd === 'lint' || cmd === 'debug') {
    const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));
    if (!files.length) {
      return { nextCwd: cwd, entries: [{ kind: 'info', text: 'No source files to scan.' }] };
    }
    const reportLines: string[] = [];
    let errCount = 0;
    let warnCount = 0;
    for (const f of files) {
      const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text');
      for (const d of diags) {
        if (d.severity === 'error') errCount += 1;
        else warnCount += 1;
        reportLines.push(`${d.severity.toUpperCase()}  ${f.path}:${d.line}:${d.col}  ${d.message}`);
      }
    }
    if (!reportLines.length) {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'success', text: `Workspace clean: scanned ${files.length} source file(s), 0 errors, 0 warnings.` }],
      };
    }
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: errCount > 0 ? 'stderr' : 'info',
          text: `${errCount} error(s), ${warnCount} warning(s) across ${files.length} file(s):\n${reportLines.join('\n')}`,
          failedCommand: errCount > 0 ? trimmed : undefined,
        },
      ],
    };
  }

  if (cmd === 'npm') {
    const sub = (rest[0] || '').toLowerCase();
    if (sub === 'install' || sub === 'i' || sub === 'add') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: npm install <package> [package2 ...]', failedCommand: trimmed }] };
      }
      try {
        let nextNodes = project.nodes;
        const labels: string[] = [];
        for (const pkg of targets) {
          const out = installPackageIntoNodes(nextNodes, pkg, 'npm');
          nextNodes = out.nodes;
          labels.push(out.installedLabel);
        }
        const openPaths = project.openPaths.includes('package.json')
          ? project.openPaths
          : [...project.openPaths, 'package.json'];
        return {
          nextCwd: cwd,
          nextProject: { ...project, nodes: nextNodes, openPaths, updatedAt: Date.now() },
          entries: [
            {
              kind: 'success',
              text: `Installed ${labels.join(', ')}. Live Preview automatically resolves ESM packages via importmap (esm.sh).`,
            },
          ],
        };
      } catch (err: any) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err?.message || 'npm install failed.', failedCommand: trimmed }] };
      }
    }
    if (sub === 'uninstall' || sub === 'rm' || sub === 'remove') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: npm uninstall <package>', failedCommand: trimmed }] };
      }
      let nextNodes = project.nodes;
      const removed: string[] = [];
      for (const pkg of targets) {
        const res = uninstallPackageFromNodes(nextNodes, pkg, 'npm');
        nextNodes = res.nodes;
        if (res.removed) removed.push(res.label);
      }
      return {
        nextCwd: cwd,
        nextProject: removed.length ? { ...project, nodes: nextNodes, updatedAt: Date.now() } : undefined,
        entries: [
          {
            kind: removed.length ? 'info' : 'stderr',
            text: removed.length
              ? `Removed ${removed.join(', ')}.`
              : `Package(s) not listed in package.json dependencies.`,
            failedCommand: removed.length ? undefined : trimmed,
          },
        ],
      };
    }
    if (sub === 'ls' || sub === 'list') {
      const pkgFile = project.nodes.find((n) => n.kind === 'file' && n.path.toLowerCase() === 'package.json');
      if (!pkgFile?.content) {
        return { nextCwd: cwd, entries: [{ kind: 'info', text: '(no package.json in project yet)' }] };
      }
      try {
        const parsed = JSON.parse(pkgFile.content);
        const deps = Object.entries(parsed?.dependencies || {});
        return {
          nextCwd: cwd,
          entries: [
            {
              kind: 'stdout',
              text: deps.length
                ? deps.map(([k, v]) => `${k}@${v}`).join('\n')
                : '(no npm dependencies installed)',
            },
          ],
        };
      } catch {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'package.json contains invalid JSON.', failedCommand: trimmed }] };
      }
    }
    if (sub === 'update' || sub === 'upgrade') {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'info', text: 'ESM packages resolved dynamically via esm.sh; specify version tags (e.g. npm install chart.js@4.4.3) to pin.' }],
      };
    }
    if (sub === 'run') {
      const script = (rest[1] || '').toLowerCase();
      if (script === 'build' || script === 'check' || script === 'test' || script === 'lint') {
        return runTerminalCommand(script, project, cwd, commandHistory, onSpawnWorkerAbort);
      }
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stderr', text: 'Supported npm scripts: build, check, lint, test.', failedCommand: trimmed }],
      };
    }
    if (sub === 'test') {
      return runTerminalCommand('test', project, cwd, commandHistory, onSpawnWorkerAbort);
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stderr', text: 'Supported npm commands: install <pkg>, uninstall <pkg>, ls, run <script>, test', failedCommand: trimmed }],
    };
  }

  if (cmd === 'pip' || cmd === 'pip3') {
    const sub = (rest[0] || '').toLowerCase();
    if (sub === 'install') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: pip install <package>', failedCommand: trimmed }] };
      }
      try {
        let nextNodes = project.nodes;
        const labels: string[] = [];
        for (const pkg of targets) {
          const out = installPackageIntoNodes(nextNodes, pkg, 'pip');
          nextNodes = out.nodes;
          labels.push(out.installedLabel);
        }
        const openPaths = project.openPaths.includes('requirements.txt')
          ? project.openPaths
          : [...project.openPaths, 'requirements.txt'];
        return {
          nextCwd: cwd,
          nextProject: { ...project, nodes: nextNodes, openPaths, updatedAt: Date.now() },
          entries: [{ kind: 'success', text: `Added ${labels.join(', ')}.` }],
        };
      } catch (err: any) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err?.message || 'pip install failed.', failedCommand: trimmed }] };
      }
    }
    if (sub === 'uninstall' || sub === 'remove') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: pip uninstall <package>', failedCommand: trimmed }] };
      }
      let nextNodes = project.nodes;
      const removed: string[] = [];
      for (const pkg of targets) {
        const res = uninstallPackageFromNodes(nextNodes, pkg, 'pip');
        nextNodes = res.nodes;
        if (res.removed) removed.push(res.label);
      }
      return {
        nextCwd: cwd,
        nextProject: removed.length ? { ...project, nodes: nextNodes, updatedAt: Date.now() } : undefined,
        entries: [{ kind: removed.length ? 'info' : 'stderr', text: removed.length ? `Removed ${removed.join(', ')}.` : 'Package not found in requirements.txt.', failedCommand: removed.length ? undefined : trimmed }],
      };
    }
    if (sub === 'list') {
      const req = project.nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stdout', text: req?.content?.trim() || '(no requirements.txt packages)' }],
      };
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stderr', text: 'Supported pip commands: install <pkg>, uninstall <pkg>, list', failedCommand: trimmed }],
    };
  }

  if (cmd === 'test') {
    const jsHelperFiles = project.nodes.filter(
      (n) =>
        n.kind === 'file' &&
        n.language === 'javascript' &&
        !n.path.startsWith('dist/') &&
        !/\.(test|spec)\.js$/i.test(n.path) &&
        n.path !== 'sw.js',
    );
    const testFiles = project.nodes.filter(
      (n) =>
        n.kind === 'file' &&
        n.language === 'javascript' &&
        (/\.(test|spec)\.js$/i.test(n.path) || (n.content || '').includes('console.assert') || (n.content || '').includes('assert.')),
    );

    const runCodeSnippet = async (sourceCode: string): Promise<{ ok: boolean; logs: Array<{ kind: 'stdout' | 'stderr'; text: string }>; durationMs: number }> => {
      const domPrelude = `
        const __mockEl = () => ({
          textContent: '',
          innerHTML: '',
          value: '',
          style: {},
          setAttribute: () => {},
          getAttribute: () => 'dark',
          addEventListener: () => {},
          classList: { add: () => {}, remove: () => {}, toggle: () => {} }
        });
        const document = typeof globalThis.document !== 'undefined' ? globalThis.document : {
          documentElement: __mockEl(),
          getElementById: () => __mockEl(),
          querySelector: () => __mockEl(),
          querySelectorAll: () => [],
          addEventListener: () => {},
          createElement: () => __mockEl(),
          body: __mockEl()
        };
        const window = typeof globalThis.window !== 'undefined' ? globalThis.window : {
          addEventListener: () => {},
          location: { href: 'http://localhost/' },
          innerWidth: 390
        };
        const assert = {
          _passed: 0,
          strictEqual(a, b, msg) {
            if (a !== b) throw new Error(msg || ('Expected ' + JSON.stringify(b) + ' but got ' + JSON.stringify(a)));
            assert._passed += 1;
          },
          deepStrictEqual(a, b, msg) {
            if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg || 'Deep equality assertion failed');
            assert._passed += 1;
          },
          ok(v, msg) {
            if (!v) throw new Error(msg || 'Assertion failed');
            assert._passed += 1;
          }
        };
      `;
      const combined = `${domPrelude}\n${sourceCode}\nif (assert._passed > 0) { console.log('Assertions passed: ' + assert._passed); }`;

      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
        const runner = executeJavaScriptIsolated(combined);
        onSpawnWorkerAbort?.(runner.abort);
        const out = await runner.promise;
        onSpawnWorkerAbort?.(null);
        return out;
      }

      // Direct sandboxed function evaluation fallback for non-Worker unit test environments
      const t0 = Date.now();
      const logs: Array<{ kind: 'stdout' | 'stderr'; text: string }> = [];
      const mockConsole = {
        log: (...a: unknown[]) => logs.push({ kind: 'stdout', text: a.map(String).join(' ') }),
        info: (...a: unknown[]) => logs.push({ kind: 'stdout', text: a.map(String).join(' ') }),
        warn: (...a: unknown[]) => logs.push({ kind: 'stderr', text: a.map(String).join(' ') }),
        error: (...a: unknown[]) => logs.push({ kind: 'stderr', text: a.map(String).join(' ') }),
        assert: (cond: unknown, msg?: string) => {
          if (!cond) throw new Error(msg || 'console.assert failed');
        },
      };
      try {
        const fn = new Function('console', `"use strict";\n${combined}`);
        fn(mockConsole);
        return { ok: true, logs, durationMs: Math.max(1, Date.now() - t0) };
      } catch (err: any) {
        logs.push({ kind: 'stderr', text: err?.message || String(err) });
        return { ok: false, logs, durationMs: Math.max(1, Date.now() - t0) };
      }
    };

    const outEntries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>> = [];
    let passedCount = 0;
    let failedCount = 0;

    // 1. Real HTML/CSS/JSON structural & reference smoke checks
    const htmlFiles = project.nodes.filter((n) => n.kind === 'file' && (n.path.endsWith('.html') || n.path.endsWith('.htm')) && !n.path.startsWith('dist/'));
    const allFilePaths = new Set(project.nodes.filter((n) => n.kind === 'file').map((n) => n.path));
    for (const hf of htmlFiles) {
      const html = hf.content || '';
      const diags = analyzeCodeDiagnostics(html, 'html').filter((d) => d.severity === 'error');
      const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
      const hasTitle = /<title>[^<]+<\/title>/i.test(html);
      const brokenRefs: string[] = [];
      const refRe = /(?:src|href)=["']([^"':#?]+)["']/gi;
      let rm: RegExpExecArray | null;
      while ((rm = refRe.exec(html)) !== null) {
        const refPath = rm[1].replace(/^\.\//, '');
        if (!refPath.startsWith('http') && !allFilePaths.has(refPath)) {
          brokenRefs.push(refPath);
        }
      }
      if (diags.length || !hasViewport || !hasTitle || brokenRefs.length) {
        failedCount += 1;
        const reasons = [
          ...diags.map((d) => `line ${d.line}: ${d.message}`),
          ...(!hasViewport ? ['missing responsive viewport meta'] : []),
          ...(!hasTitle ? ['missing <title>'] : []),
          ...(brokenRefs.length ? [`missing linked asset(s): ${brokenRefs.join(', ')}`] : []),
        ];
        outEntries.push({ kind: 'stderr', text: `FAIL  ${hf.path} — ${reasons.join('; ')}`, failedCommand: trimmed });
      } else {
        passedCount += 1;
        outEntries.push({ kind: 'success', text: `PASS  ${hf.path} (HTML structure, meta & asset links verified)` });
      }
    }

    // 2. Real JS unit tests OR runtime execution smoke test over app scripts
    if (testFiles.length > 0) {
      const sharedLibs = jsHelperFiles.map((h) => `/* ${h.path} */\n${h.content || ''}`).join('\n\n');
      for (const tf of testFiles) {
        const outcome = await runCodeSnippet(`${sharedLibs}\n\n/* ${tf.path} */\n${tf.content || ''}`);
        for (const log of outcome.logs) {
          outEntries.push({ kind: log.kind, text: log.text });
        }
        if (!outcome.ok) {
          failedCount += 1;
          outEntries.push({
            kind: 'stderr',
            text: `FAIL  ${tf.path} (${outcome.durationMs}ms)`,
            failedCommand: trimmed,
          });
        } else {
          passedCount += 1;
          outEntries.push({
            kind: 'success',
            text: `PASS  ${tf.path} (${outcome.durationMs}ms)`,
          });
        }
      }
    } else if (jsHelperFiles.length > 0) {
      for (const jf of jsHelperFiles) {
        const outcome = await runCodeSnippet(jf.content || '');
        for (const log of outcome.logs) {
          outEntries.push({ kind: log.kind, text: log.text });
        }
        if (!outcome.ok) {
          failedCount += 1;
          outEntries.push({
            kind: 'stderr',
            text: `FAIL  ${jf.path} runtime smoke test (${outcome.durationMs}ms)`,
            failedCommand: trimmed,
          });
        } else {
          passedCount += 1;
          outEntries.push({
            kind: 'success',
            text: `PASS  ${jf.path} runtime smoke check (${outcome.durationMs}ms)`,
          });
        }
      }
    }

    // 3. Validate remaining non-HTML/non-JS source files (JSON/CSS/Python/Kotlin/Java/C/C++)
    const otherFiles = project.nodes.filter(
      (n) =>
        n.kind === 'file' &&
        !n.path.startsWith('dist/') &&
        n.language !== 'html' &&
        n.language !== 'javascript' &&
        n.language !== 'markdown' &&
        n.language !== 'text',
    );
    for (const f of otherFiles) {
      const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text').filter((d) => d.severity === 'error');
      if (diags.length) {
        failedCount += 1;
        outEntries.push({ kind: 'stderr', text: `FAIL  ${f.path}:${diags[0].line} — ${diags[0].message}`, failedCommand: trimmed });
      } else {
        passedCount += 1;
        outEntries.push({ kind: 'success', text: `PASS  ${f.path} (validated)` });
      }
    }

    outEntries.push({
      kind: failedCount > 0 ? 'stderr' : 'info',
      text: `Test summary: ${passedCount} passed, ${failedCount} failed.`,
      failedCommand: failedCount > 0 ? trimmed : undefined,
    });
    return { nextCwd: cwd, exitCode: failedCount > 0 ? 1 : 0, entries: outEntries };
  }

  return {
    nextCwd: cwd,
    entries: [
      {
        kind: 'stderr',
        text: `Unknown command "${cmd}". Type "help" for shell commands or enable AI + Shell mode to speak naturally.`,
        failedCommand: trimmed,
      },
    ],
  };
}

export function createTerminalEntry(
  kind: TerminalEntry['kind'],
  text: string,
  cwd?: string,
  failedCommand?: string,
  meta?: {
    command?: string;
    exitCode?: number;
    status?: TerminalEntry['status'];
    durationMs?: number;
  },
): TerminalEntry {
  return {
    id: makeNodeId(),
    kind,
    text,
    at: Date.now(),
    cwd,
    failedCommand,
    ...(meta || {}),
  };
}

const KNOWN_SHELL_COMMANDS = new Set([
  'ls', 'dir', 'cd', 'pwd', 'cat', 'head', 'tail', 'wc', 'sort', 'echo', 'touch', 'mkdir',
  'cp', 'mv', 'rm', 'chmod', 'find', 'grep', 'nano', 'vi', 'edit',
  'check', 'lint', 'debug', 'run', 'node', 'build', 'clean', 'test', 'history',
  'clear', 'cls', 'help', 'npm', 'pip', 'pip3', 'pkg', 'apt', 'apt-get', 'git',
  'env', 'export', 'python', 'python3', 'php', 'java', 'javac', 'gcc', 'g++', 'sqlite3',
  'curl', 'wget', 'unzip', 'zip', 'tar', 'bash', 'sh', 'ssh',
  'uname', 'whoami', 'which', 'ps', 'jobs', 'kill',
]);

const PACKAGE_MANAGER_CLI = new Set(['npm', 'pip', 'pip3', 'pkg', 'apt', 'apt-get']);

export function looksLikeNaturalLanguageTerminalPrompt(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  const tokens = trimmed.split(/\s+/);
  const firstToken = tokens[0].toLowerCase();
  if (!KNOWN_SHELL_COMMANDS.has(firstToken)) {
    return true;
  }
  if (!PACKAGE_MANAGER_CLI.has(firstToken) && tokens.length >= 2) {
    const restText = tokens.slice(1).join(' ');
    if (
      /\b(install|setup|uninstall|remove|update|upgrade|search|find|karo|koro|lagao|daalo|hatao|chahiye|boshate|kaise|please|explain|what|how|why)\b/i.test(
        restText,
      )
    ) {
      return true;
    }
  }
  return false;
}

export function buildLocalTerminalAiPlan(rawPrompt: string): TerminalAiPlan {
  const trimmed = rawPrompt.trim();
  const lower = trimmed.toLowerCase();
  const id = makeNodeId();

  // Honest OS / Hardware limitation checks
  if (/\b(?:windows\s*(?:10|11|os)?|boot\s+windows|install\s+windows)\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: 'Requested full Windows OS runtime on Android TERMUX',
      action: 'explain',
      packageManager: 'none',
      packages: [],
      commands: ['uname -a'],
      explanation:
        'Android ARM hardware and Termux non-root sandbox cannot natively boot or run full Windows OS. For Windows apps, connect to a remote Windows host over OpenSSH/VNC, or install Linux CLI tools via proot-distro.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  if (/\b(?:kali\s*linux|ubuntu|debian|proot-distro)\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: 'Set up non-root Linux container (proot-distro) inside Android Termux',
      action: 'setup',
      packageManager: 'pkg',
      packages: ['proot-distro'],
      commands: ['pkg install proot-distro'],
      explanation:
        'Android cannot boot full native kernels without root. Inside Android Termux, non-root Linux distributions (Ubuntu/Debian/Kali userspace) run through "pkg install proot-distro". Confirm to declare proot-distro in this workspace.',
      requiresConfirmation: true,
      riskLevel: 'medium',
    };
  }

  if (/\bcall\s*remix|kaliremix\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `Clarify ambiguous package/tool request: "${trimmed}"`,
      action: 'clarify',
      packageManager: 'none',
      packages: [],
      commands: [],
      explanation:
        'Did you mean "Kali Linux" (via Termux proot-distro) or the React web framework "Remix"? Clarify before I plan an installation.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  // Direct HTTPS file download intent
  const urlMatch = trimmed.match(/https:\/\/[^\s"'<>]+/i);
  if (urlMatch && /\b(download|fetch|curl|wget|save|pull|uthao|le\s*aao)\b/i.test(lower)) {
    const targetUrl = urlMatch[0];
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `Download file from ${targetUrl} into active workspace`,
      action: 'download',
      packageManager: 'shell',
      packages: [targetUrl],
      commands: [`download ${targetUrl}`],
      explanation: `Will download ${targetUrl} safely over HTTPS into this workspace and show byte size + destination path.`,
      requiresConfirmation: true,
      riskLevel: 'low',
    };
  }

  // Check system language installs in English / Hindi / Hinglish / Bengali
  const runtimeTools: Array<{ re: RegExp; pkg: string; label: string; bin: string }> = [
    { re: /\b(python|python3|py)\b/i, pkg: 'python', label: 'Python', bin: 'python3' },
    { re: /\b(node\.?js|node|nodejs)\b/i, pkg: 'nodejs', label: 'Node.js', bin: 'node' },
    { re: /\bgit\b/i, pkg: 'git', label: 'Git', bin: 'git' },
    { re: /\bphp\b/i, pkg: 'php', label: 'PHP', bin: 'php' },
    { re: /\b(java|openjdk|jdk)\b/i, pkg: 'openjdk-17', label: 'Java (OpenJDK 17)', bin: 'javac' },
    { re: /\b(c\+\+|gcc|g\+\+|clang)\b/i, pkg: 'clang', label: 'Clang / C++', bin: 'gcc' },
    { re: /\bsqlite\b/i, pkg: 'sqlite', label: 'SQLite', bin: 'sqlite3' },
    { re: /\b(vim|nano|tmux|openssh|curl|wget|unzip|zip|tar|golang|rust|ruby|proot-distro|ffmpeg)\b/i, pkg: '$1', label: 'Termux CLI Tool', bin: '$1' },
  ];

  const isRemove = /\b(remove|uninstall|delete|hatao|hatado|shorao)\b/i.test(lower);
  const isUpdate = /\b(update|upgrade)\b/i.test(lower);
  const isSearch = /\b(search|find|khojo|dhundo|lookup|discover)\b/i.test(lower);
  const isInstall = /\b(install|setup|set up|add|lagao|daalo|chahiye|boshate|koro|karo)\b/i.test(lower);
  const isHindiTone = /[\u0900-\u097F]|\b(mein|aur|kar\s*do|karo|lagao|chahiye|pehle|inst[ao]ll)\b/i.test(trimmed);

  if (isSearch) {
    const cleanedQuery = lower
      .replace(/\b(please|can you|search|find|for|library|libraries|package|packages|tool|tools|in|npm|pip|pypi|github)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || trimmed;
    const mgr: TerminalPackageManager = /\bpip|python\b/i.test(lower)
      ? 'pip'
      : /\bgithub|repo\b/i.test(lower)
        ? 'github'
        : 'npm';
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `Search trusted ${mgr} registry for "${cleanedQuery}"`,
      action: 'search',
      packageManager: mgr,
      packages: [cleanedQuery],
      commands: [],
      explanation: `Will query the verified ${mgr} registry over HTTPS and show compatible results.`,
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  const matchedTools: Array<{ pkg: string; label: string; bin: string }> = [];
  for (const rt of runtimeTools) {
    const match = trimmed.match(rt.re);
    if (match) {
      const resolvedPkg = rt.pkg === '$1' ? match[1].toLowerCase() : rt.pkg;
      const resolvedBin = rt.bin === '$1' ? match[1].toLowerCase() : rt.bin;
      const resolvedLabel = rt.pkg === '$1' ? resolvedPkg : rt.label;
      if (!matchedTools.some((m) => m.pkg === resolvedPkg)) {
        matchedTools.push({ pkg: resolvedPkg, label: resolvedLabel, bin: resolvedBin });
      }
    }
  }

  if (matchedTools.length > 0 && (isInstall || isRemove || isUpdate || lower.includes('environment') || lower.includes('setup'))) {
    const pkgs = matchedTools.map((m) => m.pkg);
    const labels = matchedTools.map((m) => m.label);
    const bins = matchedTools.map((m) => m.bin);
    if (isRemove) {
      return {
        id,
        rawPrompt: trimmed,
        understoodIntent: `Remove ${labels.join(' & ')} from Termux workspace`,
        action: 'remove',
        packageManager: 'pkg',
        packages: pkgs,
        commands: pkgs.map((p) => `pkg uninstall ${p}`),
        explanation: isHindiTone
          ? `क्या मैं ${labels.join(' और ')} को workspace से remove कर दूँ?`
          : `Removes ${pkgs.join(', ')} cleanly. Speak or tap Confirm to proceed.`,
        requiresConfirmation: true,
        riskLevel: 'medium',
      };
    }

    const joinedHindiLabels = labels.join(' और ');
    const verifyCmds = bins.map((b) => `${b} --version`);
    const commands =
      pkgs.length === 1
        ? [`pkg install ${pkgs[0]}`, ...verifyCmds]
        : [`which ${bins.join(' ')}`, `pkg install -y ${pkgs.join(' ')}`, ...verifyCmds];
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `Check & install ${labels.join(' + ')} in Termux`,
      action: 'install',
      packageManager: 'pkg',
      packages: pkgs,
      commands,
      explanation: isHindiTone
        ? `ठीक है, मैं पहले चेक कर रहा हूँ कि ${joinedHindiLabels} पहले से इंस्टॉल हैं या नहीं। अगर नहीं हैं तो इन्हें install कर दूँ?`
        : `Checking whether ${labels.join(' and ')} are already installed first, then installing any missing runtime via Termux and verifying versions. Proceed?`,
      requiresConfirmation: true,
      riskLevel: 'medium',
    };
  }

  // Extract explicit package name for install / uninstall
  const pkgMatch = trimmed.match(/(?:install|add|setup|uninstall|remove|update)\s+([a-zA-Z0-9@._/-]{2,80})/i);
  const pkgCandidate = pkgMatch ? pkgMatch[1] : '';
  if (pkgCandidate && (isInstall || isRemove || isUpdate)) {
    const isPython = /\b(pip|python|flask|fastapi|django|numpy|pandas|requests|pytest)\b/i.test(lower);
    const mgr: TerminalPackageManager = isPython ? 'pip' : 'npm';
    const actionWord = isRemove ? 'uninstall' : 'install';
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `${isRemove ? 'Remove' : 'Install'} ${pkgCandidate} via ${mgr}`,
      action: isRemove ? 'remove' : isUpdate ? 'update' : 'install',
      packageManager: mgr,
      packages: [pkgCandidate],
      commands: [`${mgr} ${actionWord} ${pkgCandidate}`],
      explanation: isPython
        ? `Updates requirements.txt and checks PyPI metadata for ${pkgCandidate}.`
        : `Updates package.json and wires ${pkgCandidate} via esm.sh importmap for Live Preview.`,
      requiresConfirmation: true,
      riskLevel: isRemove ? 'medium' : 'low',
    };
  }

  if (/\b(fix|error|bug|check|lint|debug)\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: 'Scan all workspace source files for syntax and diagnostic errors',
      action: 'check',
      packageManager: 'shell',
      packages: [],
      commands: ['lint'],
      explanation: 'Runs workspace diagnostics on every source file and reports exact file/line issues.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  if (/\b(build|bundle|dist)\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: 'Validate project files and build dist/ bundle',
      action: 'run',
      packageManager: 'shell',
      packages: [],
      commands: ['build'],
      explanation: 'Validates all files and creates dist/build-manifest.json and dist/index.html.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  if (/\btest\b/i.test(lower)) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: 'Run workspace unit tests and syntax checks',
      action: 'run',
      packageManager: 'shell',
      packages: [],
      commands: ['test'],
      explanation: 'Executes *.test.js in isolated Web Worker or verifies syntax across files.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  // Detect natural-language coding / website / dashboard creation instructions
  if (
    /\b(?:create|build|make|design|write|generate|bana\s*do|banao|baniye|likh\s*do)\b.*\b(?:website|web\s*app|portfolio|dashboard|login|page|html|app|game|script|program|form|calculator|api)\b/i.test(
      lower,
    ) ||
    /\b(?:website|portfolio|dashboard|login\s*page)\s*(?:bana\s*do|banao|create|build)\b/i.test(lower)
  ) {
    return {
      id,
      rawPrompt: trimmed,
      understoodIntent: `Build complete project code in Coding Studio & update Live Preview: "${trimmed}"`,
      action: 'build_code',
      packageManager: 'shell',
      packages: [],
      commands: [],
      explanation:
        'Autonomous AI Developer will write full files in the Code Editor, validate syntax, auto-fix errors, and open Live Preview.',
      requiresConfirmation: false,
      riskLevel: 'low',
    };
  }

  return {
    id,
    rawPrompt: trimmed,
    understoodIntent: 'Inspect workspace structure and available terminal tools',
    action: 'clarify',
    packageManager: 'shell',
    packages: [],
    commands: ['ls'],
    explanation: `Could not map "${trimmed}" unambiguously without an active AI planner response. Run "ls" or specify the package/runtime name clearly (e.g., "install chart.js" or "install python").`,
    requiresConfirmation: true,
    riskLevel: 'low',
  };
}

export async function discoverPackagesFromRegistry(
  manager: TerminalPackageManager,
  query: string,
  packageName = '',
): Promise<TerminalDiscoveryResult | null> {
  const safeMgr = manager === 'pip' || manager === 'pkg' || manager === 'github' ? manager : 'npm';
  const bridge = getMobileBridge();

  if (bridge?.terminalDiscoverPackage && (safeMgr === 'npm' || safeMgr === 'pip')) {
    const nativeRes = await new Promise<TerminalDiscoveryResult | null>((resolve) => {
      const reqId = `disc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = setTimeout(() => {
        window.removeEventListener('myraa:native', handler as EventListener);
        resolve(null);
      }, 9500);
      const handler = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        if (detail?.type === 'terminal-discover-result' && detail?.id === reqId) {
          clearTimeout(timer);
          window.removeEventListener('myraa:native', handler as EventListener);
          resolve(detail.ok && detail.data ? (detail.data as TerminalDiscoveryResult) : null);
        }
      };
      window.addEventListener('myraa:native', handler as EventListener);
      try {
        bridge.terminalDiscoverPackage?.(reqId, safeMgr, query, packageName);
      } catch {
        clearTimeout(timer);
        window.removeEventListener('myraa:native', handler as EventListener);
        resolve(null);
      }
    });
    if (nativeRes) return nativeRes;
  }

  if (typeof fetch !== 'function') return null;
  try {
    const resp = await fetch('/api/terminal/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manager: safeMgr, query, packageName }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.ok ? (data as TerminalDiscoveryResult) : null;
  } catch {
    return null;
  }
}

export async function requestTerminalAiPlan(
  prompt: string,
  projectSummary: string,
  installedPackages: string[],
  model = 'auto',
): Promise<TerminalAiPlan> {
  const bridge = getMobileBridge();
  const payload = {
    prompt,
    projectSummary,
    installedPackages,
    model,
  };

  let plan: TerminalAiPlan | null = null;

  if (bridge?.terminalAiPlan) {
    plan = await new Promise<TerminalAiPlan | null>((resolve) => {
      const reqId = `tplan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = setTimeout(() => {
        window.removeEventListener('myraa:native', handler as EventListener);
        resolve(null);
      }, 16000);
      const handler = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        if (detail?.type === 'terminal-ai-plan' && detail?.id === reqId) {
          clearTimeout(timer);
          window.removeEventListener('myraa:native', handler as EventListener);
          if (detail.ok && detail.plan) {
            resolve({
              id: makeNodeId(),
              rawPrompt: prompt,
              understoodIntent: String(detail.plan.understoodIntent || prompt),
              action: detail.plan.action || 'command',
              packageManager: detail.plan.packageManager || 'shell',
              packages: Array.isArray(detail.plan.packages) ? detail.plan.packages.map(String) : [],
              commands: Array.isArray(detail.plan.commands) ? detail.plan.commands.map(String) : [],
              explanation: String(detail.plan.explanation || ''),
              requiresConfirmation: Boolean(detail.plan.requiresConfirmation ?? true),
              riskLevel: detail.plan.riskLevel || 'low',
            });
          } else {
            resolve(null);
          }
        }
      };
      window.addEventListener('myraa:native', handler as EventListener);
      try {
        bridge.terminalAiPlan?.(reqId, JSON.stringify(payload));
      } catch {
        clearTimeout(timer);
        window.removeEventListener('myraa:native', handler as EventListener);
        resolve(null);
      }
    });
  }

  if (!plan && typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/terminal/ai-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data?.ok && data.plan) {
          plan = {
            id: makeNodeId(),
            rawPrompt: prompt,
            understoodIntent: String(data.plan.understoodIntent || prompt),
            action: data.plan.action || 'command',
            packageManager: data.plan.packageManager || 'shell',
            packages: Array.isArray(data.plan.packages) ? data.plan.packages.map(String) : [],
            commands: Array.isArray(data.plan.commands) ? data.plan.commands.map(String) : [],
            explanation: String(data.plan.explanation || ''),
            requiresConfirmation: Boolean(data.plan.requiresConfirmation ?? true),
            riskLevel: data.plan.riskLevel || 'low',
          };
        }
      }
    } catch {
      /* fallback cleanly to local planner */
    }
  }

  if (!plan) {
    plan = buildLocalTerminalAiPlan(prompt);
  }

  // Enrich install/search plans with verified registry lookup when applicable
  if ((plan.action === 'install' || plan.action === 'search') && (plan.packageManager === 'npm' || plan.packageManager === 'pip' || plan.packageManager === 'pkg' || plan.packageManager === 'github')) {
    const firstPkg = plan.packages[0] || '';
    const discovery = await discoverPackagesFromRegistry(
      plan.packageManager,
      firstPkg || prompt,
      plan.action === 'install' ? firstPkg.replace(/@[^/]+$/, '') : '',
    );
    if (discovery) {
      plan.discovery = discovery;
    }
  }

  return plan;
}

export async function requestTerminalErrorExplanation(
  command: string,
  stderr: string,
  projectSummary: string,
): Promise<{ explanation: string; fixCommand: string; steps: string[] }> {
  if (typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/terminal/explain-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command, stderr, projectSummary }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data?.ok) {
          return {
            explanation: String(data.explanation || 'Diagnostic completed.'),
            fixCommand: String(data.fixCommand || ''),
            steps: Array.isArray(data.steps) ? data.steps.map(String) : [],
          };
        }
      }
    } catch {
      /* fallback cleanly below */
    }
  }

  // Concise deterministic fallback when offline
  if (/No such file|Cannot find/i.test(stderr)) {
    return {
      explanation: 'The referenced file path does not exist inside this workspace directory.',
      fixCommand: 'ls',
      steps: ['List current workspace files with "ls"', 'Verify spelling and folder prefix'],
    };
  }
  if (/syntax error|Unexpected|Unclosed|Mismatched/i.test(stderr)) {
    return {
      explanation: 'A syntax or bracket balance error was detected in your source code.',
      fixCommand: 'lint',
      steps: ['Run "lint" to inspect exact line numbers', 'Use AI Auto-Fix in the Code Editor to repair it automatically'],
    };
  }
  return {
    explanation: `Command "${command || 'shell'}" reported: ${stderr.slice(0, 180)}`,
    fixCommand: 'help',
    steps: ['Check command syntax with "help"', 'Switch to AI + Shell mode and describe your goal in plain language'],
  };
}

export function isAndroidApkWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = getMobileBridge();
  if (!bridge) return false;
  if (window.location?.origin === 'https://appassets.androidplatform.net') return true;
  return Boolean(bridge.execNativeShell || bridge.runTermuxShellCommand || bridge.launchTermuxCommand);
}

export async function fetchTermuxEnvironmentStatus(): Promise<HostToolchainStatus | null> {
  if (isAndroidApkWebView()) {
    const bridge = getMobileBridge();
    const installed = Boolean(bridge?.isTermuxInstalled?.());
    return {
      ok: true,
      platform: 'android',
      arch: 'arm64',
      hostMode: 'android-apk',
      tools: {},
      termuxApp: {
        installed,
        externalAppsHint: installed
          ? 'Termux detected on device. Ensure ~/.termux/termux.properties has allow-external-apps=true.'
          : 'Install com.termux (F-Droid) and set allow-external-apps=true in ~/.termux/termux.properties.',
      },
    };
  }
  if (typeof fetch !== 'function') {
    return null;
  }
  try {
    const resp = await fetch('/api/termux/env', { method: 'GET' });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.ok ? (data as HostToolchainStatus) : null;
  } catch {
    return null;
  }
}

function applySandboxDiffToProject(
  project: StudioProject,
  updatedFiles: Array<{ path: string; content: string }>,
  deletedPaths: string[],
): StudioProject | undefined {
  if (updatedFiles.length === 0 && deletedPaths.length === 0) return undefined;
  let nextNodes = [...project.nodes];
  let nextOpen = [...project.openPaths];
  for (const f of updatedFiles) {
    if (typeof f?.path === 'string' && typeof f?.content === 'string') {
      try {
        const norm = normalizeVirtualPath(f.path);
        nextNodes = upsertVirtualNode(nextNodes, norm, 'file', f.content);
      } catch {
        /* ignore invalid path */
      }
    }
  }
  for (const del of deletedPaths) {
    if (typeof del === 'string') {
      try {
        const norm = normalizeVirtualPath(del);
        nextNodes = deleteVirtualNode(nextNodes, norm);
        nextOpen = nextOpen.filter((p) => p !== norm && !p.startsWith(`${norm}/`));
      } catch {
        /* ignore */
      }
    }
  }
  return {
    ...project,
    nodes: nextNodes,
    openPaths: nextOpen,
    updatedAt: Date.now(),
  };
}

function isHostExecutableCommand(trimmed: string): { eligible: boolean; cmdWord: string } {
  const cmdWord = (trimmed.split(/\s+/)[0] || '').toLowerCase();
  const LOCAL_WORKSPACE_COMMANDS = new Set([
    'help', 'clear', 'cls', 'history', 'check', 'lint', 'debug', 'build', 'clean', 'test',
    'nano', 'vi', 'edit', 'pkg', 'apt', 'apt-get', 'env', 'export',
  ]);
  if (LOCAL_WORKSPACE_COMMANDS.has(cmdWord)) {
    return { eligible: false, cmdWord };
  }
  const HOST_EXECUTABLE = new Set([
    'python', 'python3', 'pip', 'pip3', 'node', 'npm', 'git', 'gcc', 'g++', 'php',
    'java', 'javac', 'sqlite3', 'curl', 'wget', 'unzip', 'zip', 'tar', 'bash', 'sh',
    'ssh', 'ls', 'pwd', 'cd', 'mkdir', 'touch', 'cp', 'mv', 'rm', 'cat', 'head',
    'tail', 'wc', 'sort', 'echo', 'chmod', 'find', 'grep', 'jobs', 'kill',
    'uname', 'whoami', 'which',
  ]);
  return { eligible: HOST_EXECUTABLE.has(cmdWord), cmdWord };
}

export async function executeHostShellCommandStream(
  command: string,
  project: StudioProject,
  cwd: string,
  callbacks?: {
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
    signal?: AbortSignal;
  },
): Promise<TerminalCommandResult | null> {
  if (isAndroidApkWebView() || typeof fetch !== 'function') {
    return null;
  }
  const trimmed = command.trim();
  const { eligible, cmdWord } = isHostExecutableCommand(trimmed);
  if (!eligible) return null;

  try {
    const files = project.nodes
      .filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'))
      .slice(0, 150)
      .map((n) => ({ path: n.path, content: n.content || '' }));

    const resp = await fetch('/api/termux/exec-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: callbacks?.signal,
      body: JSON.stringify({
        command: trimmed,
        projectId: project.id,
        cwd,
        files,
      }),
    });

    if (!resp.ok) {
      return await executeHostShellCommand(command, project, cwd);
    }

    if (!resp.body || typeof resp.body.getReader !== 'function') {
      return await executeHostShellCommand(command, project, cwd);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let stdoutTotal = '';
    let stderrTotal = '';
    let donePayload: any = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (line) {
          try {
            const ev = JSON.parse(line);
            if (ev.type === 'stdout' && typeof ev.chunk === 'string') {
              stdoutTotal += ev.chunk;
              callbacks?.onStdout?.(ev.chunk);
            } else if (ev.type === 'stderr' && typeof ev.chunk === 'string') {
              stderrTotal += ev.chunk;
              callbacks?.onStderr?.(ev.chunk);
            } else if (ev.type === 'done') {
              donePayload = ev;
            }
          } catch {
            /* skip partial line */
          }
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }
    if (buffer.trim()) {
      try {
        const ev = JSON.parse(buffer.trim());
        if (ev.type === 'stdout' && typeof ev.chunk === 'string') stdoutTotal += ev.chunk;
        else if (ev.type === 'stderr' && typeof ev.chunk === 'string') stderrTotal += ev.chunk;
        else if (ev.type === 'done') donePayload = ev;
      } catch {
        /* ignore */
      }
    }

    if (!donePayload) {
      return await executeHostShellCommand(command, project, cwd);
    }

    const exitCode = Number(donePayload.exitCode ?? (donePayload.ok ? 0 : 1));
    const durationMs = typeof donePayload.durationMs === 'number' ? donePayload.durationMs : undefined;
    const status: TerminalEntry['status'] = exitCode === 0 ? 'success' : 'error';
    const outEntries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>> = [];

    if (stdoutTotal.trim()) {
      outEntries.push({
        kind: donePayload.ok ? 'stdout' : 'info',
        text: stdoutTotal.trimEnd(),
        command: trimmed,
        exitCode,
        status,
        durationMs,
      });
    }
    if (stderrTotal.trim()) {
      outEntries.push({
        kind: 'stderr',
        text: stderrTotal.trimEnd(),
        failedCommand: donePayload.ok ? undefined : trimmed,
        command: trimmed,
        exitCode,
        status: 'error',
        durationMs,
      });
    }
    if (!outEntries.length && cmdWord !== 'cd') {
      outEntries.push({
        kind: donePayload.ok ? 'success' : 'stderr',
        text: donePayload.ok
          ? `Command exited with code 0.`
          : `Command exited with code ${exitCode}.`,
        failedCommand: donePayload.ok ? undefined : trimmed,
        command: trimmed,
        exitCode,
        status,
        durationMs,
      });
    }

    const nextProject = applySandboxDiffToProject(
      project,
      Array.isArray(donePayload.updatedFiles) ? donePayload.updatedFiles : [],
      Array.isArray(donePayload.deletedPaths) ? donePayload.deletedPaths : [],
    );

    return {
      entries: outEntries,
      nextCwd: typeof donePayload.cwd === 'string' ? donePayload.cwd : cwd,
      nextProject,
      exitCode,
      durationMs,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return {
        entries: [{ kind: 'info', text: `Command cancelled: ${trimmed}`, status: 'cancelled', command: trimmed, exitCode: 130 }],
        nextCwd: cwd,
        exitCode: 130,
      };
    }
    return null;
  }
}

export async function executeHostShellCommand(
  command: string,
  project: StudioProject,
  cwd: string,
): Promise<TerminalCommandResult | null> {
  if (isAndroidApkWebView() || typeof fetch !== 'function') {
    return null;
  }
  const trimmed = command.trim();
  const { eligible, cmdWord } = isHostExecutableCommand(trimmed);
  if (!eligible) {
    return null;
  }

  try {
    const files = project.nodes
      .filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'))
      .slice(0, 150)
      .map((n) => ({ path: n.path, content: n.content || '' }));
    const resp = await fetch('/api/termux/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: trimmed,
        projectId: project.id,
        cwd,
        files,
      }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const exitCode = Number(data.exitCode ?? (data.ok ? 0 : 1));
    const durationMs = typeof data.durationMs === 'number' ? data.durationMs : undefined;
    const status: TerminalEntry['status'] = exitCode === 0 ? 'success' : 'error';
    const outEntries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>> = [];
    if (typeof data.stdout === 'string' && data.stdout.trim()) {
      outEntries.push({
        kind: data.ok ? 'stdout' : 'info',
        text: data.stdout.trimEnd(),
        command: trimmed,
        exitCode,
        status,
        durationMs,
      });
    }
    if (typeof data.stderr === 'string' && data.stderr.trim()) {
      outEntries.push({
        kind: 'stderr',
        text: data.stderr.trimEnd(),
        failedCommand: data.ok ? undefined : trimmed,
        command: trimmed,
        exitCode,
        status: 'error',
        durationMs,
      });
    }
    if (!outEntries.length && cmdWord !== 'cd') {
      outEntries.push({
        kind: data.ok ? 'success' : 'stderr',
        text: data.ok
          ? `Command exited with code 0.`
          : `Command exited with code ${exitCode}.`,
        failedCommand: data.ok ? undefined : trimmed,
        command: trimmed,
        exitCode,
        status,
        durationMs,
      });
    }

    const nextProject = applySandboxDiffToProject(
      project,
      Array.isArray(data.updatedFiles) ? data.updatedFiles : [],
      Array.isArray(data.deletedPaths) ? data.deletedPaths : [],
    );

    return {
      entries: outEntries,
      nextCwd: typeof data.cwd === 'string' ? data.cwd : cwd,
      nextProject,
      exitCode,
      durationMs,
    };
  } catch {
    return null;
  }
}

export interface TermuxDownloadOutcome {
  ok: boolean;
  savedPath?: string;
  bytesDownloaded?: number;
  contentType?: string;
  httpStatus?: number;
  error?: string;
  nextProject?: StudioProject;
}

export async function downloadTermuxFile(
  url: string,
  project: StudioProject,
  cwd: string,
  destPath?: string,
): Promise<TermuxDownloadOutcome> {
  if (typeof fetch !== 'function') {
    return { ok: false, error: 'Network fetch API unavailable.' };
  }
  try {
    const resp = await fetch('/api/termux/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: url.trim(),
        projectId: project.id,
        cwd,
        destPath: destPath?.trim() || undefined,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      return {
        ok: false,
        httpStatus: data?.httpStatus ?? resp.status,
        error: String(data?.error || `Download failed with HTTP ${resp.status}.`),
      };
    }
    let nextProject: StudioProject | undefined;
    const updatedFiles = Array.isArray(data.updatedFiles) ? data.updatedFiles : [];
    if (updatedFiles.length > 0) {
      let nextNodes = [...project.nodes];
      let nextOpen = [...project.openPaths];
      for (const f of updatedFiles) {
        if (typeof f?.path === 'string' && typeof f?.content === 'string') {
          const norm = normalizeVirtualPath(f.path);
          nextNodes = upsertVirtualNode(nextNodes, norm, 'file', f.content);
          if (!nextOpen.includes(norm)) nextOpen.push(norm);
        }
      }
      nextProject = {
        ...project,
        nodes: nextNodes,
        openPaths: nextOpen,
        activePath: updatedFiles[0]?.path || project.activePath,
        updatedAt: Date.now(),
      };
    }
    return {
      ok: true,
      savedPath: String(data.savedPath || ''),
      bytesDownloaded: Number(data.bytesDownloaded || 0),
      contentType: String(data.contentType || ''),
      httpStatus: Number(data.httpStatus || 200),
      nextProject,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Download request failed.' };
  }
}

export function classifyVoiceConfirmation(transcript: string): 'confirm' | 'cancel' | 'none' {
  const cleaned = transcript.trim().toLowerCase().replace(/[.!?।,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'none';
  const wordCount = cleaned.split(' ').length;
  if (wordCount > 7) return 'none';

  if (
    /^(?:nahi|nhi|no|cancel|mat\s*karo|mat|stop|abort|na|ruk\s*jao|रहने\s*दो|नहीं|मत\s*करो|रद्द\s*करो)(?:\s+(?:cancel|karo|mat\s*karo|mat|install|proceed|please))?$/i.test(
      cleaned,
    )
  ) {
    return 'cancel';
  }
  if (
    /^(?:haan|ha|han|yes|yeah|yep|ok|okay|confirm|proceed|go\s*ahead|kar\s*do|kardo|install\s*karo|install\s*kar\s*do|chalao|theek\s*hai|thik\s*hai|ji|hobe|koro|हाँ|हां|ठीक\s*है|कर\s*दो)(?:\s+(?:install|run|execute|proceed|confirm|go\s*ahead|karo|kar\s*do|kardo|please|it|bhai|bro|do)){0,3}$/i.test(
      cleaned,
    )
  ) {
    return 'confirm';
  }
  return 'none';
}

export function executeNativeBridgeShell(
  command: string,
  cwd: string,
): Promise<{ stdout: string; stderr: string; exitCode: number } | null> {
  const bridge = getMobileBridge();
  if (!bridge?.execNativeShell) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reqId = `nat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const timer = setTimeout(() => {
      window.removeEventListener('darkmask:termux-result', handler as EventListener);
      resolve(null);
    }, 14000);
    const handler = (customEv: Event) => {
      const ev = (customEv as CustomEvent).detail;
      if (ev?.type === 'termux-exec-result' && ev?.id === reqId) {
        clearTimeout(timer);
        window.removeEventListener('darkmask:termux-result', handler as EventListener);
        resolve({
          stdout: String(ev.stdout || ''),
          stderr: String(ev.stderr || ''),
          exitCode: Number(ev.exitCode ?? (ev.ok ? 0 : 1)),
        });
      }
    };
    window.addEventListener('darkmask:termux-result', handler as EventListener);
    try {
      bridge.execNativeShell?.(reqId, command, cwd);
    } catch {
      clearTimeout(timer);
      window.removeEventListener('darkmask:termux-result', handler as EventListener);
      resolve(null);
    }
  });
}

