import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyPatchesToProject,
  applyWorkspaceOperations,
  executeOfficeWorkspaceAction,
} from '../src/mobile/coding/aiProtocol';
import {
  buildProjectBriefSummary,
  detectDroppedDataKeys,
  detectTruncatedRewrite,
  fixInvalidCitations,
  isProtectedPath,
  validatePatchSafety,
} from '../src/mobile/coding/codeChecks';
import { createStarterProject } from '../src/mobile/coding/storage';
import { runTerminalCommand } from '../src/mobile/coding/terminalEngine';
import {
  canUndoProject,
  clearProjectUndo,
  listUndoHistory,
  peekUndoLabel,
  pushUndoSnapshot,
  undoLastSnapshot,
} from '../src/mobile/coding/undoStack';

test('CC BY-NC 4.0 attribution and DARK MASK AI creator credits are intact', () => {
  const noticesPath = path.resolve(process.cwd(), 'THIRD_PARTY_NOTICES.md');
  const notices = fs.readFileSync(noticesPath, 'utf8');
  assert.match(notices, /FatihMakes/);
  assert.match(notices, /Mark-LVIII/);
  assert.match(notices, /CC BY-NC 4\.0/);

  const settingsPath = path.resolve(process.cwd(), 'src/mobile/MobileSettingsPanel.tsx');
  const settingsSrc = fs.readFileSync(settingsPath, 'utf8');
  assert.match(settingsSrc, /FatihMakes/);
  assert.match(settingsSrc, /Mark-LVIII/);
  assert.match(settingsSrc, /CC BY-NC 4\.0/);
  assert.match(settingsSrc, /SK SEFA OFFICIAL/i);
  assert.match(settingsSrc, /HACKINGCYBER/i);
});

test('codeChecks protects secret files and detects dropped config keys, truncation, and bad citations', () => {
  for (const secretPath of [
    '.env',
    '.env.local',
    'config/id_rsa',
    'certs/server.key',
    'api_keys.json',
    'secrets.yaml',
  ]) {
    assert.equal(isProtectedPath(secretPath).protected, true, `Expected protected: ${secretPath}`);
  }
  for (const normalPath of ['index.html', 'src/app.js', 'styles.css', 'package.json']) {
    assert.equal(isProtectedPath(normalPath).protected, false, `Expected allowed: ${normalPath}`);
  }

  // JSON dropped key detection
  const lostJson = detectDroppedDataKeys(
    'package.json',
    JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { build: 'vite build', lint: 'tsc' } }),
    JSON.stringify({ name: 'demo', scripts: { build: 'vite build' } }),
  );
  assert.ok(lostJson.includes('version'));
  assert.ok(lostJson.includes('scripts.lint'));

  // TOML dropped key detection
  const lostToml = detectDroppedDataKeys(
    'pyproject.toml',
    '[project]\nname = "app"\nversion = "0.1.0"\n',
    '[project]\nname = "app"\n',
  );
  assert.ok(lostToml.includes('project.version'));

  // YAML dropped key detection
  const lostYaml = detectDroppedDataKeys(
    'config.yaml',
    'server:\n  host: 0.0.0.0\n  port: 3000\n',
    'server:\n  host: 0.0.0.0\n',
  );
  assert.ok(lostYaml.includes('server.port'));

  // Truncated rewrite detection
  assert.ok(detectTruncatedRewrite('const a = 1;', '// ...rest of file unchanged\n').length > 0);
  const largeOriginal = 'const x = 1;\n'.repeat(250);
  assert.ok(detectTruncatedRewrite(largeOriginal, 'const x = 1;\n').length > 0);
  assert.equal(detectTruncatedRewrite('const a = 1;', 'const a = 2;\nexport { a };'), '');

  // validatePatchSafety partitions accepted vs blocked
  const proj = createStarterProject('portfolio-site', 'Safety Test');
  const pkgNode = proj.nodes.find((n) => n.path === 'package.json');
  assert.ok(pkgNode);
  const safety = validatePatchSafety(proj, [
    { path: '.env', language: 'text', content: 'GEMINI_API_KEY=bad' },
    { path: 'src/helper.js', language: 'javascript', content: 'export const greet = (name) => `Hi ${name}`;\n' },
    { path: 'app.js', language: 'javascript', content: '// ...rest unchanged' },
  ]);
  assert.equal(safety.accepted.length, 1);
  assert.equal(safety.accepted[0].path, 'src/helper.js');
  assert.equal(safety.blocked.length, 2);

  // Brief summary & citation guard
  const brief = buildProjectBriefSummary(proj);
  assert.match(brief, /Project Brief: Safety Test/);
  assert.equal(
    fixInvalidCitations('Verified claim [1] vs hallucinated [99] and mixed [1, 42].', new Set([1])),
    'Verified claim [1] vs hallucinated [?] and mixed [1, ?].',
  );
});

