import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { analyzeCodeDiagnostics } from '../src/mobile/coding/diagnostics';
import { createStarterProject } from '../src/mobile/coding/storage';
import {
  buildLocalTerminalAiPlan,
  looksLikeNaturalLanguageTerminalPrompt,
  runTerminalCommand,
} from '../src/mobile/coding/terminalEngine';
import { inferLanguageFromPath } from '../src/mobile/coding/types';
import { getSuggestedExtension } from '../src/mobile/coding/zipService';

test('looksLikeNaturalLanguageTerminalPrompt distinguishes CLI commands from natural language', () => {
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('ls'), false);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('npm install dayjs'), false);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('pkg install python'), false);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('export PORT=8080'), false);

  assert.equal(looksLikeNaturalLanguageTerminalPrompt('python install karo'), true);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('Please install chart.js for graphs'), true);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('search react icon libraries'), true);
  assert.equal(looksLikeNaturalLanguageTerminalPrompt('fix errors in my project'), true);
});

test('buildLocalTerminalAiPlan maps Hinglish, Hindi, English, remove, search, lint, build, test and clarify intents cleanly', () => {
  const pyPlan = buildLocalTerminalAiPlan('python install karo');
  assert.equal(pyPlan.action, 'install');
  assert.equal(pyPlan.packageManager, 'pkg');
  assert.deepEqual(pyPlan.packages, ['python']);
  assert.equal(pyPlan.commands[0], 'pkg install python');
  assert.equal(pyPlan.requiresConfirmation, true);

  const removePlan = buildLocalTerminalAiPlan('remove nodejs please');
  assert.equal(removePlan.action, 'remove');
  assert.equal(removePlan.packageManager, 'pkg');
  assert.deepEqual(removePlan.packages, ['nodejs']);
  assert.equal(removePlan.commands[0], 'pkg uninstall nodejs');

  const npmPlan = buildLocalTerminalAiPlan('install chart.js');
  assert.equal(npmPlan.action, 'install');
  assert.equal(npmPlan.packageManager, 'npm');
  assert.deepEqual(npmPlan.packages, ['chart.js']);
  assert.equal(npmPlan.commands[0], 'npm install chart.js');
  assert.equal(npmPlan.requiresConfirmation, true);

  const searchPlan = buildLocalTerminalAiPlan('search react icons');
  assert.equal(searchPlan.action, 'search');
  assert.equal(searchPlan.packageManager, 'npm');
  assert.equal(searchPlan.requiresConfirmation, false);

  const lintPlan = buildLocalTerminalAiPlan('debug and check my code');
  assert.equal(lintPlan.action, 'check');
  assert.deepEqual(lintPlan.commands, ['lint']);

  const buildPlan = buildLocalTerminalAiPlan('build the dist bundle');
  assert.equal(buildPlan.action, 'run');
  assert.deepEqual(buildPlan.commands, ['build']);

  const testPlan = buildLocalTerminalAiPlan('run unit test suite');
  assert.equal(testPlan.action, 'run');
  assert.deepEqual(testPlan.commands, ['test']);

  const clarifyPlan = buildLocalTerminalAiPlan('do something mysterious');
  assert.equal(clarifyPlan.action, 'clarify');
  assert.equal(clarifyPlan.requiresConfirmation, true);
});

test('runTerminalCommand supports Termux pkg, env/export, git status, honest native runtime checks, and failedCommand tagging', async () => {
  let proj = createStarterProject('web-app', 'Termux Workspace');

  const pkgInstall = await runTerminalCommand('pkg install node', proj, '', []);
  assert.ok(pkgInstall.nextProject);
  proj = pkgInstall.nextProject!;
  const termuxFile = proj.nodes.find((n) => n.path === '.termux-packages.json');
  assert.ok(termuxFile);
  assert.ok((termuxFile?.content || '').includes('"nodejs"'));
  assert.ok(pkgInstall.entries.some((e) => e.text.includes('Android Termux app shell')));

  const pkgLs = await runTerminalCommand('pkg ls', proj, '', []);
  assert.ok(pkgLs.entries[0].text.includes('nodejs'));

  const pkgRemove = await runTerminalCommand('pkg uninstall nodejs', proj, '', []);
  assert.ok(pkgRemove.nextProject);
  proj = pkgRemove.nextProject!;
  const termuxAfterRemove = JSON.parse(
    proj.nodes.find((n) => n.path === '.termux-packages.json')?.content || '{}',
  );
  assert.equal(termuxAfterRemove.packages.nodejs, undefined);

  const expRes = await runTerminalCommand('export PORT=8080', proj, '', []);
  assert.ok(expRes.nextProject);
  proj = expRes.nextProject!;
  const envRes = await runTerminalCommand('env', proj, '', []);
  assert.ok(envRes.entries[0].text.includes('PORT=8080'));

  const gitRes = await runTerminalCommand('git status', proj, '', []);
  assert.ok(gitRes.entries[0].text.includes('Termux Workspace'));

  const pyVer = await runTerminalCommand('python --version', proj, '', []);
  assert.ok(pyVer.entries[0].text.includes('not bundled inside the WebView sandbox'));

  const badCmd = await runTerminalCommand('nonexistentcmd', proj, '', []);
  assert.equal(badCmd.entries[0].kind, 'stderr');
  assert.equal(badCmd.entries[0].failedCommand, 'nonexistentcmd');
});

