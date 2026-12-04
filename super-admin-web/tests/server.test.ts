import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createAdminServer, type AdminServerInstance } from '../server/app.ts';
import { verifyHmacToken } from '../server/security.ts';
import type { AdminDashboardState } from '../src/types/admin.ts';

function generateTotp(secretBase32: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of secretBase32.toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const key = Buffer.from(out);
  const step = Math.floor(Date.now() / 30000);
  const msg = Buffer.alloc(8);
  msg.writeBigInt64BE(BigInt(step), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (binary % 1000000).toString().padStart(6, '0');
}

describe('DARK MASK AI Super Admin Full-Stack Server', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darkmask-admin-test-'));
  const dbPath = path.join(tmpDir, 'test-admin.db');
  const distDir = path.join(tmpDir, 'dist');
  const totpSecret = 'JBSWY3DPEHPK3PXP';
  let instance: AdminServerInstance;
  let baseUrl = '';
  let bearerToken = '';

  before(async () => {
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>DARK MASK</body></html>');
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{"name":"test-admin"}\n');

    instance = createAdminServer({
      dbPath,
      dataDir: tmpDir,
      distDir,
      projectDir: tmpDir,
      ownerName: 'SK Sefa Official',
      ownerEmail: 'indian8hacker@gmail.com',
      totpSecret,
      autoSeedDefaultOwner: false,
    });
    const bound = await instance.listen(0, '127.0.0.1');
    baseUrl = bound.url;
  });

  after(async () => {
    await instance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports health and unclaimed initial owner status when autoSeedDefaultOwner=false', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; ownerClaimed: boolean; totpConfigured: boolean };
    assert.equal(health.ok, true);
    assert.equal(health.ownerClaimed, false);
    assert.equal(health.totpConfigured, true);

    const statusRes = await fetch(`${baseUrl}/api/admin/auth/status`);
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as { claimed: boolean; totpRequired: boolean; ownerEmail: string };
    assert.equal(status.claimed, false);
    assert.equal(status.totpRequired, true);
    assert.equal(status.ownerEmail, 'indian8hacker@gmail.com');
  });

  it('rejects non-owner claim and enforces owner-only claim + TOTP 2FA login + passcode rotation + audit logs', async () => {
    const rogueClaim = await fetch(`${baseUrl}/api/admin/auth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'attacker@example.com', passcode: 'Password123!' }),
    });
    assert.equal(rogueClaim.status, 403);

    const validClaim = await fetch(`${baseUrl}/api/admin/auth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'indian8hacker@gmail.com', passcode: 'OwnerPass#2026' }),
    });
    assert.equal(validClaim.status, 201);
    const claimBody = (await validClaim.json()) as { token: string; ownerEmail: string };
    assert.ok(claimBody.token);
    assert.equal(claimBody.ownerEmail, 'indian8hacker@gmail.com');
    bearerToken = claimBody.token;

    const doubleClaim = await fetch(`${baseUrl}/api/admin/auth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'indian8hacker@gmail.com', passcode: 'AnotherPass#99' }),
    });
    assert.equal(doubleClaim.status, 409);

    const missingTotp = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'indian8hacker@gmail.com', passcode: 'OwnerPass#2026' }),
    });
    assert.equal(missingTotp.status, 401);

    const validLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'indian8hacker@gmail.com',
        passcode: 'OwnerPass#2026',
        totpCode: generateTotp(totpSecret),
      }),
    });
    assert.equal(validLogin.status, 200);

    const rotateRes = await fetch(`${baseUrl}/api/admin/auth/rotate-passcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({
        currentPasscode: 'OwnerPass#2026',
        newPasscode: 'NewMasterPass#2026',
      }),
    });
    assert.equal(rotateRes.status, 200);

    const oldLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'indian8hacker@gmail.com',
        passcode: 'OwnerPass#2026',
        totpCode: generateTotp(totpSecret),
      }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'indian8hacker@gmail.com',
        passcode: 'NewMasterPass#2026',
        totpCode: generateTotp(totpSecret),
      }),
    });
    assert.equal(newLogin.status, 200);
    const rotated = (await newLogin.json()) as { token: string };
    bearerToken = rotated.token;

    const stateRes = await fetch(`${baseUrl}/api/admin/state`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    const st = (await stateRes.json()) as AdminDashboardState;
    assert.ok(st.auditLogs.some((l) => l.action === 'Changed Super Admin password'));
    assert.ok(st.auditLogs.some((l) => l.action === 'Admin login succeeded'));
  });

  it('auto-seeds pre-hashed owner by default for instant password login', async () => {
    const autoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darkmask-autoseed-'));
    const prevEnv = process.env.ADMIN_INITIAL_PASSWORD;
    process.env.ADMIN_INITIAL_PASSWORD = 'TempBootPass#2026';
    const autoServer = createAdminServer({
      dbPath: path.join(autoDir, 'auto.db'),
      dataDir: autoDir,
      ownerName: 'SK Sefa Official',
      ownerEmail: 'indian8hacker@gmail.com',
    });
    const bound = await autoServer.listen(0, '127.0.0.1');
    try {
      const statusRes = await fetch(`${bound.url}/api/admin/auth/status`);
      const status = (await statusRes.json()) as { claimed: boolean };
      assert.equal(status.claimed, true);

      const loginRes = await fetch(`${bound.url}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'indian8hacker@gmail.com', passcode: 'TempBootPass#2026' }),
      });
      assert.equal(loginRes.status, 200);
      const body = (await loginRes.json()) as { token: string };
      assert.ok(body.token);
    } finally {
      if (prevEnv === undefined) delete process.env.ADMIN_INITIAL_PASSWORD;
      else process.env.ADMIN_INITIAL_PASSWORD = prevEnv;
      await autoServer.close();
      fs.rmSync(autoDir, { recursive: true, force: true });
    }
  });

  it('supports custom subscription days, extend, reduce, manual expiry, permanent, user status, and history', async () => {
    // Assign custom 180-day plan to usr-1
    const assignCustom = await fetch(`${baseUrl}/api/admin/users/usr-1/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({
        action: 'assign',
        plan: 'custom',
        days: 180,
        note: 'Custom half-year subscription',
      }),
    });
    assert.equal(assignCustom.status, 200);
    const afterAssign = (await assignCustom.json()) as {
      user: { plan: string; customDays: number; subscriptionStatus: string; subscriptionExpiresAt: string };
      state: AdminDashboardState;
    };
    assert.equal(afterAssign.user.plan, 'custom');
    assert.equal(afterAssign.user.customDays, 180);
    assert.equal(afterAssign.user.subscriptionStatus, 'active');
    const diffDays = Math.round(
      (new Date(afterAssign.user.subscriptionExpiresAt).getTime() - Date.now()) / (24 * 3600 * 1000),
    );
    assert.ok(diffDays >= 179 && diffDays <= 181);

    // Extend by 45 days
    const extendRes = await fetch(`${baseUrl}/api/admin/users/usr-1/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ action: 'extend', days: 45 }),
    });
    assert.equal(extendRes.status, 200);
    const afterExtend = (await extendRes.json()) as {
      user: { customDays: number; subscriptionExpiresAt: string };
    };
    assert.equal(afterExtend.user.customDays, 225);

    // Reduce by 300 days -> automatically marks subscriptionStatus as expired
    const reduceRes = await fetch(`${baseUrl}/api/admin/users/usr-1/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ action: 'reduce', days: 300 }),
    });
    assert.equal(reduceRes.status, 200);
    const afterReduce = (await reduceRes.json()) as {
      user: { subscriptionStatus: string };
    };
    assert.equal(afterReduce.user.subscriptionStatus, 'expired');

    // Manual expiry edit -> future 90 days
    const targetExpiry = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
    const expiryRes = await fetch(`${baseUrl}/api/admin/users/usr-1/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ action: 'set_expiry', expiresAt: targetExpiry }),
    });
    assert.equal(expiryRes.status, 200);
    const afterManual = (await expiryRes.json()) as {
      user: { subscriptionStatus: string; subscriptionExpiresAt: string };
    };
    assert.equal(afterManual.user.subscriptionStatus, 'active');
    assert.equal(afterManual.user.subscriptionExpiresAt, targetExpiry);

    // Convert usr-3 to permanent
    const permRes = await fetch(`${baseUrl}/api/admin/users/usr-3/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ action: 'make_permanent', plan: 'permanent' }),
    });
    assert.equal(permRes.status, 200);
    const afterPerm = (await permRes.json()) as {
      user: { plan: string; subscriptionStatus: string; subscriptionExpiresAt: string | null };
    };
    assert.equal(afterPerm.user.plan, 'permanent');
    assert.equal(afterPerm.user.subscriptionStatus, 'permanent');
    assert.equal(afterPerm.user.subscriptionExpiresAt, null);

    // Block and unblock user status
    const blockRes = await fetch(`${baseUrl}/api/admin/users/usr-3/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({ status: 'blocked', blockReason: 'Abuse check' }),
    });
    assert.equal(blockRes.status, 200);
    const afterBlock = (await blockRes.json()) as {
      user: { status: string; blockReason: string };
      state: AdminDashboardState;
    };
    assert.equal(afterBlock.user.status, 'blocked');
    assert.equal(afterBlock.user.blockReason, 'Abuse check');
    assert.ok((afterBlock.state.subscriptionHistory || []).some((h) => h.userId === 'usr-1' && h.durationDays === 180));
    assert.ok(afterBlock.state.auditLogs.some((l) => l.action === 'Blocked user'));
  });

  it('protects ZIP download routes and returns valid PK archives', async () => {
    const unauthZip = await fetch(`${baseUrl}/api/admin/download/netlify-zip`);
    assert.equal(unauthZip.status, 401);

    const netlifyZipRes = await fetch(`${baseUrl}/api/admin/download/netlify-zip`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    assert.equal(netlifyZipRes.status, 200);
    assert.equal(netlifyZipRes.headers.get('content-type'), 'application/zip');
    const netlifyBytes = new Uint8Array(await netlifyZipRes.arrayBuffer());
    assert.equal(netlifyBytes[0], 0x50);
    assert.equal(netlifyBytes[1], 0x4b);
    assert.ok(Buffer.from(netlifyBytes).includes('index.html'));
    assert.ok(Buffer.from(netlifyBytes).includes('_redirects'));

    const sourceZipRes = await fetch(`${baseUrl}/api/admin/download/source-zip`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    assert.equal(sourceZipRes.status, 200);
    const sourceBytes = new Uint8Array(await sourceZipRes.arrayBuffer());
    assert.equal(sourceBytes[0], 0x50);
    assert.equal(sourceBytes[1], 0x4b);
    assert.ok(Buffer.from(sourceBytes).includes('super-admin-web/package.json'));
  });

  it('protects admin state routes and persists maintenance, theme, license, and OTA updates in SQLite', async () => {
    const unauth = await fetch(`${baseUrl}/api/admin/state`);
    assert.equal(unauth.status, 401);

    const getRes = await fetch(`${baseUrl}/api/admin/state`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    assert.equal(getRes.status, 200);
    const state = (await getRes.json()) as AdminDashboardState;
    assert.ok(state.licenses.length >= 4);

    state.maintenance.enabled = true;
    state.maintenance.title = 'Live Upgrade Test';
    state.maintenance.ownerBypassDeviceIds = ['dev_owner_bypass'];
    state.theme.forceRemoteTheme = true;
    state.theme.preset = 'crimson';
    state.licenses.unshift({
      id: 'lic-test-lock',
      keyCode: 'DMASK-7D-TEST-LOCK',
      plan: '7d',
      durationDays: 7,
      durationHours: 168,
      priceLabel: '₹199',
      status: 'unused',
      assignedUserId: null,
      customerLabel: 'Test Customer',
      boundDeviceHash: null,
      boundDeviceModel: null,
      createdAt: new Date().toISOString(),
      activatedAt: null,
      expiresAt: null,
      notes: '1-device lock verification key',
    });

    const putRes = await fetch(`${baseUrl}/api/admin/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(state),
    });
    assert.equal(putRes.status, 200);

    const reloadRes = await fetch(`${baseUrl}/api/admin/state`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    const reloaded = (await reloadRes.json()) as AdminDashboardState;
    assert.equal(reloaded.maintenance.enabled, true);
    assert.equal(reloaded.theme.preset, 'crimson');
    assert.ok(reloaded.licenses.some((l) => l.keyCode === 'DMASK-7D-TEST-LOCK'));
  });

  it('enforces strict 1-device-per-key lock, owner unbind reset, expiry, and signed offline grace token', async () => {
    const actA = await fetch(`${baseUrl}/api/v1/client/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: 'DMASK-7D-TEST-LOCK',
        deviceHash: 'and_device_alpha',
        deviceModel: 'Pixel 9 Pro',
        androidVersion: 'Android 15',
        appVersionName: '1.0.0-rc.5',
        appVersionCode: 5,
      }),
    });
    assert.equal(actA.status, 200);
    const bodyA = (await actA.json()) as {
      activated: boolean;
      boundDeviceHash: string;
      expiresAt: string;
      offlineGraceToken: string;
    };
    assert.equal(bodyA.activated, true);
    assert.equal(bodyA.boundDeviceHash, 'and_device_alpha');
    assert.ok(bodyA.expiresAt);
    assert.ok(bodyA.offlineGraceToken);

    const actB = await fetch(`${baseUrl}/api/v1/client/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: 'DMASK-7D-TEST-LOCK',
        deviceHash: 'and_device_beta_clone',
        deviceModel: 'Galaxy A55',
        androidVersion: 'Android 14',
        appVersionName: '1.0.0-rc.5',
        appVersionCode: 5,
      }),
    });
    assert.equal(actB.status, 403);

    const verifyA = await fetch(`${baseUrl}/api/v1/client/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: 'DMASK-7D-TEST-LOCK',
        deviceHash: 'and_device_alpha',
      }),
    });
    assert.equal(verifyA.status, 200);
    const verifyBody = (await verifyA.json()) as { valid: boolean; offlineGraceToken: string };
    assert.equal(verifyBody.valid, true);
    const secret = fs.readFileSync(path.join(tmpDir, 'server-secret.key'), 'utf8').trim();
    const verifiedToken = verifyHmacToken<{ keyCode: string; deviceHash: string; exp?: number }>(
      verifyBody.offlineGraceToken,
      secret,
    );
    assert.equal(verifiedToken?.keyCode, 'DMASK-7D-TEST-LOCK');
    assert.equal(verifiedToken?.deviceHash, 'and_device_alpha');

    const expiredAct = await fetch(`${baseUrl}/api/v1/client/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: 'DMASK-1D-1E5B-77A4',
        deviceHash: 'and_77b201fe09c31d88',
        deviceModel: 'Xiaomi 14',
        androidVersion: 'Android 14',
        appVersionName: '1.0.0-rc.5',
        appVersionCode: 5,
      }),
    });
    assert.equal(expiredAct.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/admin/state`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    const adminState = (await adminRes.json()) as AdminDashboardState;
    const devA = adminState.devices.find((d) => d.deviceHash === 'and_device_alpha');
    assert.ok(devA);
    assert.equal(devA.blockedAttemptCount, 1);

    devA.status = 'unbound';
    const lic = adminState.licenses.find((l) => l.keyCode === 'DMASK-7D-TEST-LOCK')!;
    lic.boundDeviceHash = null;
    lic.boundDeviceModel = null;
    lic.status = 'unused';

    await fetch(`${baseUrl}/api/admin/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(adminState),
    });

    const actBAfterUnbind = await fetch(`${baseUrl}/api/v1/client/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: 'DMASK-7D-TEST-LOCK',
        deviceHash: 'and_device_beta_clone',
        deviceModel: 'Galaxy A55',
        androidVersion: 'Android 14',
        appVersionName: '1.0.0-rc.5',
        appVersionCode: 5,
      }),
    });
    assert.equal(actBAfterUnbind.status, 200);
  });

  it('serves dynamic client bootstrap with maintenance bypass, theme, OTA compatibility, and queues APK build jobs', async () => {
    const regularBoot = await fetch(
      `${baseUrl}/api/v1/client/bootstrap?versionCode=5&deviceHash=and_normal_user`,
    );
    assert.equal(regularBoot.status, 200);
    const regularJson = (await regularBoot.json()) as {
      maintenance: { enabled: boolean; title: string };
      theme: { preset: string; forceRemoteTheme: boolean };
      otaBundle: { bundleVersion: string } | null;
      apkVersion: { versionCode: number } | null;
    };
    assert.equal(regularJson.maintenance.enabled, true);
    assert.equal(regularJson.maintenance.title, 'Live Upgrade Test');
    assert.equal(regularJson.theme.preset, 'crimson');
    assert.equal(regularJson.otaBundle?.bundleVersion, '1.0.5-ui.1');
    assert.equal(regularJson.apkVersion?.versionCode, 5);

    const ownerBoot = await fetch(
      `${baseUrl}/api/v1/client/bootstrap?versionCode=5&deviceHash=dev_owner_bypass`,
    );
    const ownerJson = (await ownerBoot.json()) as { maintenance: { enabled: boolean } };
    assert.equal(ownerJson.maintenance.enabled, false);

    const buildRes = await fetch(`${baseUrl}/api/admin/builds/trigger`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({
        versionCode: 6,
        versionName: '1.0.6',
        channel: 'release',
        enableOtaUpdater: true,
        enableLicenseGate: true,
        backendBaseUrl: baseUrl,
        releaseNotes: 'Test queued build',
      }),
    });
    assert.equal(buildRes.status, 201);
    const job = (await buildRes.json()) as { versionCode: number; status: string };
    assert.equal(job.versionCode, 6);
    assert.equal(job.status, 'queued');
  });
});
