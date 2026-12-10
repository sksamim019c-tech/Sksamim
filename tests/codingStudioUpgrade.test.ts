import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildPendingDiffProposal,
  classifyCodingIntent,
  computeLineDiff,
  detectCodingModeToggle,
  extractCodingStudioIntent,
  sanitizeVoiceControlCommand,
} from '../src/mobile/coding/codingModeRouter';
import {
  executeOfficeWorkspaceAction,
  parseStreamingFilesProgress,
} from '../src/mobile/coding/aiProtocol';
import { parseMobileAction } from '../src/mobile/actions';
import { createStarterProject } from '../src/mobile/coding/storage';
import {
  readTermuxBridgeDiagnostics,
  runTerminalCommand,
} from '../src/mobile/coding/terminalEngine';
import {
  groupTerminalEntries,
  parseTestRunSummary,
} from '../src/mobile/coding/TerminalPane';
import type { ProjectTemplateId, TerminalEntry } from '../src/mobile/coding/types';

test('Coding mode router switches mode cleanly and classifies coding tasks vs casual chat', () => {
  const on = detectCodingModeToggle('coding mode on');
  assert.ok(on);
  assert.equal(on.enabled, true);
  assert.match(on.confirmationText, /Coding mode on/i);

  const off = detectCodingModeToggle('coding mode off');
  assert.ok(off);
  assert.equal(off.enabled, false);
  assert.match(off.confirmationText, /Coding mode off/i);

  const buildIntent = classifyCodingIntent('Build a responsive landing page with dark mode and hero section');
  assert.equal(buildIntent.isCodingTask, true);

  const fixIntent = classifyCodingIntent('Fix this bug in the JavaScript function');
  assert.equal(fixIntent.isCodingTask, true);

  const chatIntent = classifyCodingIntent('Kya haal hai dost');
  assert.equal(chatIntent.isCodingTask, false);

  const ytIntent = classifyCodingIntent('Open WhatsApp channel link');
  assert.equal(ytIntent.isCodingTask, false);

  assert.equal(sanitizeVoiceControlCommand('stop'), 'stop');
  assert.equal(sanitizeVoiceControlCommand('Stop listening now'), 'stop');
  assert.equal(sanitizeVoiceControlCommand('undo last edit'), 'undo');
  assert.equal(sanitizeVoiceControlCommand('build a navbar'), null);
});

test('Starter templates create real runnable tests and test runner reports concrete pass counts', async () => {
  const templates: ProjectTemplateId[] = [
    'portfolio-site',
    'landing-page',
    'admin-dashboard',
    'pwa-app',
    'game-app',
    'api-app',
  ];

  for (const tpl of templates) {
    const project = createStarterProject(tpl, `Test ${tpl}`);
    assert.ok(
      project.nodes.some((n) => /\.test\.js$/i.test(n.path) && n.kind === 'file'),
      `Expected ${tpl} starter to include a *.test.js file`,
    );

    const testResult = await runTerminalCommand('test', project, '', []);
    const output = testResult.entries.map((e) => e.text).join('\n');
    assert.ok(!/no unit tests executed/i.test(output), `${tpl}: test runner must execute real assertions`);
    assert.match(output, /Test summary:\s*\d+\s*passed,\s*0\s*failed/i, `${tpl}: expected concrete test summary`);
  }
});

test('Office create_project accepts all upgraded responsive starter templates', async () => {
  let current = createStarterProject('web-app', 'Root');
  let created: ReturnType<typeof createStarterProject> | null = null;
  const result = await executeOfficeWorkspaceAction(
    { operation: 'create_project', name: 'Neon SaaS', template: 'landing-page' },
    {
      getProject: () => current,
      setProject: (next) => {
        current = next;
      },
      createAndSelectProject: (name, template) => {
        created = createStarterProject(template, name);
        current = created;
        return created;
      },
    },
  );
  assert.equal(result.ok, true);
  assert.ok(created);
  assert.equal(created?.template, 'landing-page');
  assert.ok(created?.nodes.some((n) => n.path === 'index.html'));
  assert.ok(created?.nodes.some((n) => n.path === 'app.test.js'));
});

