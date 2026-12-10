import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import {
  applyPatchesToProject,
  applyWorkspaceOperations,
  buildSpokenCodingSummary,
  buildWorkspaceContext,
  executeOfficeWorkspaceAction,
  extractProposedFilePatches,
  extractWorkspaceOperations,
} from '../src/mobile/coding/aiProtocol';
import { analyzeCodeDiagnostics } from '../src/mobile/coding/diagnostics';
import { formatCodeForLanguage } from '../src/mobile/coding/formatter';
import {
  createStarterProject,
  deleteVirtualNode,
  installPackageIntoNodes,
  normalizeVirtualPath,
  renameVirtualNode,
  uninstallPackageFromNodes,
  upsertVirtualNode,
} from '../src/mobile/coding/storage';
import { runTerminalCommand } from '../src/mobile/coding/terminalEngine';
import { evaluateVoiceClarity } from '../src/mobile/coding/voiceController';
import {
  buildPreviewHtmlFromProject,
  buildProjectZipBlob,
} from '../src/mobile/coding/zipService';

test('virtual filesystem blocks path traversal and manages nested folders', () => {
  assert.throws(() => normalizeVirtualPath('../secrets.txt'));
  assert.throws(() => normalizeVirtualPath('src/../../evil.js'));
  assert.throws(() => normalizeVirtualPath('C:\\windows\\system32'));
  assert.equal(normalizeVirtualPath('/src//utils/math.js'), 'src/utils/math.js');

  const project = createStarterProject('web-app', 'Test App');
  let nodes = upsertVirtualNode(project.nodes, 'src/utils/calc.js', 'file', 'export const add = (a, b) => a + b;');
  assert.ok(nodes.some((n) => n.path === 'src' && n.kind === 'folder'));
  assert.ok(nodes.some((n) => n.path === 'src/utils' && n.kind === 'folder'));
  assert.ok(nodes.some((n) => n.path === 'src/utils/calc.js' && n.kind === 'file'));

  nodes = renameVirtualNode(nodes, 'src/utils', 'src/lib');
  assert.ok(nodes.some((n) => n.path === 'src/lib/calc.js'));
  assert.ok(!nodes.some((n) => n.path === 'src/utils/calc.js'));

  nodes = deleteVirtualNode(nodes, 'src/lib');
  assert.ok(!nodes.some((n) => n.path.startsWith('src/lib')));
});

test('code diagnostics and formatter work across supported languages', () => {
  const jsBad = 'const x = (;\n';
  const jsDiags = analyzeCodeDiagnostics(jsBad, 'javascript');
  assert.ok(jsDiags.some((d) => d.severity === 'error'));

  const htmlBad = '<div><span>hello</div>';
  const htmlDiags = analyzeCodeDiagnostics(htmlBad, 'html');
  assert.ok(htmlDiags.some((d) => d.severity === 'error'));

  const pyBad = 'def greet(name)\n    print(name)\n';
  const pyDiags = analyzeCodeDiagnostics(pyBad, 'python');
  assert.ok(pyDiags.some((d) => d.message.includes('Missing ":"')));

  const cppBad = 'int main() {\n  printf("hi")\n';
  const cppDiags = analyzeCodeDiagnostics(cppBad, 'cpp');
  assert.ok(cppDiags.some((d) => d.message.includes('Unclosed "{"')));

  const ktBad = 'fun main() {\n  println("hi"\n';
  const ktDiags = analyzeCodeDiagnostics(ktBad, 'kotlin');
  assert.ok(ktDiags.some((d) => d.message.includes('Unclosed "("')));
  const formattedKt = formatCodeForLanguage('fun main(){if(true){println("ok")}}', 'kotlin', 2);
  assert.ok(formattedKt.includes('\n'));

  const sqlBad = 'CREATE TABLE users (id INTEGER PRIMARY KEY';
  const sqlDiags = analyzeCodeDiagnostics(sqlBad, 'sql');
  assert.ok(sqlDiags.some((d) => d.severity === 'error'));

  const formattedJs = formatCodeForLanguage('function a(){if(true){return 1;}}', 'javascript', 2);
  assert.ok(formattedJs.includes('\n'));
  const formattedJson = formatCodeForLanguage('{"a":1,"b":[2,3]}', 'json', 2);
  assert.ok(formattedJson.includes('"a": 1'));
});

