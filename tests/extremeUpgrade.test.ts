import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  resolveNaturalLanguageWorkspaceAction,
} from '../src/mobile/coding/aiProtocol';
import {
  analyzeCodeDiagnostics,
  inspectFileMetadata,
} from '../src/mobile/coding/diagnostics';
import { createStarterProject } from '../src/mobile/coding/storage';
import {
  buildLocalTerminalAiPlan,
  looksLikeNaturalLanguageTerminalPrompt,
  runTerminalCommand,
} from '../src/mobile/coding/terminalEngine';

test('Android voice recognizer & dialer fixes preserve strict Java 8 compatibility', () => {
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  const actionsJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MobileActions.java'),
    'utf8',
  );

  // Code 11 / code 8 / binder settle fixes
  assert.ok(mainJava.includes('EXTRA_CALLING_PACKAGE'));
  assert.ok(mainJava.includes('pendingSpeechStartRunnable'));
  assert.ok(mainJava.includes('lastVoicePartial'));
  assert.ok(mainJava.includes('lastCodingPartial'));
  assert.ok(mainJava.includes('380L'));
  assert.ok(mainJava.includes('speechRetryCount'));

  // Multimodal codingChat image support
  assert.ok(mainJava.includes('payload.optJSONArray("images")'));
  assert.ok(mainJava.includes('addNormalizedImagePart'));

  // Safe dialer intent support
  assert.ok(actionsJava.includes('"dial_call"'));
  assert.ok(actionsJava.includes('Intent.ACTION_DIAL'));

  // Strict Java 8 check
  for (const [label, src] of [
    ['MainActivity.java', mainJava],
    ['MobileActions.java', actionsJava],
  ]) {
    assert.ok(!/\bvar\s+[a-zA-Z_]/.test(src), `${label} must not use var`);
    assert.ok(!/\bList\.of\(|\bMap\.of\(|\bSet\.of\(/.test(src), `${label} must not use List.of`);
    assert.ok(!/\.isBlank\(/.test(src), `${label} must not use String.isBlank`);
  }
});

test('TERMUX commands, OS boundary honesty, and ambiguous command clarification work', async () => {
  const proj = createStarterProject('web-app', 'Termux Check');

  const unameRes = await runTerminalCommand('uname -a', proj, '', []);
  assert.ok(unameRes.entries[0].text.includes('Linux'));

  const whoRes = await runTerminalCommand('whoami', proj, '', []);
  assert.ok(whoRes.entries[0].text.includes('darkmask-dev'));

  const whichRes = await runTerminalCommand('which npm', proj, '', []);
  assert.ok(whichRes.entries[0].text.includes('/usr/local/termux-workspace/bin/npm'));

  const psRes = await runTerminalCommand('ps', proj, '', []);
  assert.ok(psRes.entries[0].text.includes('PID'));

  const jobsRes = await runTerminalCommand('jobs', proj, '', []);
  assert.ok(jobsRes.entries[0].text.includes('darkmask-termux'));

  // Natural language detection & OS honesty
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('Install Windows on Android'), true);
  const winPlan = buildLocalTerminalAiPlan('Install Windows 11');
  assert.equal(winPlan.action, 'explain');
  assert.ok(winPlan.explanation.toLowerCase().includes('windows'));

  const kaliPlan = buildLocalTerminalAiPlan('Install Kali Linux tools');
  assert.ok(kaliPlan.explanation.toLowerCase().includes('proot-distro'));

  const remixPlan = buildLocalTerminalAiPlan('Call Remix');
  assert.equal(remixPlan.action, 'clarify');
});

test('Natural Language Workspace Action Engine routes multi-window & split editor commands', async () => {
  const proj = createStarterProject('web-app', 'NLU Workspace');

  const termAction = await resolveNaturalLanguageWorkspaceAction(
    'Open another terminal window',
    proj,
    [proj],
  );
  assert.equal(termAction.action, 'open_terminal_window');

  const splitAction = await resolveNaturalLanguageWorkspaceAction(
    'Show two files side by side',
    proj,
    [proj],
  );
  assert.equal(splitAction.action, 'show_split_files');
  assert.ok(splitAction.targetPath);
  assert.ok(splitAction.secondaryPath);

  const previewAction = await resolveNaturalLanguageWorkspaceAction(
    'Open browser preview',
    proj,
    [proj],
  );
  assert.equal(previewAction.action, 'open_browser_preview');
});

test('Extended diagnostics inspect file metadata, duplicate/unquoted XML attributes, and LOG/TXT alerts', () => {
  const bomMeta = inspectFileMetadata('\uFEFFHello\r\nWorld');
  assert.equal(bomMeta.encoding, 'UTF-8 BOM');
  assert.equal(bomMeta.lineEnding, 'CRLF');
  assert.equal(bomMeta.wordCount, 2);

  const ctrlMeta = inspectFileMetadata('Hello\u0007');
  assert.equal(ctrlMeta.encoding, 'Binary/Control');
  assert.equal(ctrlMeta.controlCharCount, 1);

  const badXml = '<root>\n  <item id="1" id="2" name=unquoted>\n</root>';
  const xmlDiags = analyzeCodeDiagnostics(badXml, 'xml');
  assert.ok(xmlDiags.some((d) => d.message.includes('Duplicate XML attribute')));
  assert.ok(xmlDiags.some((d) => d.message.includes('Unquoted XML attribute')));
  assert.ok(xmlDiags.some((d) => d.message.includes('<item>')));

  const logTxt = '2026-12-05 INFO ok\r\n2026-12-05 FATAL UnhandledException crashed\n';
  const txtDiags = analyzeCodeDiagnostics(logTxt, 'text');
  assert.ok(txtDiags.some((d) => d.message.includes('Mixed LF and CRLF')));
  assert.ok(txtDiags.some((d) => d.message.includes('Log alert')));
});

test('UI components use TERMUX branding, Compare mode without allow-same-origin, zero native popups, and server endpoints', () => {
  const terminalSource = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  const previewSource = fs.readFileSync(path.resolve('src/mobile/coding/PreviewPane.tsx'), 'utf8');
  const explorerSource = fs.readFileSync(path.resolve('src/mobile/coding/FileExplorerPane.tsx'), 'utf8');
  const assistantSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingAssistantPane.tsx'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  assert.ok(terminalSource.includes('TERMUX'));
  assert.ok(terminalSource.includes('onNewSession'));
  assert.ok(previewSource.includes('sandbox="allow-scripts allow-modals"'));
  assert.ok(!previewSource.includes('allow-same-origin'));
  assert.ok(previewSource.includes('side-by-side'));
  assert.ok(previewSource.includes('Visual comparison split slider'));
  assert.ok(!/\bwindow\.(?:confirm|alert|prompt|open)\s*\(/.test(explorerSource));
  assert.ok(!/\bwindow\.(?:confirm|alert|prompt|open)\s*\(/.test(studioSource));
  assert.ok(assistantSource.includes('Clone UI to Code'));
  assert.ok(studioSource.includes('Expanded Browser Preview'));
  assert.ok(studioSource.includes('Secondary split editor file'));
  assert.ok(serverSource.includes('/api/audio/transcribe'));
  assert.ok(serverSource.includes('/api/coding/nlu-action'));
  assert.ok(serverSource.includes('proot-distro'));
  assert.ok(serverSource.includes('/api/termux/env'));
  assert.ok(serverSource.includes('/api/termux/exec'));
});

test('Total redesign & real Termux + WebView file upload integrations pass invariants', () => {
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  const manifestXml = fs.readFileSync(
    path.resolve('android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  const terminalSource = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  const cssSource = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');

  // Native Android WebView file chooser + Termux RUN_COMMAND bridge
  assert.ok(manifestXml.includes('com.termux.permission.RUN_COMMAND'));
  assert.ok(mainJava.includes('FILE_CHOOSER_REQUEST'));
  assert.ok(mainJava.includes('onShowFileChooser'));
  assert.ok(mainJava.includes('setAllowContentAccess(true)'));
  assert.ok(mainJava.includes('runTermuxShellCommand'));
  assert.ok(mainJava.includes('com.termux.RUN_COMMAND'));

  // Unified cyber TERMUX workstation controls & compositor-safe animations
  assert.ok(terminalSource.includes('cyber-mic-core-btn'));
  assert.ok(terminalSource.includes('CALL AI'));
  assert.ok(terminalSource.includes('onTriggerFileUpload'));
  assert.ok(terminalSource.includes('role="switch"'));
  assert.ok(terminalSource.includes('cyber-progress-bar-fill'));
  assert.ok(terminalSource.includes('scaleY('));
  assert.ok(terminalSource.includes('scaleX('));
  assert.ok(cssSource.includes('cyber-glass-workstation'));
  assert.ok(cssSource.includes('cyber-wave-bar'));

  // Studio wiring for host execution + Termux status events
  assert.ok(studioSource.includes('fetchTermuxEnvironmentStatus'));
  assert.ok(studioSource.includes('executeHostShellCommand'));
  assert.ok(studioSource.includes('termux-exec-status'));

  // Natural language autonomous website build detection
  const buildPlan = buildLocalTerminalAiPlan('Mere liye ek professional website bana do');
  assert.equal(buildPlan.action, 'build_code');
});

