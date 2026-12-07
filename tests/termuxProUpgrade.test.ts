import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStarterProject } from '../src/mobile/coding/storage';
import {
  autocompleteTerminalInput,
  createTermuxSession,
  inspectIntegrationCredential,
  inspectPackageBeforeInstall,
  isTermuxApiCommandName,
  readTermuxBridgeDiagnostics,
  resolveOfficialPackageName,
  runTerminalCommand,
  verifyTextMatchesSha256Hex,
} from '../src/mobile/coding/terminalEngine';
import type { HostToolchainStatus } from '../src/mobile/coding/types';

const TEST_PORT = 3141;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function waitForServer(proc: ChildProcess): Promise<void> {
  const deadline = Date.now() + 25_000;
  let exited = false;
  proc.once('exit', () => {
    exited = true;
  });
  while (Date.now() < deadline) {
    if (exited) throw new Error('Test server exited before becoming ready.');
    try {
      const resp = await fetch(`${BASE_URL}/api/termux/env`);
      if (resp.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for test server.');
}

test('Digest inspector, package preflight resolver, session autocomplete, and Termux:API bridge work accurately', async () => {
  // 1. Dynamically compute a 256-bit SHA-256 hex digest (zero hardcoded secrets)
  const sampleSecret = 'darkmask-termux-test-token';
  const digestHex = crypto.createHash('sha256').update(sampleSecret, 'utf8').digest('hex');
  assert.equal(digestHex.length, 64);

  const report = inspectIntegrationCredential(digestHex);
  assert.equal(report.kind, 'sha256-hex');
  assert.equal(report.bitLength, 256);
  assert.equal(report.isValidSha256Format, true);
  assert.ok(report.guidance.includes('com.termux.permission.RUN_COMMAND'));

  const apiKeyReport = inspectIntegrationCredential('AIzaSyFakeExampleTokenForUnitTestingOnly12345');
  assert.equal(apiKeyReport.kind, 'api-key-like');
  assert.equal(apiKeyReport.isValidSha256Format, false);

  const matchOk = await verifyTextMatchesSha256Hex(sampleSecret, digestHex);
  assert.equal(matchOk, true);
  const matchBad = await verifyTextMatchesSha256Hex('wrong-token', digestHex);
  assert.equal(matchBad, false);

  // 2. Official Termux package alias mapping
  assert.equal(resolveOfficialPackageName('node.js', 'pkg').officialName, 'nodejs');
  assert.equal(resolveOfficialPackageName('java', 'pkg').officialName, 'openjdk-17');
  assert.equal(resolveOfficialPackageName('ssh', 'pkg').officialName, 'openssh');
  assert.equal(resolveOfficialPackageName('gcc', 'pkg').officialName, 'clang');

  // 3. Pre-install check against host environment tools & workspace packages
  const fakeHostEnv: HostToolchainStatus = {
    ok: true,
    platform: 'linux',
    arch: 'x64',
    hostMode: 'server-sandbox',
    tools: {
      python3: { available: true, version: 'Python 3.11.9' },
      git: { available: false, version: '' },
    },
  };
  const proj = createStarterProject('web-app', 'Termux Pro Test');

  const pyPreflight = await inspectPackageBeforeInstall('python3', 'pkg', fakeHostEnv, proj);
  assert.equal(pyPreflight.officialPkgName, 'python');
  assert.equal(pyPreflight.alreadyInstalled, true);
  assert.equal(pyPreflight.installedVersion, 'Python 3.11.9');
  assert.ok(pyPreflight.explanation.includes('already installed'));

  const gitPreflight = await inspectPackageBeforeInstall('git', 'pkg', fakeHostEnv, proj);
  assert.equal(gitPreflight.officialPkgName, 'git');
  assert.equal(gitPreflight.alreadyInstalled, false);
  assert.equal(gitPreflight.installCommand, 'pkg install -y git');

  // 4. Session factory & Tab autocomplete
  const sess = createTermuxSession(2);
  assert.equal(sess.title, 'bash 2');

  const cmdAc = autocompleteTerminalInput('termux-bat', proj, '');
  assert.equal(cmdAc.completed, 'termux-battery-status ');

  const fileAc = autocompleteTerminalInput('cat ind', proj, '');
  assert.equal(fileAc.completed, 'cat index.html');

  // 5. Termux:API command recognition & honest browser fallback error
  assert.equal(isTermuxApiCommandName('termux-battery-status'), true);
  assert.equal(isTermuxApiCommandName('ls'), false);

  const tapiRes = await runTerminalCommand('termux-battery-status', proj, '', []);
  assert.equal(tapiRes.exitCode, 127);
  assert.equal(tapiRes.entries[0].kind, 'stderr');
  assert.ok(tapiRes.entries[0].text.includes('com.termux.api'));

  const diag = readTermuxBridgeDiagnostics(fakeHostEnv);
  assert.equal(diag.environment, 'server-host');
});

test('Android manifest/Java bridge, pure-black TerminalPane redesign, and live Termux backend endpoints work', async (t) => {
  const mainJava = fs.readFileSync(
    path.resolve('android/app/src/main/java/com/myraa/mobile/MainActivity.java'),
    'utf8',
  );
  const manifestXml = fs.readFileSync(
    path.resolve('android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  const terminalPane = fs.readFileSync(
    path.resolve('src/mobile/coding/TerminalPane.tsx'),
    'utf8',
  );

  // Android com.termux + com.termux.api hooks (Java 8 compliant)
  assert.ok(manifestXml.includes('com.termux.api'));
  assert.ok(mainJava.includes('getTermuxEnvironmentInfo'));
  assert.ok(mainJava.includes('isTermuxApiInstalled'));
  assert.ok(mainJava.includes('requestTermuxPermission'));
  assert.ok(mainJava.includes('verifySha256Hex'));
  assert.ok(mainJava.includes('runTermuxApiCommand'));
  assert.ok(mainJava.includes('No result bundle returned from Termux RunCommandService.'));
  assert.ok(mainJava.includes('trimmedWd.startsWith("/data/data/com.termux/")'));
  assert.ok(!/\bvar\s+[a-zA-Z_]/.test(mainJava));

  const codingStudio = fs.readFileSync(
    path.resolve('src/mobile/coding/CodingStudio.tsx'),
    'utf8',
  );
  assert.ok(codingStudio.includes("event.type === 'termux-permission'"));
  assert.ok(codingStudio.includes("new CustomEvent('myraa:native', { detail: event })"));
  assert.ok(codingStudio.includes("new CustomEvent('darkmask:termux-status', { detail: event })"));
  assert.ok(codingStudio.includes('bridge.runTermuxApiCommand(reqId, cmdWord, JSON.stringify(apiArgs))'));

  // Pure-black TerminalPane features & preserved hooks
  assert.ok(terminalPane.includes('bg-[#000000]'));
  assert.ok(terminalPane.includes('Termux:API'));
  assert.ok(terminalPane.includes('autocompleteTerminalInput'));
  assert.ok(terminalPane.includes('inspectIntegrationCredential'));
  assert.ok(terminalPane.includes('ESC'));
  assert.ok(terminalPane.includes('TAB'));
  assert.ok(terminalPane.includes('CTRL'));

  // Spawn Express backend to verify /api/termux/env & /api/terminal/discover pkg catalog
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'darkmask-termux-pro-'));
  const proc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      TERMUX_DATA_DIR: tmpData,
      GEMINI_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    try {
      proc.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    fs.rmSync(tmpData, { recursive: true, force: true });
  });

  await waitForServer(proc);

  const envResp = await fetch(`${BASE_URL}/api/termux/env`);
  assert.equal(envResp.status, 200);
  const envJson = (await envResp.json()) as any;
  assert.equal(envJson.ok, true);
  assert.ok(envJson.hostMode === 'server-sandbox' || envJson.hostMode === 'termux-host');
  assert.ok('pkg' in envJson.tools);
  assert.ok('apt' in envJson.tools);

  const discResp = await fetch(`${BASE_URL}/api/terminal/discover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manager: 'pkg', query: 'termux-api' }),
  });
  assert.equal(discResp.status, 200);
  const discJson = (await discResp.json()) as any;
  assert.equal(discJson.ok, true);
  assert.ok(Array.isArray(discJson.items));
  assert.ok(discJson.items.some((it: any) => it.name === 'termux-api'));
});
