import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import {
  applyPatchesToProject,
  buildSpokenCodingSummary,
  buildWorkspaceContext,
  extractProposedFilePatches,
} from '../src/mobile/coding/aiProtocol';
import { analyzeCodeDiagnostics } from '../src/mobile/coding/diagnostics';
import { formatCodeForLanguage } from '../src/mobile/coding/formatter';
import {
  createStarterProject,
  deleteVirtualNode,
  normalizeVirtualPath,
  renameVirtualNode,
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

test('AI workspace context and FILE patch extractor apply multi-file output', () => {
  const proj = createStarterProject('web-app', 'Widget');
  const ctx = buildWorkspaceContext(proj, 'const x = 1;', ['Build succeeded']);
  assert.ok(ctx.includes('Project: Widget'));
  assert.ok(ctx.includes('Selected Code Snippet:'));

  const reply = [
    'Updated the page and styling.',
    'FILE: src/helper.js',
    '```js',
    'export const hello = () => "world";',
    '```',
    'FILE: index.html',
    '```html',
    '<!DOCTYPE html><html><body><h1>Updated</h1></body></html>',
    '```',
  ].join('\n');

  const patches = extractProposedFilePatches(reply, proj.activePath);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].path, 'src/helper.js');

  const updated = applyPatchesToProject(proj, patches);
  assert.ok(updated.nodes.some((n) => n.path === 'src/helper.js'));
  assert.equal(
    (updated.nodes.find((n) => n.path === 'index.html')?.content || '').trim(),
    '<!DOCTYPE html><html><body><h1>Updated</h1></body></html>',
  );
  const spoken = buildSpokenCodingSummary(reply);
  assert.ok(spoken.includes('Updated the page and styling.'));
  assert.ok(!spoken.includes('<!DOCTYPE html>'));
});

test('voice clarity evaluator requests clarification on unclear or low-confidence audio', () => {
  assert.equal(evaluateVoiceClarity('').clear, false);
  assert.equal(evaluateVoiceClarity('hmm').clear, false);
  assert.equal(evaluateVoiceClarity('build navbar', 0.25).clear, false);
  assert.equal(evaluateVoiceClarity('Create a Python script to sort numbers', 0.91).clear, true);
});

test('Android MainActivity isolates Coding Studio channels and follows strict Java 8 syntax', () => {
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  assert.ok(mainJava.includes('@JavascriptInterface public void codingChat('));
  assert.ok(mainJava.includes('@JavascriptInterface public void cancelCodingChat('));
  assert.ok(mainJava.includes('@JavascriptInterface public void startCodingVoiceInput('));
  assert.ok(mainJava.includes('@JavascriptInterface public void codingSpeak('));
  assert.ok(mainJava.includes('@JavascriptInterface public void exportCodingFile('));
  assert.ok(mainJava.includes('frame-src \'self\' data: blob:'));

  // Enforce Java 8 source compatibility (-source 8 -target 8 in build-android.mjs)
  assert.ok(!/\bvar\s+[a-zA-Z_]/.test(mainJava), 'Must not use Java 10+ var keyword');
  assert.ok(!/\bList\.of\(|\bMap\.of\(|\bSet\.of\(/.test(mainJava), 'Must not use Java 9+ immutable factories');
  assert.ok(!/\.isBlank\(/.test(mainJava), 'Must not use Java 11+ String.isBlank()');
});