test('isolated developer terminal supports workspace FS commands, build, and honest runtime checks', async () => {
  let proj = createStarterProject('python-cli', 'Py Lab');
  let cwd = '';

  const lsRes = await runTerminalCommand('ls', proj, cwd, []);
  assert.ok(lsRes.entries[0].text.includes('main.py'));

  const mkRes = await runTerminalCommand('mkdir helpers', proj, cwd, []);
  assert.ok(mkRes.nextProject);
  proj = mkRes.nextProject!;

  const touchRes = await runTerminalCommand('touch helpers/mod.py', proj, cwd, []);
  proj = touchRes.nextProject!;

  const cdRes = await runTerminalCommand('cd helpers', proj, cwd, []);
  cwd = cdRes.nextCwd;
  assert.equal(cwd, 'helpers');

  const pwdRes = await runTerminalCommand('pwd', proj, cwd, []);
  assert.equal(pwdRes.entries[0].text, '/helpers');

  // Honest check for Python/Java/C/C++ without native binaries in WebView
  const pyRun = await runTerminalCommand('run ../main.py', proj, cwd, []);
  assert.ok(pyRun.entries.some((e) => e.text.includes('not bundled')));

  // Real build generates dist/build-manifest.json
  const buildRes = await runTerminalCommand('build', proj, '', []);
  assert.ok(buildRes.nextProject);
  assert.ok(buildRes.nextProject!.nodes.some((n) => n.path === 'dist/build-manifest.json'));
});

test('terminal npm/pip package commands, lint, clean, and bundled dist/index.html build work properly', async () => {
  let proj = createStarterProject('portfolio-site', 'My Portfolio');
  assert.ok(proj.nodes.some((n) => n.path === 'index.html'));
  assert.ok(proj.nodes.some((n) => n.path === 'package.json'));

  const installRes = await runTerminalCommand('npm install dayjs@1.11.10 canvas-confetti', proj, '', []);
  assert.ok(installRes.nextProject);
  proj = installRes.nextProject!;
  const pkgJson = JSON.parse(proj.nodes.find((n) => n.path === 'package.json')?.content || '{}');
  assert.equal(pkgJson.dependencies.dayjs, '1.11.10');
  assert.equal(pkgJson.dependencies['canvas-confetti'], 'latest');

  // Preview bundler automatically injects esm.sh importmap for dependencies
  const bundled = buildPreviewHtmlFromProject(proj);
  assert.ok(bundled.html.includes('type="importmap"'));
  assert.ok(bundled.html.includes('https://esm.sh/dayjs@1.11.10'));

  const pipRes = await runTerminalCommand('pip install fastapi', proj, '', []);
  proj = pipRes.nextProject!;
  assert.ok((proj.nodes.find((n) => n.path === 'requirements.txt')?.content || '').includes('fastapi'));

  const uninstallRes = await runTerminalCommand('npm uninstall canvas-confetti', proj, '', []);
  proj = uninstallRes.nextProject!;
  const afterUninstallPkg = JSON.parse(proj.nodes.find((n) => n.path === 'package.json')?.content || '{}');
  assert.equal(afterUninstallPkg.dependencies['canvas-confetti'], undefined);

  const lintRes = await runTerminalCommand('lint', proj, '', []);
  assert.ok(lintRes.entries[0].text.includes('Workspace clean'));

  const buildRes = await runTerminalCommand('build', proj, '', []);
  proj = buildRes.nextProject!;
  const distIndex = proj.nodes.find((n) => n.path === 'dist/index.html')?.content || '';
  assert.ok(distIndex.includes('<style data-source="styles.css">'));

  const cleanRes = await runTerminalCommand('clean', proj, '', []);
  proj = cleanRes.nextProject!;
  assert.ok(!proj.nodes.some((n) => n.path.startsWith('dist/')));
});

