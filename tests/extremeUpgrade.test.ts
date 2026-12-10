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
  const assistantSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingAssistantPane.tsx'), 'utf8');
  const cssSource = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');

  // Native Android WebView file chooser + Termux RUN_COMMAND bridge
  assert.ok(manifestXml.includes('com.termux.permission.RUN_COMMAND'));
  assert.ok(mainJava.includes('FILE_CHOOSER_REQUEST'));
  assert.ok(mainJava.includes('onShowFileChooser'));
  assert.ok(mainJava.includes('setAllowContentAccess(true)'));
  assert.ok(mainJava.includes('runTermuxShellCommand'));
  assert.ok(mainJava.includes('com.termux.RUN_COMMAND'));

  // Unified CodingAssistantPane voice/call/upload controls & TerminalPane compositor progress bars
  assert.ok(assistantSource.includes('Coding Studio Microphone'));
  assert.ok(assistantSource.includes('onToggleVoiceCall'));
  assert.ok(assistantSource.includes('onAttachUploadFiles'));
  assert.ok(terminalSource.includes('role="switch"'));
  assert.ok(terminalSource.includes('cyber-progress-bar-fill'));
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

import {
  classifyVoiceConfirmation,
} from '../src/mobile/coding/terminalEngine';
import { copyVirtualNode } from '../src/mobile/coding/storage';

test('Ultimate Real Termux upgrade: shell commands, voice confirmation, Hindi check-first plan, download manager, and native result receiver', async () => {
  // 1. Virtual shell Linux utilities: cp, nano, head, tail, wc, chmod, echo
  const proj = createStarterProject('web-app', 'Real Linux Test');
  const cpRes = await runTerminalCommand('cp index.html backup/index.html', proj, '', []);
  assert.ok(cpRes.nextProject);
  assert.ok(cpRes.nextProject.nodes.some((n) => n.path === 'backup/index.html'));

  const copiedNodes = copyVirtualNode(proj.nodes, 'styles.css', 'backup/styles.css');
  assert.ok(copiedNodes.some((n) => n.path === 'backup/styles.css'));

  const nanoRes = await runTerminalCommand('nano notes.txt', proj, '', []);
  assert.equal(nanoRes.openFilePath, 'notes.txt');
  assert.ok(nanoRes.nextProject?.nodes.some((n) => n.path === 'notes.txt'));

  const wcRes = await runTerminalCommand('wc index.html', proj, '', []);
  assert.ok(wcRes.entries[0].text.includes('index.html'));

  const headRes = await runTerminalCommand('head -n 2 index.html', proj, '', []);
  assert.ok(headRes.entries[0].text.includes('<!DOCTYPE html>'));

  const chmodRes = await runTerminalCommand('chmod 755 app.js', proj, '', []);
  assert.ok(chmodRes.entries[0].text.includes('755'));

  // 2. Listen-first Voice Confirmation classifier
  assert.equal(classifyVoiceConfirmation('Haan install karo'), 'confirm');
  assert.equal(classifyVoiceConfirmation('Yes, proceed'), 'confirm');
  assert.equal(classifyVoiceConfirmation('Theek hai kar do'), 'confirm');
  assert.equal(classifyVoiceConfirmation('Nahi mat karo'), 'cancel');
  assert.equal(classifyVoiceConfirmation('Cancel'), 'cancel');
  assert.equal(classifyVoiceConfirmation('Create a full portfolio website with charts'), 'none');

  // 3. Hindi Python & Git check-first plan
  const pyGitPlan = buildLocalTerminalAiPlan('Termux mein Python aur Git install kar do');
  assert.equal(pyGitPlan.action, 'install');
  assert.equal(pyGitPlan.requiresConfirmation, true);
  assert.ok(pyGitPlan.packages.includes('python'));
  assert.ok(pyGitPlan.packages.includes('git'));
  assert.ok(pyGitPlan.explanation.includes('चेक कर रहा'));

  // 4. Download URL plan
  const dlPlan = buildLocalTerminalAiPlan('Download https://example.com/sample.json');
  assert.equal(dlPlan.action, 'download');
  assert.equal(dlPlan.requiresConfirmation, true);

  // 5. Backend endpoints & Android Java 8 native upgrades
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const explorerSource = fs.readFileSync(path.resolve('src/mobile/coding/FileExplorerPane.tsx'), 'utf8');
  const pkgSource = fs.readFileSync(path.resolve('src/mobile/coding/PackagesAndBuildPane.tsx'), 'utf8');

  assert.ok(serverSource.includes('/api/termux/download'));
  assert.ok(serverSource.includes('/api/termux/jobs'));
  assert.ok(serverSource.includes('validatePublicHttpUrl'));
  assert.ok(mainJava.includes('ACTION_TERMUX_RESULT'));
  assert.ok(mainJava.includes('execNativeShell'));
  assert.ok(mainJava.includes('2600L'));
  assert.ok(studioSource.includes('termux-exec-result'));
  assert.ok(studioSource.includes('Resize Explorer Pane'));
  assert.ok(studioSource.includes('Resize Preview Pane'));
  assert.ok(explorerSource.includes('onCopyNode'));
  assert.ok(pkgSource.includes('File Download Manager'));
});


