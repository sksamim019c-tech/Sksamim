import { analyzeCodeDiagnostics } from './diagnostics';
import {
  deleteVirtualNode,
  installPackageIntoNodes,
  makeNodeId,
  normalizeVirtualPath,
  renameVirtualNode,
  uninstallPackageFromNodes,
  upsertVirtualNode,
} from './storage';
import type { StudioNode, StudioProject, TerminalEntry } from './types';
import { buildPreviewHtmlFromProject } from './zipService';

export interface TerminalCommandResult {
  entries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>>;
  nextCwd: string;
  nextProject?: StudioProject;
  clearTerminal?: boolean;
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

  if (cmd === 'help') {
    return {
      nextCwd: cwd,
      entries: [
        {
          kind: 'info',
          text: [
            'DARK MASK AI Developer Terminal (Isolated Project Workspace)',
            '  ls [dir]              List files and folders',
            '  cd <dir>              Change working directory',
            '  pwd                   Print current directory',
            '  cat <file>            Print file contents',
            '  touch <file>          Create empty file',
            '  mkdir <dir>           Create folder',
            '  mv <src> <dst>        Rename or move file/folder',
            '  rm <path>             Delete file or folder',
            '  grep <term> [file]    Search text across project files',
            '  find [pattern]        List matching project paths',
            '  check [file]          Run syntax & structural checks on files',
            '  lint / debug          Scan entire workspace for errors & warnings',
            '  npm install <pkg>     Add ESM dependency to package.json',
            '  npm uninstall <pkg>   Remove dependency from package.json',
            '  npm ls / npm run <k>  Inspect dependencies or run build/check/test',
            '  pip install <pkg>     Add Python dependency to requirements.txt',
            '  run / node <file.js>  Execute JS inside isolated sandbox worker',
            '  build                 Validate & generate bundled dist/ artifacts',
            '  clean                 Remove dist/ build artifacts',
            '  test                  Execute *.test.js / assertion checks',
            '  history               Show recent terminal commands',
            '  clear                 Clear terminal output',
          ].join('\n'),
        },
      ],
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
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
      }
    }
    if (targetDir && !project.nodes.some((n) => n.path === targetDir && n.kind === 'folder')) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `ls: cannot access '${rest[0]}': No such directory` }] };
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
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `cd: ${dest}: No such directory` }] };
      }
      return { nextCwd: next, entries: [] };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
    }
  }

  if (cmd === 'cat') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: cat <file>' }] };
    }
    try {
      const target = resolveTerminalPath(cwd, rest[0]);
      const file = project.nodes.find((n) => n.path === target && n.kind === 'file');
      if (!file) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `cat: ${rest[0]}: No such file` }] };
      }
      return { nextCwd: cwd, entries: [{ kind: 'stdout', text: file.content || '(empty file)' }] };
    } catch (err: any) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
    }
  }

  if (cmd === 'touch' || cmd === 'mkdir') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `Usage: ${cmd} <path>` }] };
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
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
    }
  }

  if (cmd === 'mv') {
    if (!rest[0] || !rest[1]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: mv <source> <destination>' }] };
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
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
    }
  }

  if (cmd === 'rm') {
    if (!rest[0]) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: rm <path>' }] };
    }
    try {
      const target = resolveTerminalPath(cwd, rest[0]);
      if (!project.nodes.some((n) => n.path === target)) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: `rm: ${rest[0]}: No such file or directory` }] };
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
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err.message }] };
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
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: grep <search-text> [file]' }] };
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

  if (cmd === 'check') {
    const targetPath = rest[0] ? resolveTerminalPath(cwd, rest[0]) : project.activePath;
    const targets = targetPath
      ? project.nodes.filter((n) => n.path === targetPath && n.kind === 'file')
      : project.nodes.filter((n) => n.kind === 'file');
    if (!targets.length) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'No matching file to check.' }] };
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
      entries: [{ kind: errorsCount > 0 ? 'stderr' : 'success', text: lines.join('\n') }],
    };
  }

  if (cmd === 'run' || cmd === 'node') {
    const targetPath = rest[0]
      ? resolveTerminalPath(cwd, rest[0])
      : project.activePath || project.nodes.find((n) => n.kind === 'file' && n.path.endsWith('.js'))?.path || '';
    const file = project.nodes.find((n) => n.path === targetPath && n.kind === 'file');
    if (!file) {
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stderr', text: `Cannot find runnable file "${targetPath || '(none)'}".` }],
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
      }));
      entries.push({
        kind: outcome.ok ? 'success' : 'stderr',
        text: outcome.ok
          ? `Process exited with code 0 (${outcome.durationMs}ms)`
          : `Process exited with errors (${outcome.durationMs}ms)`,
      });
      return { nextCwd: cwd, entries };
    }

    if (lang === 'html') {
      const diags = analyzeCodeDiagnostics(file.content || '', 'html');
      const errors = diags.filter((d) => d.severity === 'error');
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: errors.length ? 'stderr' : 'success',
            text: errors.length
              ? errors.map((e) => `${file.path}:${e.line} ${e.message}`).join('\n')
              : `${file.path} validated cleanly. Open Live Preview tab to interact with the rendered app.`,
          },
        ],
      };
    }

    const diags = analyzeCodeDiagnostics(file.content || '', lang);
    const header =
      lang === 'python'
        ? 'Python interpreter binary is not bundled in Android WebView; ran structural & syntax validation:'
        : `${lang.toUpperCase()} native compiler toolchain (javac/gcc/g++) is not bundled inside Android WebView; ran structural & syntax validation:`;
    const report = diags.length
      ? diags.map((d) => `${d.severity.toUpperCase()} ${file.path}:${d.line} — ${d.message}`).join('\n')
      : `${file.path}: Syntax & delimiter checks passed with 0 issues. Export ZIP to compile/run on host toolchain.`;
    return {
      nextCwd: cwd,
      entries: [
        { kind: 'info', text: header },
        { kind: diags.some((d) => d.severity === 'error') ? 'stderr' : 'success', text: report },
      ],
    };
  }

  if (cmd === 'build') {
    const files = project.nodes.filter((n) => n.kind === 'file' && !n.path.startsWith('dist/'));
    if (!files.length) {
      return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Build failed: project has no source files.' }] };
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
        },
      ],
    };
  }

  if (cmd === 'npm') {
    const sub = (rest[0] || '').toLowerCase();
    if (sub === 'install' || sub === 'i' || sub === 'add') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: npm install <package> [package2 ...]' }] };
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
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err?.message || 'npm install failed.' }] };
      }
    }
    if (sub === 'uninstall' || sub === 'rm' || sub === 'remove') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: npm uninstall <package>' }] };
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
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'package.json contains invalid JSON.' }] };
      }
    }
    if (sub === 'run') {
      const script = (rest[1] || '').toLowerCase();
      if (script === 'build' || script === 'check' || script === 'test' || script === 'lint') {
        return runTerminalCommand(script, project, cwd, commandHistory, onSpawnWorkerAbort);
      }
      return {
        nextCwd: cwd,
        entries: [{ kind: 'stderr', text: 'Supported npm scripts: build, check, lint, test.' }],
      };
    }
    if (sub === 'test') {
      return runTerminalCommand('test', project, cwd, commandHistory, onSpawnWorkerAbort);
    }
    return {
      nextCwd: cwd,
      entries: [{ kind: 'stderr', text: 'Supported npm commands: install <pkg>, uninstall <pkg>, ls, run <script>, test' }],
    };
  }

  if (cmd === 'pip' || cmd === 'pip3') {
    const sub = (rest[0] || '').toLowerCase();
    if (sub === 'install') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: pip install <package>' }] };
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
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: err?.message || 'pip install failed.' }] };
      }
    }
    if (sub === 'uninstall') {
      const targets = rest.slice(1).filter((a) => !a.startsWith('-'));
      if (!targets.length) {
        return { nextCwd: cwd, entries: [{ kind: 'stderr', text: 'Usage: pip uninstall <package>' }] };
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
        entries: [{ kind: removed.length ? 'info' : 'stderr', text: removed.length ? `Removed ${removed.join(', ')}.` : 'Package not found in requirements.txt.' }],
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
      entries: [{ kind: 'stderr', text: 'Supported pip commands: install <pkg>, uninstall <pkg>, list' }],
    };
  }

  if (cmd === 'test') {
    const testFiles = project.nodes.filter(
      (n) =>
        n.kind === 'file' &&
        n.language === 'javascript' &&
        (/\.(test|spec)\.js$/i.test(n.path) || (n.content || '').includes('console.assert')),
    );
    if (!testFiles.length) {
      // Fallback: run syntax checks across all files truthfully
      const files = project.nodes.filter((n) => n.kind === 'file');
      let errs = 0;
      const lines: string[] = [];
      for (const f of files) {
        const diags = analyzeCodeDiagnostics(f.content || '', f.language || 'text').filter(
          (d) => d.severity === 'error',
        );
        if (diags.length) {
          errs += diags.length;
          lines.push(`FAIL  ${f.path}: ${diags[0].message}`);
        } else {
          lines.push(`PASS  ${f.path} (syntax check)`);
        }
      }
      return {
        nextCwd: cwd,
        entries: [
          {
            kind: errs > 0 ? 'stderr' : 'success',
            text: lines.join('\n') || 'No test files found. Create a *.test.js file to run JS unit tests.',
          },
        ],
      };
    }

    const outEntries: Array<Omit<TerminalEntry, 'id' | 'at' | 'cwd'>> = [];
    let failed = 0;
    for (const tf of testFiles) {
      const wrapped = `
        const assert = {
          strictEqual(a, b, msg) { if (a !== b) throw new Error(msg || ('Expected ' + JSON.stringify(b) + ' but got ' + JSON.stringify(a))); },
          ok(v, msg) { if (!v) throw new Error(msg || 'Assertion failed'); }
        };
        ${tf.content || ''}
      `;
      const runner = executeJavaScriptIsolated(wrapped);
      onSpawnWorkerAbort?.(runner.abort);
      const outcome = await runner.promise;
      onSpawnWorkerAbort?.(null);
      for (const log of outcome.logs) {
        outEntries.push({ kind: log.kind, text: log.text });
      }
      if (!outcome.ok) failed += 1;
      outEntries.push({
        kind: outcome.ok ? 'success' : 'stderr',
        text: `${outcome.ok ? 'PASS' : 'FAIL'}  ${tf.path} (${outcome.durationMs}ms)`,
      });
    }
    if (failed > 0) {
      outEntries.push({ kind: 'stderr', text: `${failed} test file(s) failed.` });
    }
    return { nextCwd: cwd, entries: outEntries };
  }

  return {
    nextCwd: cwd,
    entries: [
      {
        kind: 'stderr',
        text: `Unknown command "${cmd}". Type "help" to see supported terminal commands.`,
      },
    ],
  };
}

export function createTerminalEntry(
  kind: TerminalEntry['kind'],
  text: string,
  cwd?: string,
): TerminalEntry {
  return {
    id: makeNodeId(),
    kind,
    text,
    at: Date.now(),
    cwd,
  };
}