test('undoStack records snapshots, restores modified files, and removes newly created files', () => {
  clearProjectUndo();
  const base = createStarterProject('web-app', 'Undo Demo');
  const origHtml = base.nodes.find((n) => n.path === 'index.html')?.content || '';

  pushUndoSnapshot(base, 'Before AI patch');
  assert.equal(canUndoProject(base.id), true);
  assert.equal(peekUndoLabel(base.id), 'Before AI patch');
  assert.equal(listUndoHistory(base.id).length, 1);

  const mutated = applyPatchesToProject(base, [
    { path: 'index.html', language: 'html', content: '<!doctype html><html><body>Mutated</body></html>' },
    { path: 'extra.js', language: 'javascript', content: 'export const ok = true;\n' },
  ]);
  assert.ok(mutated.nodes.some((n) => n.path === 'extra.js'));

  const undone = undoLastSnapshot(mutated);
  assert.ok(undone);
  assert.equal(undone.label, 'Before AI patch');
  assert.equal(undone.restored.nodes.find((n) => n.path === 'index.html')?.content, origHtml);
  assert.equal(undone.restored.nodes.some((n) => n.path === 'extra.js'), false);
  assert.equal(canUndoProject(base.id), false);
});

test('terminalEngine exposes undo/rollback commands and aiProtocol enforces secret file protection', async () => {
  let proj = createStarterProject('web-app', 'Protocol Safety');

  const helpRes = await runTerminalCommand('help', proj, '', []);
  assert.ok(helpRes.entries.some((e) => e.text.includes('undo')));

  const undoRes = await runTerminalCommand('undo', proj, '', []);
  assert.equal(undoRes.triggerUndo, true);
  assert.equal(undoRes.exitCode, 0);

  const rollbackRes = await runTerminalCommand('rollback', proj, '', []);
  assert.equal(rollbackRes.triggerUndo, true);

  // applyPatchesToProject filters out secret targets
  proj = applyPatchesToProject(proj, [
    { path: '.env.production', language: 'text', content: 'SECRET=oops' },
  ]);
  assert.equal(proj.nodes.some((n) => n.path === '.env.production'), false);

  // applyWorkspaceOperations ignores secret renames/deletes
  const opsRes = applyWorkspaceOperations(proj, {
    patches: [{ path: 'server.key', language: 'text', content: 'PRIVATE' }],
    deletes: ['.env'],
    renames: [{ from: 'index.html', to: '.env' }],
    installs: [],
  });
  assert.equal(opsRes.nodes.some((n) => n.path === 'server.key'), false);
  assert.equal(opsRes.nodes.some((n) => n.path === 'index.html'), true);

  // executeOfficeWorkspaceAction rejects protected paths
  const hooks = {
    getProject: () => proj,
    setProject: (next: typeof proj) => {
      proj = next;
    },
    createAndSelectProject: (name: string) => createStarterProject('web-app', name),
  };
  const writeSecret = await executeOfficeWorkspaceAction(
    { operation: 'write_file', path: '.env', content: 'API_KEY=123' },
    hooks,
  );
  assert.equal(writeSecret.ok, false);
  assert.match(String(writeSecret.error || ''), /Protected secret/i);

  const deleteSecret = await executeOfficeWorkspaceAction(
    { operation: 'delete_file', path: 'credentials.json' },
    hooks,
  );
  assert.equal(deleteSecret.ok, false);
  assert.match(String(deleteSecret.error || ''), /Protected secret/i);
});

test('server autonomous-build and deep-research endpoints validate input and missing API key cleanly', async () => {
  const port = 3140;
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'server.ts'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        GEMINI_API_KEY: '',
        GOOGLE_API_KEY: '',
        VITE_DEV_DISABLE_OPEN: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  try {
    // Wait for /api/health to respond
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        /* waiting */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(ready, true, 'Isolated test server failed to start');

    const badBuild = await fetch(`${baseUrl}/api/coding-studio/autonomous-build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' }),
    });
    assert.equal(badBuild.status, 400);

    const noKeyBuild = await fetch(`${baseUrl}/api/coding-studio/autonomous-build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Create a simple landing page' }),
    });
    assert.equal(noKeyBuild.status, 401);

    const badResearch = await fetch(`${baseUrl}/api/coding-studio/deep-research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'research', query: '' }),
    });
    assert.equal(badResearch.status, 400);

    const noKeyReview = await fetch(`${baseUrl}/api/coding-studio/deep-research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'review', context: 'const x = 1;' }),
    });
    assert.equal(noKeyReview.status, 401);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        resolve(undefined);
      }, 2000);
      child.once('exit', () => {
        clearTimeout(t);
        resolve(undefined);
      });
    });
  }
});