test('XML language inference, ZIP extension mapping, and diagnostics handle valid and broken XML', () => {
  assert.equal(inferLanguageFromPath('res/layout/activity_main.xml'), 'xml');
  assert.equal(inferLanguageFromPath('AndroidManifest.xml'), 'xml');
  assert.equal(getSuggestedExtension('xml'), 'xml');
  assert.equal(getSuggestedExtension('text'), 'txt');

  const validXml = '<?xml version="1.0" encoding="utf-8"?>\n<LinearLayout><TextView android:text="Hi" /></LinearLayout>';
  const validDiags = analyzeCodeDiagnostics(validXml, 'xml');
  assert.equal(validDiags.length, 0);

  const brokenXml = '<?xml version="1.0" encoding="utf-8"?>\n<LinearLayout><TextView></LinearLayout>';
  const brokenDiags = analyzeCodeDiagnostics(brokenXml, 'xml');
  assert.ok(brokenDiags.some((d) => d.severity === 'error'));
});

test('Server Termux endpoints, Android Java 8 bridge, and UI state machine hooks are wired cleanly', () => {
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.ok(serverSource.includes('/api/terminal/ai-plan'));
  assert.ok(serverSource.includes('/api/terminal/discover'));
  assert.ok(serverSource.includes('/api/terminal/explain-error'));
  assert.ok(serverSource.includes('https://registry.npmjs.org'));
  assert.ok(serverSource.includes('https://pypi.org'));
  assert.ok(serverSource.includes('https://api.github.com'));

  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  assert.ok(mainJava.includes('@JavascriptInterface public void terminalAiPlan('));
  assert.ok(mainJava.includes('@JavascriptInterface public void terminalDiscoverPackage('));
  assert.ok(mainJava.includes('@JavascriptInterface public boolean launchTermuxCommand('));
  assert.ok(!/\bvar\s+[a-zA-Z_]/.test(mainJava), 'Must not use Java 10+ var keyword');
  assert.ok(!/\bList\.of\(|\bMap\.of\(|\bSet\.of\(/.test(mainJava), 'Must not use Java 9+ immutable factories');
  assert.ok(!/\.isBlank\(/.test(mainJava), 'Must not use Java 11+ String.isBlank()');

  const manifestXml = fs.readFileSync(
    path.resolve('android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.ok(manifestXml.includes('com.termux'));

  const terminalPaneSource = fs.readFileSync(path.resolve('src/mobile/coding/TerminalPane.tsx'), 'utf8');
  assert.ok(terminalPaneSource.includes('History ({commandHistory.length})'));
  assert.ok(terminalPaneSource.includes('Execution History ({installHistory.length})'));
  assert.ok(terminalPaneSource.includes('Toolchains'));
  assert.ok(terminalPaneSource.includes('Diagnose error'));
  assert.ok(terminalPaneSource.includes('Apply fix'));
  assert.ok(terminalPaneSource.includes('Run in Termux'));

  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  assert.ok(studioSource.includes('voicePhase'));
  assert.ok(studioSource.includes('ttsTailUntilRef'));
  assert.ok(studioSource.includes('lastVoiceTranscriptRef'));
  assert.ok(studioSource.includes('terminalVoiceTargetRef'));
  assert.ok(studioSource.includes('handleApproveTerminalPlan'));
  assert.ok(studioSource.includes('onDownloadNode='));

  const explorerSource = fs.readFileSync(path.resolve('src/mobile/coding/FileExplorerPane.tsx'), 'utf8');
  assert.ok(explorerSource.includes('File Info'));
  assert.ok(explorerSource.includes('onDownloadNode'));

  const cssSource = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  assert.ok(cssSource.includes('.cyber-3d-btn'));
  assert.ok(cssSource.includes('.cyber-panel-enter'));
  assert.ok(cssSource.includes('.cyber-drawer-enter'));
  assert.ok(cssSource.includes('.cyber-modal-enter'));
  assert.ok(cssSource.includes('prefers-reduced-motion: reduce'));
});
