import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import {
  createDefaultCodingState,
  loadCodingStudioState,
  saveCodingStudioState,
} from '../src/mobile/coding/storage';
import {
  createTerminalEntry,
  runTerminalCommand,
} from '../src/mobile/coding/terminalEngine';

const TEST_PORT = 3139;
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

async function execTermux(projectId: string, command: string, cwd = '', files: Array<{ path: string; content: string }> = []) {
  const resp = await fetch(`${BASE_URL}/api/termux/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, command, cwd, files }),
  });
  if (resp.status !== 200) {
    const bodyText = await resp.text().catch(() => '');
    assert.equal(resp.status, 200, `Command "${command}" failed with HTTP ${resp.status}: ${bodyText}`);
  }
  return (await resp.json()) as {
    ok: boolean;
    exitCode: number;
    durationMs: number;
    stdout: string;
    stderr: string;
    cwd: string;
    hostExecuted: boolean;
    background?: boolean;
    jobId?: string;
    updatedFiles?: Array<{ path: string; content: string }>;
    deletedPaths?: string[];
  };
}

test('Real Termux host execution, streaming, jobs, zip fallback, session persistence & Live Voice error contract', async (t) => {
  // 1. Unit checks for persistence across reloads
  const storageMap = new Map<string, string>();
  const prevWin = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
    },
  };
  try {
    const state = createDefaultCodingState();
    const pid = state.activeProjectId;
    state.termuxSessionsByProject = {
      [pid]: [
        {
          id: 'sess_1',
          title: 'Termux 1',
          cwd: 'src',
          entries: [
            createTerminalEntry('stdout', 'Python 3.11', 'src', undefined, {
              command: 'python3 --version',
              exitCode: 0,
              status: 'success',
              durationMs: 12,
            }),
            createTerminalEntry('info', 'was running', 'src', undefined, {
              status: 'running',
            }),
          ],
          commandHistory: ['python3 --version'],
          running: true,
          planning: true,
          pendingPlan: null,
          aiMode: 'natural',
          createdAt: Date.now(),
        },
      ],
    };
    state.activeTermuxIdByProject = { [pid]: 'sess_1' };
    saveCodingStudioState(state);

    const loaded = loadCodingStudioState();
    const restoredList = loaded.termuxSessionsByProject?.[pid] || [];
    assert.equal(restoredList.length, 1);
    assert.equal(restoredList[0].cwd, 'src');
    assert.equal(restoredList[0].running, false);
    assert.equal(restoredList[0].planning, false);
    assert.equal(restoredList[0].entries[0].exitCode, 0);
    assert.equal(restoredList[0].entries[1].status, 'cancelled');
    assert.equal(loaded.activeTermuxIdByProject?.[pid], 'sess_1');
  } finally {
    (globalThis as any).window = prevWin;
  }

  // 2. Verify test command executes real HTML/smoke assertions with concrete pass/fail summary (not fake pass)
  const stateForSyntax = createDefaultCodingState();
  const syntaxProj = {
    ...stateForSyntax.projects[0],
    nodes: [
      { id: 'n1', name: 'index.html', path: 'index.html', kind: 'file' as const, language: 'html' as const, content: '<!doctype html><html><body>hi</body></html>', updatedAt: Date.now() },
    ],
  };
  const testNoUnits = await runTerminalCommand('test', syntaxProj, '', []);
  const combinedOut = testNoUnits.entries.map((e) => e.text).join('\n');
  assert.match(combinedOut, /FAIL\s+index\.html/);
  assert.match(combinedOut, /Test summary:\s*0\s*passed,\s*1\s*failed/i);

  // 3. Boot isolated Express/WS server on port 3139
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darkmask-real-test-'));
  const serverProc = spawn('node', ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      MYRAA_DATA_DIR: dataDir,
      MYRAA_COGNITION_DATA_DIR: path.join(dataDir, 'cognition'),
      GEMINI_API_KEY: '',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  t.after(() => {
    try {
      serverProc.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  await waitForServer(serverProc);

  // 4. Verify /api/termux/env reports real host binaries & zip fallback
  const envResp = await fetch(`${BASE_URL}/api/termux/env`);
  assert.equal(envResp.status, 200);
  const envData = (await envResp.json()) as any;
  assert.equal(envData.ok, true);
  assert.equal(envData.tools.node.available, true);
  assert.equal(envData.tools.npm.available, true);
  assert.equal(envData.tools.python3.available, true);
  assert.equal(envData.tools.python.available, true);
  assert.equal(envData.tools.git.available, true);
  assert.equal(envData.tools.zip.available, true);
  assert.equal(envData.tools.php.available, false);

  // 5. Execute all core Linux/Termux commands inside sandbox
  const projId = `t_${Date.now()}`;
  const filesSeed = [{ path: 'hello.py', content: 'print("hello-from-python")\n' }, { path: 'hello.js', content: 'console.log("hello-from-node");\n' }];

  const pwdRes = await execTermux(projId, 'pwd', '', filesSeed);
  assert.equal(pwdRes.exitCode, 0);
  assert.ok(pwdRes.stdout.includes('~'));

  const mkdirRes = await execTermux(projId, 'mkdir -p sub/nested');
  assert.equal(mkdirRes.exitCode, 0);

  const cdRes = await execTermux(projId, 'cd sub');
  assert.equal(cdRes.exitCode, 0);
  assert.equal(cdRes.cwd, 'sub');

  const touchRes = await execTermux(projId, 'touch note.txt', 'sub');
  assert.equal(touchRes.exitCode, 0);

  const echoScript = await execTermux(projId, 'bash ../run.sh', 'sub', [
    { path: 'run.sh', content: '#!/usr/bin/env bash\necho "bash-script-ok"\n' },
  ]);
  assert.equal(echoScript.exitCode, 0);
  assert.ok(echoScript.stdout.includes('bash-script-ok'));

  const lsRes = await execTermux(projId, 'ls -la', '');
  assert.equal(lsRes.exitCode, 0);
  assert.ok(lsRes.stdout.includes('hello.py'));

  const catRes = await execTermux(projId, 'cat hello.py');
  assert.equal(catRes.exitCode, 0);
  assert.ok(catRes.stdout.includes('hello-from-python'));

  const cpRes = await execTermux(projId, 'cp hello.py hello_copy.py');
  assert.equal(cpRes.exitCode, 0);

  const mvRes = await execTermux(projId, 'mv hello_copy.py hello_moved.py');
  assert.equal(mvRes.exitCode, 0);

  const grepRes = await execTermux(projId, 'grep hello-from-python hello_moved.py');
  assert.equal(grepRes.exitCode, 0);
  assert.ok(grepRes.stdout.includes('hello-from-python'));

  const findRes = await execTermux(projId, 'find . -name "hello*.py"');
  assert.equal(findRes.exitCode, 0);
  assert.ok(findRes.stdout.includes('hello_moved.py'));

  const rmRes = await execTermux(projId, 'rm hello_moved.py');
  assert.equal(rmRes.exitCode, 0);

  const pyRes = await execTermux(projId, 'python3 hello.py');
  assert.equal(pyRes.exitCode, 0);
  assert.ok(pyRes.stdout.includes('hello-from-python'));

  const nodeRes = await execTermux(projId, 'node hello.js');
  assert.equal(nodeRes.exitCode, 0);
  assert.ok(nodeRes.stdout.includes('hello-from-node'));

  const npmRes = await execTermux(projId, 'npm -v');
  assert.equal(npmRes.exitCode, 0);
  assert.ok(/^\d+\.\d+/.test(npmRes.stdout.trim()));

  const gitRes = await execTermux(projId, 'git --version');
  assert.equal(gitRes.exitCode, 0);
  assert.ok(gitRes.stdout.toLowerCase().includes('git version'));

  const tarRes = await execTermux(projId, 'tar -cf archive.tar hello.py hello.js');
  assert.equal(tarRes.exitCode, 0);

  const zipRes = await execTermux(projId, 'zip -r bundle.zip hello.py sub');
  assert.equal(zipRes.exitCode, 0);
  assert.ok(zipRes.stdout.includes('adding:'));

  const unzipRes = await execTermux(projId, 'unzip -l bundle.zip');
  assert.equal(unzipRes.exitCode, 0);
  assert.ok(unzipRes.stdout.includes('hello.py'));

  const curlVer = await execTermux(projId, 'curl --version');
  assert.equal(curlVer.exitCode, 0);

  const wgetVer = await execTermux(projId, 'wget --version');
  assert.equal(wgetVer.exitCode, 0);

  // Missing binary reports honest non-zero exitCode 127 & never pretends success
  const phpRes = await execTermux(projId, 'php -v');
  assert.equal(phpRes.ok, false);
  assert.equal(phpRes.exitCode, 127);
  assert.ok(phpRes.stderr.includes('not installed'));

  // 6. Verify /api/termux/exec-stream NDJSON real streaming
  const streamResp = await fetch(`${BASE_URL}/api/termux/exec-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId: projId,
      command: 'python3 -c "print(\'stream-line-1\'); print(\'stream-line-2\')"',
      cwd: '',
      files: [],
    }),
  });
  assert.equal(streamResp.status, 200);
  const streamText = await streamResp.text();
  const events = streamText.trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(events.some((e) => e.type === 'stdout' && String(e.chunk).includes('stream-line-1')));
  const doneEv = events.find((e) => e.type === 'done');
  assert.ok(doneEv);
  assert.equal(doneEv.exitCode, 0);
  assert.equal(typeof doneEv.durationMs, 'number');

  // 7. Verify background jobs + jobs list + kill
  const bgRes = await execTermux(projId, 'node -e "setTimeout(() => {}, 10000)" &');
  assert.equal(bgRes.ok, true);
  assert.equal(bgRes.background, true);
  assert.ok(bgRes.jobId);

  const jobsListResp = await fetch(`${BASE_URL}/api/termux/jobs?projectId=${encodeURIComponent(projId)}`);
  const jobsData = (await jobsListResp.json()) as any;
  assert.equal(jobsData.ok, true);
  assert.ok(jobsData.jobs.some((j: any) => j.id === bgRes.jobId && j.status === 'running'));

  const killRes = await execTermux(projId, `kill ${bgRes.jobId}`);
  assert.equal(killRes.exitCode, 0);
  assert.ok(killRes.stdout.includes('Stopped background job'));

  // 8. Verify /api/termux/download blocks private/localhost SSRF cleanly
  const dlSsrfResp = await fetch(`${BASE_URL}/api/termux/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'http://127.0.0.1:8080/secret', projectId: projId }),
  });
  assert.equal(dlSsrfResp.status, 400);
  const dlSsrfData = (await dlSsrfResp.json()) as any;
  assert.equal(dlSsrfData.ok, false);

  // 9. Verify /coding-live WebSocket returns NO_API_KEY error & closes (never fakes connected!)
  const wsEvents = await new Promise<Array<any>>((resolve, reject) => {
    const captured: Array<any> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/coding-live?project=Test`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('Timed out waiting for /coding-live WebSocket response'));
    }, 5000);
    ws.on('message', (data) => {
      captured.push(JSON.parse(data.toString()));
    });
    ws.on('close', () => {
      clearTimeout(timer);
      resolve(captured);
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  assert.ok(wsEvents.some((e) => e.type === 'error' && e.code === 'NO_API_KEY'));
  assert.equal(wsEvents.some((e) => e.type === 'status' && e.status === 'connected'), false);
});
