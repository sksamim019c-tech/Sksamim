import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildPendingDiffProposal,
  classifyCodingIntent,
  computeLineDiff,
  detectCodingModeToggle,
  sanitizeVoiceControlCommand,
} from '../src/mobile/coding/codingModeRouter';
import { executeOfficeWorkspaceAction } from '../src/mobile/coding/aiProtocol';
import { createStarterProject } from '../src/mobile/coding/storage';
import {
  readTermuxBridgeDiagnostics,
  runTerminalCommand,
} from '../src/mobile/coding/terminalEngine';
import type { ProjectTemplateId } from '../src/mobile/coding/types';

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
});