test('Diff computation and pre-apply diff proposals show concrete line changes', () => {
  const project = createStarterProject('web-app', 'Diff Check');
  const diff = computeLineDiff('const a = 1;\nconst b = 2;', 'const a = 1;\nconst b = 42;\nconst c = 3;');
  assert.ok(diff.added >= 1);
  assert.ok(diff.removed >= 1);
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text.includes('42')));

  const proposal = buildPendingDiffProposal(
    project,
    [
      { path: 'styles.css', language: 'css', content: 'body { color: #22d3ee; }\n' },
      { path: 'extra.js', language: 'javascript', content: 'console.log("ok");\n' },
    ],
    [],
    [],
    [],
    'Review 2 updated files',
    'Applied updates',
  );
  assert.equal(proposal.items.length, 2);
  assert.equal(proposal.items[0].action, 'modify');
  assert.equal(proposal.items[1].action, 'create');
});

test('Termux bridge diagnostics expose connectionStatus and allowExternalAppsStatus', () => {
  const browserDiag = readTermuxBridgeDiagnostics(null);
  assert.equal(browserDiag.connectionStatus, 'unavailable');
  assert.equal(browserDiag.allowExternalAppsStatus, 'unknown');

  const hostTermuxDiag = readTermuxBridgeDiagnostics({
    ok: true,
    hostMode: 'termux-host',
    platform: 'linux',
    arch: 'arm64',
    tools: {
      node: { available: true, version: '22.0.0' },
      npm: { available: true, version: '10.0.0' },
      python3: { available: true, version: '3.12.0' },
      pip3: { available: true, version: '24.0' },
      git: { available: true, version: '2.45.0' },
      bash: { available: true, version: '5.2' },
      sh: { available: true, version: '5.2' },
      pkg: { available: true, version: '0.118' },
    },
  });
  assert.equal(hostTermuxDiag.connectionStatus, 'connected');
  assert.equal(hostTermuxDiag.allowExternalAppsStatus, 'configured');
});