test('ZIP export packages full directory hierarchy cleanly via JSZip', async () => {
  const proj = createStarterProject('java-cli', 'My Java App');
  const blob = await buildProjectZipBlob(proj);
  const buffer = await blob.arrayBuffer();
  const loaded = await JSZip.loadAsync(buffer);
  const paths = Object.keys(loaded.files);
  assert.ok(paths.some((p) => p.endsWith('src/Main.java')));
  const content = await loaded.files[paths.find((p) => p.endsWith('src/Main.java'))!]!.async('string');
  assert.ok(content.includes('public class Main'));
});

test('preview bundler inlines project CSS & JS and PreviewPane uses isolated sandbox without allow-same-origin', () => {
  const proj = createStarterProject('web-app', 'Site');
  const bundled = buildPreviewHtmlFromProject(proj);
  assert.equal(bundled.entryPath, 'index.html');
  assert.ok(bundled.html.includes('<style data-source="styles.css">'));
  assert.ok(bundled.html.includes('data-source="app.js"'));

  const previewSource = fs.readFileSync(
    path.resolve('src/mobile/coding/PreviewPane.tsx'),
    'utf8',
  );
  assert.ok(previewSource.includes('sandbox="allow-scripts allow-modals"'));
  assert.ok(!previewSource.includes('allow-same-origin'));
});

test('AI workspace context, multi-op parser, and live voice tool executor apply changes autonomously', async () => {
  const proj = createStarterProject('web-app', 'Widget');
  const ctx = buildWorkspaceContext(proj, 'const x = 1;', ['Build succeeded'], ['[error] TypeError: x']);
  assert.ok(ctx.includes('Project: Widget'));
  assert.ok(ctx.includes('Selected Code Snippet:'));
  assert.ok(ctx.includes('Live Preview Runtime Logs/Errors:'));

  const reply = [
    'Updated the page and cleaned up old files.',
    'FILE: src/helper.js',
    '```js',
    'export const hello = () => "world";',
    '```',
    'FILE: index.html',
    '```html',
    '<!DOCTYPE html><html><body><h1>Updated</h1></body></html>',
    '```',
    'DELETE_FILE: app.js',
    'RENAME_FILE: styles.css -> main.css',
    'INSTALL_PACKAGE: marked',
  ].join('\n');

  const patches = extractProposedFilePatches(reply, proj.activePath);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].path, 'src/helper.js');

  const ops = extractWorkspaceOperations(reply, proj.activePath);
  assert.deepEqual(ops.deletes, ['app.js']);
  assert.deepEqual(ops.renames, [{ from: 'styles.css', to: 'main.css' }]);
  assert.deepEqual(ops.installs, [{ manager: 'npm', pkg: 'marked' }]);

  const applied = applyWorkspaceOperations(proj, ops);
  assert.ok(applied.nodes.some((n) => n.path === 'src/helper.js'));
  assert.ok(!applied.nodes.some((n) => n.path === 'app.js'));
  assert.ok(applied.nodes.some((n) => n.path === 'main.css'));
  assert.ok(applied.nodes.some((n) => n.path === 'package.json'));

  const spoken = buildSpokenCodingSummary(reply);
  assert.ok(spoken.includes('Updated the page and cleaned up old files.'));
  assert.ok(!spoken.includes('<!DOCTYPE html>'));

  // Test autonomous Voice Tool Executor (executeOfficeWorkspaceAction)
  let current = createStarterProject('web-app', 'Voice Tool Test');
  const hooks = {
    getProject: () => current,
    setProject: (next: typeof current) => {
      current = next;
    },
    createAndSelectProject: (name: string, template: 'portfolio-site' | 'web-app') => {
      current = createStarterProject(template, name);
      return current;
    },
    getRuntimeLogs: () => ['[log] Ready'],
  };

  const writeRes = await executeOfficeWorkspaceAction(
    { operation: 'write_file', path: 'hero.js', content: 'console.log("hi");' },
    hooks,
  );
  assert.equal(writeRes.ok, true);
  assert.ok(current.nodes.some((n) => n.path === 'hero.js'));

  const installToolRes = await executeOfficeWorkspaceAction(
    { operation: 'install_package', package_name: 'lucide', manager: 'npm' },
    hooks,
  );
  assert.equal(installToolRes.ok, true);
  assert.ok((current.nodes.find((n) => n.path === 'package.json')?.content || '').includes('lucide'));

  // Direct storage helpers also behave cleanly
  const pkgCheck = uninstallPackageFromNodes(
    installPackageIntoNodes(current.nodes, 'zod', 'npm').nodes,
    'zod',
    'npm',
  );
  assert.equal(pkgCheck.removed, true);
});