test('Studio UI chrome, MobileApp router, and Java 8 Termux native bridge conform to spec', () => {
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  assert.match(studioSource, /MAX_AUTO_FIX_ATTEMPTS\s*=\s*3/);
  assert.match(studioSource, /\{ id: 'editor', label: 'Code'/);
  assert.match(studioSource, /\{ id: 'preview', label: 'Preview'/);
  assert.match(studioSource, /\{ id: 'terminal', label: 'Terminal'/);
  assert.match(studioSource, /\{ id: 'files', label: 'Files'/);
  assert.match(studioSource, /hasAnyStudioError/);
  assert.match(studioSource, /MoreHorizontal/);

  const timelineSource = fs.readFileSync(path.resolve('src/mobile/coding/AgentTimelinePane.tsx'), 'utf8');
  assert.match(timelineSource, /export (?:const|function) AgentTimelinePane/);
  assert.match(timelineSource, /export (?:const|function) ProLogsPanel/);
  assert.match(timelineSource, /export (?:const|function) DiffReviewModal/);
  assert.match(timelineSource, /export (?:const|function) DestructiveConfirmModal/);

  const previewSource = fs.readFileSync(path.resolve('src/mobile/coding/PreviewPane.tsx'), 'utf8');
  assert.match(previewSource, /'tablet'/);
  assert.match(previewSource, /Tablet \(768px\)/);

  const terminalPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  assert.match(terminalPaneSource, /Termux Setup Wizard/);
  assert.match(terminalPaneSource, /Apply fix/);
  assert.match(terminalPaneSource, /Save command/);

  const mobileAppSource = fs.readFileSync(path.resolve('src/mobile/MobileApp.tsx'), 'utf8');
  assert.match(mobileAppSource, /detectCodingModeToggle/);
  assert.match(mobileAppSource, /classifyCodingIntent/);
  assert.match(mobileAppSource, /onToggleCodingMode/);

  const mainActivitySource = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  assert.ok(!/import\s+androidx\./.test(mainActivitySource), 'MainActivity.java must not depend on androidx.*');
  assert.match(mainActivitySource, /allowExternalAppsStatus/);
  assert.match(mainActivitySource, /open_coding_studio/);

  // Verify Live Call & text handoff + debounced save + lint deferral during streaming
  assert.match(mobileAppSource, /extractCodingStudioIntent/);
  assert.match(studioSource, /scheduleStreamFlush/);
  assert.match(studioSource, /saveDebounceRef/);
  assert.match(studioSource, /Toggle studio menu/);
  assert.ok(!studioSource.includes('mobileNavOpen'));

  const editorSource = fs.readFileSync(path.resolve('src/mobile/coding/CodeEditorPane.tsx'), 'utf8');
  assert.match(editorSource, /lintCompartment/);
  assert.match(editorSource, /programmaticAnnotation/);
});

test('Main AI handoff phrases route directly to Coding Studio across text, voice, and Live Call', () => {
  for (const phrase of ['coding mode on', 'open coding', 'studio kholo', 'coding kholo']) {
    const toggle = detectCodingModeToggle(phrase);
    assert.ok(toggle, `Expected mode toggle match for "${phrase}"`);
    assert.equal(toggle.enabled, true);

    const parsedAction = parseMobileAction(phrase);
    assert.equal(parsedAction?.action, 'open_coding_studio');
    assert.equal(parsedAction?.mode, 'on');
  }

  const compound = extractCodingStudioIntent('studio kholo aur ek scientific calculator banao');
  assert.ok(compound);
  assert.equal(compound.matched, true);
  assert.equal(compound.enabled, true);
  assert.match(compound.followUpPrompt || '', /calculator/i);

  const off = extractCodingStudioIntent('coding mode off');
  assert.ok(off);
  assert.equal(off.matched, true);
  assert.equal(off.enabled, false);
});

test('Live streaming parser extracts completed files and active multi-hundred-line file mid-stream', () => {
  const longLines = Array.from({ length: 320 }, (_, i) => `const line_${i + 1} = ${i + 1};`).join('\n');
  const partialStream = [
    'Creating your interactive web application.',
    'FILE: index.html',
    '```html',
    '<!DOCTYPE html><html><body><div id="app"></div></body></html>',
    '```',
    'FILE: app.js',
    '```javascript',
    longLines,
  ].join('\n');

  const progress = parseStreamingFilesProgress(partialStream, 'index.html');
  assert.deepEqual(progress.completedPatches.map((p) => p.path), ['index.html']);
  assert.ok(progress.activeFile);
  assert.equal(progress.activeFile.path, 'app.js');
  assert.equal(progress.activeFile.language, 'javascript');
  assert.equal(progress.activeFile.content.split('\n').length, 320);
});

test('TerminalPane groups command runs and summarizes latest test run cleanly', () => {
  const entries: TerminalEntry[] = [
    { id: '1', kind: 'input', text: 'ls', at: 1 },
    { id: '2', kind: 'stdout', text: 'index.html\napp.js\napp.test.js', at: 2, exitCode: 0 },
    { id: '3', kind: 'input', text: 'test', at: 3 },
    { id: '4', kind: 'stdout', text: 'Running 3 assertions...\nTest summary: 3 passed, 0 failed', at: 4, exitCode: 0 },
  ];

  const groups = groupTerminalEntries(entries);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].isTestRun, false);
  assert.equal(groups[1].isTestRun, true);

  const summary = parseTestRunSummary(groups[1], false);
  assert.equal(summary.status, 'passed');
  assert.equal(summary.passed, 3);
  assert.equal(summary.failed, 0);
  assert.equal(summary.headline, '3 passed, 0 failed');

  const failedEntries: TerminalEntry[] = [
    { id: '5', kind: 'input', text: 'test', at: 5 },
    { id: '6', kind: 'stderr', text: 'AssertionError\nTest summary: 2 passed, 1 failed', at: 6, exitCode: 1 },
  ];
  const failSummary = parseTestRunSummary(groupTerminalEntries(failedEntries)[0], false);
  assert.equal(failSummary.status, 'failed');
  assert.equal(failSummary.passed, 2);
  assert.equal(failSummary.failed, 1);

  const terminalSource = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  assert.match(terminalSource, /aria-label="Saved commands"/);
  assert.match(terminalSource, /sessions\.length > 1/);
  assert.ok(!terminalSource.includes('Setup needed'));
});