test('voice clarity evaluator requests clarification on unclear or low-confidence audio', () => {
  assert.equal(evaluateVoiceClarity('').clear, false);
  assert.equal(evaluateVoiceClarity('hmm').clear, false);
  assert.equal(evaluateVoiceClarity('build navbar', 0.25).clear, false);
  assert.equal(evaluateVoiceClarity('Create a Python script to sort numbers', 0.91).clear, true);
});

test('Android MainActivity exposes isolated coding studio & live voice bridge with strict Java 8 syntax', () => {
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  assert.ok(mainJava.includes('@JavascriptInterface public void codingChat('));
  assert.ok(mainJava.includes('@JavascriptInterface public void cancelCodingChat('));
  assert.ok(mainJava.includes('@JavascriptInterface public void startCodingVoiceInput('));
  assert.ok(mainJava.includes('@JavascriptInterface public void codingSpeak('));
  assert.ok(mainJava.includes('@JavascriptInterface public void exportCodingFile('));
  assert.ok(mainJava.includes('@JavascriptInterface public void startCodingLive('));
  assert.ok(mainJava.includes('3D CYBER AI CODING STUDIO'));
  assert.ok(mainJava.includes("frame-src 'self' data: blob:"));

  // Enforce Java 8 source compatibility (-source 8 -target 8 in build-android.mjs)
  assert.ok(!/\bvar\s+[a-zA-Z_]/.test(mainJava), 'Must not use Java 10+ var keyword');
  assert.ok(!/\bList\.of\(|\bMap\.of\(|\bSet\.of\(/.test(mainJava), 'Must not use Java 9+ immutable factories');
  assert.ok(!/\.isBlank\(/.test(mainJava), 'Must not use Java 11+ String.isBlank()');
});

test('3D Cyber AI Coding Studio shell, WhatsApp-style bottom dock, 3D metallic controls, Kotlin editor, and cyber templates exist cleanly', () => {
  const mobileApp = fs.readFileSync(path.resolve('src/mobile/MobileApp.tsx'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const studioSource = fs.readFileSync(path.resolve('src/mobile/coding/CodingStudio.tsx'), 'utf8');
  const editorSource = fs.readFileSync(path.resolve('src/mobile/coding/CodeEditorPane.tsx'), 'utf8');
  const voicePaneSource = fs.readFileSync(path.resolve('src/mobile/coding/VoiceCallPane.tsx'), 'utf8');
  const cyber3dSource = fs.readFileSync(path.resolve('src/mobile/coding/CyberScene3D.tsx'), 'utf8');
  const previewSource = fs.readFileSync(path.resolve('src/mobile/coding/PreviewPane.tsx'), 'utf8');

  assert.ok(mobileApp.includes('id="nav-coding-studio"'));
  assert.ok(mobileApp.includes('AI CODING STUDIO'));
  assert.ok(serverSource.includes('pathname === "/coding-live"'));
  assert.ok(serverSource.includes('office_workspace_action'));
  assert.ok(studioSource.includes('id="ai-coding-studio"'));
  assert.ok(studioSource.includes('cyber-bottom-dock'));
  assert.ok(studioSource.includes('applyAiResponseAndVerify'));
  assert.ok(studioSource.includes('handleQuickStudioAction'));
  assert.ok(studioSource.includes('VoiceCallPane'));
  assert.ok(studioSource.includes('OfficeDashboardPane'));
  assert.ok(studioSource.includes('DebuggerPane'));
  assert.ok(studioSource.includes('PackagesAndBuildPane'));

  for (const label of ['Run', 'Test', 'Fix', 'Download']) {
    assert.ok(studioSource.includes(`<span>${label}</span>`), `Studio missing ${label}`);
  }
  for (const previewLabel of ['Phone', 'Tablet', 'Desktop', 'Run', 'Test']) {
    assert.ok(previewSource.includes(previewLabel), `Preview toolbar missing ${previewLabel}`);
  }
  for (const dockLabel of ['Run', 'Test', 'Fix', 'Voice', 'More']) {
    assert.ok(studioSource.includes(`<span>${dockLabel}</span>`), `Bottom dock missing ${dockLabel}`);
  }
  assert.ok(studioSource.includes("callState === 'listening' || callState === 'speaking'"));
  assert.ok(studioSource.includes('Call (${formatCallDuration(callSeconds)})'));
  assert.ok(studioSource.includes("'Live call'"));
  const assistantSource = fs.readFileSync(
    path.resolve('src/mobile/coding/CodingAssistantPane.tsx'),
    'utf8',
  );
  assert.ok(editorSource.includes('kotlinLanguage'));
  assert.ok(editorSource.includes('onSaveProject'));
  assert.ok(editorSource.includes('streamingFile'));
  assert.ok(!editorSource.includes('onQuickAiPrompt'));
  assert.ok(assistantSource.includes('onToggleVoiceCall'));
  assert.ok(voicePaneSource.includes('aria-label="Live AI Developer Call Bottom Controls"'));
  assert.ok(voicePaneSource.includes('cyber-3d-btn'));

  // Three.js WebGL core includes software-GL handling, context loss guard, ResizeObserver, and full GPU disposal
  assert.ok(cyber3dSource.includes('isSoftwareWebGL'));
  assert.ok(cyber3dSource.includes('webglcontextlost'));
  assert.ok(cyber3dSource.includes('frustumCulled = false'));
  assert.ok(cyber3dSource.includes('RoomEnvironment'));
  assert.ok(cyber3dSource.includes('renderer.dispose()'));
  assert.ok(cyber3dSource.includes('resizeObserver.disconnect()'));
  assert.ok(studioSource.includes("mobilePane === 'split'"));

  const kotlinProj = createStarterProject('kotlin-android', 'Kotlin Screen');
  assert.ok(kotlinProj.nodes.some((n) => n.path === 'app/MainActivity.kt' && n.language === 'kotlin'));

  // Cyber Admin Dashboard, Management System, and Login Portal templates generate multi-file workspaces
  for (const tpl of ['admin-dashboard', 'management-system', 'login-system'] as const) {
    const proj = createStarterProject(tpl, `Cyber ${tpl}`);
    assert.ok(proj.nodes.some((n) => n.path === 'index.html'), `${tpl} missing index.html`);
    const schema = proj.nodes.find((n) => n.path === 'schema.sql');
    assert.ok(schema, `${tpl} missing schema.sql`);
    assert.equal(schema?.language, 'sql', `${tpl} schema.sql should use sql language`);
    const bundled = buildPreviewHtmlFromProject(proj);
    assert.ok(bundled.html.includes('<!DOCTYPE html>') || bundled.html.includes('<html'));
  }
});

