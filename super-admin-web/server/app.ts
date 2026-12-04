import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AdminDashboardState, ApkBuildJob, AppUserRecord } from '../src/types/admin.ts';
import { SuperAdminDatabase, type SubscriptionMutationRequest } from './db.ts';
import {
  SlidingWindowLimiter,
  loadOrCreateServerSecret,
  signHmacToken,
  verifyHmacToken,
  verifyTotpCode,
  type OfflineGracePayload,
  type TokenPayload,
} from './security.ts';
import { buildZipBuffer, collectDirectoryEntries } from './zipBuilder.ts';

export interface AdminServerOptions {
  dbPath: string;
  dataDir: string;
  distDir?: string;
  projectDir?: string;
  ownerName?: string;
  ownerEmail?: string;
  totpSecret?: string;
  githubPat?: string;
  allowedOrigin?: string;
  autoSeedDefaultOwner?: boolean;
}

export interface AdminServerInstance {
  server: http.Server;
  db: SuperAdminDatabase;
  listen: (port?: number, host?: string) => Promise<{ port: number; url: string }>;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  allowedOrigin: string,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  });
  res.end(payload);
}

function sendZip(
  res: http.ServerResponse,
  filename: string,
  buffer: Buffer,
  allowedOrigin: string,
): void {
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': String(buffer.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  res.end(buffer);
}

async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function getClientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function deterministicRolloutBucket(deviceHash: string): number {
  if (!deviceHash) return 100;
  const hash = crypto.createHash('sha256').update(deviceHash).digest();
  return (hash[0] % 100) + 1;
}

function isMaintenanceCurrentlyActive(state: AdminDashboardState, deviceHash: string): boolean {
  const m = state.maintenance;
  const bypass =
    m.allowBypassForOwnerDevices &&
    Boolean(deviceHash) &&
    m.ownerBypassDeviceIds.includes(deviceHash);
  if (bypass) return false;
  if (m.enabled) return true;

  if (m.scheduledStartAt && m.scheduledEndAt) {
    const now = Date.now();
    const start = new Date(m.scheduledStartAt).getTime();
    const end = new Date(m.scheduledEndAt).getTime();
    if (!Number.isNaN(start) && !Number.isNaN(end) && now >= start && now <= end) {
      return true;
    }
  }
  return false;
}

export function createAdminServer(options: AdminServerOptions): AdminServerInstance {
  const ownerName = (options.ownerName || process.env.OWNER_NAME || process.env.VITE_OWNER_NAME || 'SK Sefa Official').trim();
  const ownerEmail = (
    options.ownerEmail ||
    process.env.OWNER_EMAIL ||
    process.env.VITE_OWNER_EMAIL ||
    'indian8hacker@gmail.com'
  )
    .trim()
    .toLowerCase();
  const allowedOrigin = options.allowedOrigin || process.env.ALLOWED_ORIGIN || '*';
  const totpSecret = (options.totpSecret ?? process.env.ADMIN_TOTP_SECRET ?? '').trim();
  const githubPat = (options.githubPat ?? process.env.GITHUB_PAT ?? '').trim();
  const projectDir = options.projectDir || (options.distDir ? path.resolve(options.distDir, '..') : process.cwd());

  const db = new SuperAdminDatabase(options.dbPath, ownerName, ownerEmail, {
    autoSeedDefaultOwner: options.autoSeedDefaultOwner,
  });
  const jwtSecret = loadOrCreateServerSecret(options.dataDir);
  const authLimiter = new SlidingWindowLimiter(15, 15 * 60 * 1000);
  const clientLimiter = new SlidingWindowLimiter(60, 5 * 60 * 1000);

  const requireOwnerAuth = (req: http.IncomingMessage): TokenPayload | null => {
    const authHeader = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match) return null;
    const payload = verifyHmacToken<TokenPayload>(match[1], jwtSecret);
    if (!payload || payload.role !== 'owner' || payload.sub !== ownerEmail) {
      return null;
    }
    return payload;
  };

  const issueOwnerToken = (sessionMinutes: number): { token: string; expiresAt: string } => {
    const nowSec = Math.floor(Date.now() / 1000);
    const ttlSec = Math.max(5, sessionMinutes || 60) * 60;
    const exp = nowSec + ttlSec;
    const token = signHmacToken<TokenPayload>(
      {
        sub: ownerEmail,
        role: 'owner',
        name: ownerName,
        iat: nowSec,
        exp,
      },
      jwtSecret,
    );
    return { token, expiresAt: new Date(exp * 1000).toISOString() };
  };

  const serveStaticAsset = (urlPath: string, res: http.ServerResponse): boolean => {
    if (!options.distDir || !fs.existsSync(options.distDir)) return false;
    const safeSubPath = path.normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.[/\\])+/, '');
    let candidate = path.join(options.distDir, safeSubPath);
    if (!candidate.startsWith(path.resolve(options.distDir))) return false;

    if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
      candidate = path.join(options.distDir, 'index.html');
    }
    if (!fs.existsSync(candidate)) return false;

    const ext = path.extname(candidate).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    fs.createReadStream(candidate).pipe(res);
    return true;
  };

  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      });
      res.end();
      return;
    }

    try {
      // Health Check
      if (method === 'GET' && pathname === '/api/health') {
        const owner = db.getOwner();
        sendJson(
          res,
          200,
          {
            ok: true,
            service: 'darkmask-super-admin-api',
            database: 'sqlite',
            ownerEmail,
            ownerClaimed: Boolean(owner),
            totpConfigured: Boolean(totpSecret),
            githubActionsConfigured: Boolean(githubPat),
          },
          allowedOrigin,
        );
        return;
      }

      // Auth status
      if (method === 'GET' && pathname === '/api/admin/auth/status') {
        const owner = db.getOwner();
        sendJson(
          res,
          200,
          {
            claimed: Boolean(owner),
            ownerName,
            ownerEmail,
            totpRequired: Boolean(totpSecret),
          },
          allowedOrigin,
        );
        return;
      }

      // Owner one-time claim
      if (method === 'POST' && pathname === '/api/admin/auth/claim') {
        if (!authLimiter.allow(`claim:${getClientIp(req)}`)) {
          sendJson(res, 429, { error: 'Too many authentication attempts. Try again later.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<{ email?: string; passcode?: string }>(req);
        const email = (body.email || '').trim().toLowerCase();
        const passcode = body.passcode || '';
        if (email !== ownerEmail) {
          sendJson(
            res,
            403,
            { error: `Access denied. Only owner email (${ownerEmail}) may claim this Super Admin panel.` },
            allowedOrigin,
          );
          return;
        }
        if (passcode.length < 8) {
          sendJson(res, 400, { error: 'Passcode must be at least 8 characters long.' }, allowedOrigin);
          return;
        }
        try {
          db.claimOwner(passcode);
        } catch (err) {
          if (err instanceof Error && err.message === 'OWNER_ALREADY_CLAIMED') {
            sendJson(res, 409, { error: 'Owner passcode is already claimed. Sign in instead.' }, allowedOrigin);
            return;
          }
          throw err;
        }
        const state = db.getFullState();
        const issued = issueOwnerToken(state.security.sessionTimeoutMinutes);
        sendJson(
          res,
          201,
          {
            token: issued.token,
            expiresAt: issued.expiresAt,
            ownerName,
            ownerEmail,
          },
          allowedOrigin,
        );
        return;
      }

      // Owner login
      if (method === 'POST' && pathname === '/api/admin/auth/login') {
        if (!authLimiter.allow(`login:${getClientIp(req)}`)) {
          sendJson(res, 429, { error: 'Too many login attempts. Wait before trying again.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<{ email?: string; passcode?: string; totpCode?: string }>(req);
        const email = (body.email || '').trim().toLowerCase();
        const passcode = body.passcode || '';
        if (email !== ownerEmail) {
          db.appendAuditLog('Security Gate', 'Rejected unauthorized email login', email || 'blank');
          sendJson(
            res,
            403,
            { error: 'Unauthorized email. Super Admin access is strictly restricted to SK Sefa Official.' },
            allowedOrigin,
          );
          return;
        }
        const owner = db.getOwner();
        if (!owner) {
          sendJson(res, 409, { error: 'Owner access has not been claimed yet.' }, allowedOrigin);
          return;
        }
        if (!db.verifyOwnerPasscode(passcode)) {
          db.appendAuditLog('Security Gate', 'Failed admin password attempt', ownerEmail);
          sendJson(res, 401, { error: 'Invalid admin password.' }, allowedOrigin);
          return;
        }
        if (totpSecret && !verifyTotpCode(totpSecret, body.totpCode || '')) {
          db.appendAuditLog('Security Gate', 'Failed 2FA verification on login', ownerEmail);
          sendJson(res, 401, { error: 'Invalid or missing 2FA authenticator code.' }, allowedOrigin);
          return;
        }

        db.appendAuditLog(ownerName, 'Admin login succeeded', ownerEmail);
        const state = db.getFullState();
        const issued = issueOwnerToken(state.security.sessionTimeoutMinutes);
        sendJson(
          res,
          200,
          {
            token: issued.token,
            expiresAt: issued.expiresAt,
            ownerName,
            ownerEmail,
          },
          allowedOrigin,
        );
        return;
      }

      // Rotate passcode
      if (method === 'POST' && pathname === '/api/admin/auth/rotate-passcode') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Valid owner token required.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<{ currentPasscode?: string; newPasscode?: string }>(req);
        const currentPasscode = body.currentPasscode || '';
        const newPasscode = body.newPasscode || '';
        if (newPasscode.length < 8) {
          sendJson(res, 400, { error: 'New password must be at least 8 characters long.' }, allowedOrigin);
          return;
        }
        try {
          db.rotateOwnerPasscode(currentPasscode, newPasscode);
          sendJson(res, 200, { ok: true }, allowedOrigin);
        } catch (err) {
          if (err instanceof Error && err.message === 'INVALID_CURRENT_PASSCODE') {
            sendJson(res, 401, { error: 'Current password is incorrect.' }, allowedOrigin);
            return;
          }
          throw err;
        }
        return;
      }

      // Admin get state
      if (method === 'GET' && pathname === '/api/admin/state') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        sendJson(res, 200, db.getFullState(), allowedOrigin);
        return;
      }

      // Admin put state
      if (method === 'PUT' && pathname === '/api/admin/state') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<AdminDashboardState>(req);
        if (
          !body ||
          !Array.isArray(body.licenses) ||
          !Array.isArray(body.devices) ||
          !Array.isArray(body.users) ||
          !body.maintenance ||
          !body.theme ||
          !body.remoteSettings
        ) {
          sendJson(res, 400, { error: 'Invalid AdminDashboardState payload.' }, allowedOrigin);
          return;
        }
        db.saveFullState(body);
        sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() }, allowedOrigin);
        return;
      }

      // Dedicated server-validated Subscription Mutation Endpoint
      const subMatch = /^\/api\/admin\/users\/([^/]+)\/subscription$/.exec(pathname);
      if (method === 'POST' && subMatch) {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const userId = decodeURIComponent(subMatch[1]);
        const body = await readJsonBody<SubscriptionMutationRequest>(req);
        try {
          const result = db.mutateUserSubscription(userId, body);
          sendJson(res, 200, { ok: true, ...result }, allowedOrigin);
        } catch (err) {
          if (err instanceof Error) {
            if (err.message === 'USER_NOT_FOUND') {
              sendJson(res, 404, { error: 'User not found.' }, allowedOrigin);
              return;
            }
            if (err.message === 'INVALID_DAYS' || err.message === 'INVALID_EXPIRY') {
              sendJson(res, 400, { error: 'Enter a valid positive duration in days or expiry date.' }, allowedOrigin);
              return;
            }
          }
          throw err;
        }
        return;
      }

      // Dedicated server-validated User Status Endpoint
      const statusMatch = /^\/api\/admin\/users\/([^/]+)\/status$/.exec(pathname);
      if (method === 'POST' && statusMatch) {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const userId = decodeURIComponent(statusMatch[1]);
        const body = await readJsonBody<{ status?: AppUserRecord['status']; blockReason?: string }>(req);
        if (body.status !== 'active' && body.status !== 'inactive' && body.status !== 'blocked') {
          sendJson(res, 400, { error: 'Status must be active, inactive, or blocked.' }, allowedOrigin);
          return;
        }
        try {
          const result = db.setUserAccountStatus(userId, body.status, body.blockReason);
          sendJson(res, 200, { ok: true, ...result }, allowedOrigin);
        } catch (err) {
          if (err instanceof Error && err.message === 'USER_NOT_FOUND') {
            sendJson(res, 404, { error: 'User not found.' }, allowedOrigin);
            return;
          }
          throw err;
        }
        return;
      }

      // Protected Download: Netlify-Ready Production Build ZIP
      if (method === 'GET' && pathname === '/api/admin/download/netlify-zip') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const distFolder = options.distDir || path.join(projectDir, 'dist');
        const entries = collectDirectoryEntries(distFolder);
        if (entries.length === 0) {
          sendJson(res, 404, { error: 'Production dist/ build not found. Run npm run build first.' }, allowedOrigin);
          return;
        }
        const hasRedirects = entries.some((e) => e.archivePath === '_redirects');
        if (!hasRedirects) {
          entries.push({ archivePath: '_redirects', data: Buffer.from('/* /index.html 200\n', 'utf8') });
        }
        const zipBuf = buildZipBuffer(entries);
        db.appendAuditLog(ownerName, 'Downloaded Netlify Drop production ZIP', 'super-admin-web-netlify-drop.zip');
        sendZip(res, 'super-admin-web-netlify-drop.zip', zipBuf, allowedOrigin);
        return;
      }

      // Protected Download: Complete Website Source + Production Build ZIP
      if (method === 'GET' && pathname === '/api/admin/download/source-zip') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const entries = collectDirectoryEntries(projectDir, {
          prefix: 'super-admin-web',
          skipDirs: new Set(['node_modules', '.data', '.git', '__pycache__']),
          skipFiles: new Set([
            'super-admin-web-netlify-drop.zip',
            'super-admin-web-complete.zip',
            'tsconfig.tsbuildinfo',
          ]),
        });
        if (entries.length === 0) {
          sendJson(res, 404, { error: 'Project files not found.' }, allowedOrigin);
          return;
        }
        const zipBuf = buildZipBuffer(entries);
        db.appendAuditLog(ownerName, 'Downloaded complete website ZIP', 'super-admin-web-complete.zip');
        sendZip(res, 'super-admin-web-complete.zip', zipBuf, allowedOrigin);
        return;
      }

      // Admin trigger APK build
      if (method === 'POST' && pathname === '/api/admin/builds/trigger') {
        const auth = requireOwnerAuth(req);
        if (!auth) {
          sendJson(res, 401, { error: 'Unauthorized. Owner authentication required.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<{
          versionCode?: number;
          versionName?: string;
          channel?: 'release' | 'beta';
          enableOtaUpdater?: boolean;
          enableLicenseGate?: boolean;
          backendBaseUrl?: string;
          releaseNotes?: string;
        }>(req);

        const versionCode = Number(body.versionCode);
        const versionName = (body.versionName || '').trim();
        const channel = body.channel === 'beta' ? 'beta' : 'release';
        if (!Number.isInteger(versionCode) || versionCode < 1 || !versionName) {
          sendJson(res, 400, { error: 'Valid integer versionCode and versionName are required.' }, allowedOrigin);
          return;
        }

        const state = db.getFullState();
        const repoSlug = state.security.githubRepoSlug.trim();
        const workflowFile = state.security.githubWorkflowFile.trim() || 'android-build.yml';

        let status: ApkBuildJob['status'] = 'queued';
        let progressStep =
          'Queued in SQL database (set GITHUB_PAT on server to auto-dispatch GitHub Actions workflow)';

        if (githubPat && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repoSlug)) {
          const dispatchRes = await fetch(
            `https://api.github.com/repos/${repoSlug}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
            {
              method: 'POST',
              headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${githubPat}`,
                'Content-Type': 'application/json',
                'User-Agent': 'DarkMaskAI-SuperAdmin',
              },
              body: JSON.stringify({
                ref: 'main',
                inputs: {
                  version_code: String(versionCode),
                  version_name: versionName,
                  channel,
                  enable_ota_updater: String(Boolean(body.enableOtaUpdater)),
                  enable_license_gate: String(Boolean(body.enableLicenseGate)),
                  backend_base_url: (body.backendBaseUrl || '').trim(),
                },
              }),
            },
          );
          if (!dispatchRes.ok) {
            const errText = await dispatchRes.text().catch(() => '');
            sendJson(
              res,
              502,
              { error: `GitHub workflow dispatch failed (HTTP ${dispatchRes.status}): ${errText.slice(0, 200)}` },
              allowedOrigin,
            );
            return;
          }
          status = 'running';
          progressStep = `Dispatched to GitHub Actions (${repoSlug} · ${workflowFile})`;
        }

        const job: ApkBuildJob = {
          id: `job-${Date.now().toString(36)}`,
          versionCode,
          versionName,
          channel,
          enableOtaUpdater: Boolean(body.enableOtaUpdater),
          enableLicenseGate: Boolean(body.enableLicenseGate),
          backendBaseUrl: (body.backendBaseUrl || '').trim(),
          releaseNotes: (body.releaseNotes || '').trim(),
          status,
          progressStep,
          artifactName: 'DARK-MYRAA.apk',
          sha256: 'pending-cloud-build',
          triggeredAt: new Date().toISOString(),
          completedAt: null,
        };
        db.insertBuildJob(job);
        sendJson(res, 201, job, allowedOrigin);
        return;
      }

      // Public APK Client Bootstrap
      if (method === 'GET' && pathname === '/api/v1/client/bootstrap') {
        const versionCode = Number(parsedUrl.searchParams.get('versionCode') || 0);
        const deviceHash = (parsedUrl.searchParams.get('deviceHash') || '').trim();
        const keyCode = (parsedUrl.searchParams.get('keyCode') || '').trim().toUpperCase();

        const state = db.getFullState();
        const maintenanceActive = isMaintenanceCurrentlyActive(state, deviceHash);
        const bucket = deterministicRolloutBucket(deviceHash);

        const activeOta =
          state.otaBundles.find(
            (b) =>
              b.status === 'active' &&
              (versionCode === 0 || b.minNativeVersionCode <= versionCode) &&
              bucket <= b.rolloutPercent,
          ) || null;

        const latestApk =
          state.apkReleases.find((r) => r.status === 'published' && r.channel === 'release') ||
          state.apkReleases.find((r) => r.status === 'published') ||
          null;

        const hasActiveLicense = Boolean(
          keyCode &&
            state.licenses.some(
              (l) =>
                l.keyCode.toUpperCase() === keyCode &&
                l.status === 'active' &&
                (!deviceHash || l.boundDeviceHash === deviceHash),
            ),
        );

        const isOutdatedApk = Boolean(latestApk && versionCode > 0 && versionCode < latestApk.versionCode);
        const announcements = state.announcements
          .filter((a) => {
            if (!a.active) return false;
            if (a.audience === 'active_license') return hasActiveLicense;
            if (a.audience === 'outdated_apk') return isOutdatedApk;
            return true;
          })
          .map((a) => ({
            id: a.id,
            title: a.title,
            body: a.body,
            severity: a.severity,
            audience: a.audience,
            actionLabel: a.actionLabel,
            actionUrl: /^https?:\/\//i.test(a.actionUrl.trim()) ? a.actionUrl.trim() : '',
          }));

        sendJson(
          res,
          200,
          {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            maintenance: {
              enabled: maintenanceActive,
              title: state.maintenance.title,
              message: state.maintenance.message,
              scheduledStartAt: state.maintenance.scheduledStartAt,
              scheduledEndAt: state.maintenance.scheduledEndAt,
            },
            theme: {
              forceRemoteTheme: state.theme.forceRemoteTheme,
              themeMode: state.theme.themeMode,
              preset: state.theme.preset,
              useCustomPalette: state.theme.useCustomPalette,
              palette: {
                backgroundHex: state.theme.backgroundHex,
                surfaceHex: state.theme.surfaceHex,
                accentHex: state.theme.accentHex,
                coreGlowHex: state.theme.coreGlowHex,
                statusBarHex: state.theme.statusBarHex,
                navigationBarHex: state.theme.navigationBarHex,
              },
              backgroundStyle: state.theme.backgroundStyle,
            },
            remoteSettings: state.remoteSettings,
            otaBundle: activeOta
              ? {
                  bundleVersion: activeOta.bundleVersion,
                  minNativeVersionCode: activeOta.minNativeVersionCode,
                  sha256: activeOta.sha256,
                  downloadUrl: activeOta.downloadUrl,
                  rolloutPercent: activeOta.rolloutPercent,
                }
              : null,
            apkVersion: latestApk
              ? {
                  versionCode: latestApk.versionCode,
                  versionName: latestApk.versionName,
                  mandatoryUpdate: latestApk.mandatoryUpdate,
                  minSupportedVersionCode: latestApk.minSupportedVersionCode,
                  updateRequired:
                    versionCode > 0 &&
                    latestApk.versionCode > versionCode &&
                    (latestApk.mandatoryUpdate || versionCode < latestApk.minSupportedVersionCode),
                  apkDownloadUrl: latestApk.apkDownloadUrl,
                  sha256: latestApk.sha256,
                  releaseNotes: latestApk.releaseNotes,
                }
              : null,
            announcements,
          },
          allowedOrigin,
        );
        return;
      }

      // Public APK Client License Activation (1-Device-Per-Key Atomic Lock)
      if (method === 'POST' && pathname === '/api/v1/client/activate') {
        if (!clientLimiter.allow(`activate:${getClientIp(req)}`)) {
          sendJson(res, 429, { error: 'Too many activation requests. Slow down.' }, allowedOrigin);
          return;
        }
        const body = await readJsonBody<{
          keyCode?: string;
          deviceHash?: string;
          deviceModel?: string;
          androidVersion?: string;
          appVersionName?: string;
          appVersionCode?: number;
        }>(req);

        const outcome = db.activateLicenseAtomic({
          keyCode: body.keyCode || '',
          deviceHash: body.deviceHash || '',
          deviceModel: body.deviceModel || 'Android Device',
          androidVersion: body.androidVersion || 'Android',
          appVersionName: body.appVersionName || '1.0.0',
          appVersionCode: Number(body.appVersionCode) || 1,
        });

        if (!outcome.ok || !outcome.license) {
          sendJson(res, outcome.statusCode, { error: outcome.error || 'Activation rejected.' }, allowedOrigin);
          return;
        }

        const state = db.getFullState();
        const graceHours = Math.max(0, state.remoteSettings.offlineGraceHours || 0);
        const graceUntil = new Date(Date.now() + graceHours * 3600 * 1000).toISOString();
        const offlineGraceToken =
          graceHours > 0
            ? signHmacToken<OfflineGracePayload & { exp: number }>(
                {
                  typ: 'offline_grace',
                  keyCode: outcome.license.keyCode,
                  deviceHash: outcome.license.boundDeviceHash || '',
                  plan: outcome.license.plan,
                  expiresAt: outcome.license.expiresAt,
                  graceUntil,
                  exp: Math.floor(Date.now() / 1000) + graceHours * 3600,
                },
                jwtSecret,
              )
            : null;

        sendJson(
          res,
          200,
          {
            activated: true,
            keyCode: outcome.license.keyCode,
            plan: outcome.license.plan,
            status: outcome.license.status,
            boundDeviceHash: outcome.license.boundDeviceHash,
            activatedAt: outcome.license.activatedAt,
            expiresAt: outcome.license.expiresAt,
            offlineGraceHours: graceHours,
            offlineGraceToken,
          },
          allowedOrigin,
        );
        return;
      }

      // Public APK Client License Heartbeat Verification
      if (method === 'POST' && pathname === '/api/v1/client/verify') {
        const body = await readJsonBody<{ keyCode?: string; deviceHash?: string }>(req);
        const cleanKey = (body.keyCode || '').trim().toUpperCase();
        const cleanDeviceHash = (body.deviceHash || '').trim();
        if (!cleanKey || !cleanDeviceHash) {
          sendJson(res, 400, { valid: false, error: 'keyCode and deviceHash are required.' }, allowedOrigin);
          return;
        }

        const state = db.getFullState();
        const lic = state.licenses.find((l) => l.keyCode.toUpperCase() === cleanKey);
        if (!lic) {
          sendJson(res, 404, { valid: false, error: 'License key not found.' }, allowedOrigin);
          return;
        }
        if (lic.status !== 'active') {
          sendJson(res, 403, { valid: false, status: lic.status, error: `License is ${lic.status}.` }, allowedOrigin);
          return;
        }
        if (lic.boundDeviceHash !== cleanDeviceHash) {
          sendJson(res, 403, { valid: false, error: 'Device fingerprint mismatch.' }, allowedOrigin);
          return;
        }
        const dev = state.devices.find((d) => d.deviceHash === cleanDeviceHash && d.licenseKey === lic.keyCode);
        if (dev && dev.status === 'blocked') {
          sendJson(res, 403, { valid: false, error: 'Device blocked by Super Admin.' }, allowedOrigin);
          return;
        }
        const user = lic.assignedUserId ? state.users.find((u) => u.id === lic.assignedUserId) : null;
        if (user && user.status === 'blocked') {
          sendJson(res, 403, { valid: false, error: user.blockReason || 'User account blocked.' }, allowedOrigin);
          return;
        }

        const graceHours = Math.max(0, state.remoteSettings.offlineGraceHours || 0);
        const graceUntil = new Date(Date.now() + graceHours * 3600 * 1000).toISOString();
        const offlineGraceToken =
          graceHours > 0
            ? signHmacToken<OfflineGracePayload & { exp: number }>(
                {
                  typ: 'offline_grace',
                  keyCode: lic.keyCode,
                  deviceHash: cleanDeviceHash,
                  plan: lic.plan,
                  expiresAt: lic.expiresAt,
                  graceUntil,
                  exp: Math.floor(Date.now() / 1000) + graceHours * 3600,
                },
                jwtSecret,
              )
            : null;

        sendJson(
          res,
          200,
          {
            valid: true,
            plan: lic.plan,
            expiresAt: lic.expiresAt,
            maintenanceActive: isMaintenanceCurrentlyActive(state, cleanDeviceHash),
            offlineGraceHours: graceHours,
            offlineGraceToken,
          },
          allowedOrigin,
        );
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` }, allowedOrigin);
        return;
      }

      if (serveStaticAsset(pathname, res)) {
        return;
      }

      sendJson(
        res,
        200,
        {
          service: 'DARK MASK AI Super Admin API',
          status: 'running',
          note: 'Run npm run build to serve the production frontend UI from dist/.',
        },
        allowedOrigin,
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'Request payload exceeds 2 MB limit.' }, allowedOrigin);
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_JSON') {
        sendJson(res, 400, { error: 'Malformed JSON body.' }, allowedOrigin);
        return;
      }
      console.error('[super-admin-api] Unhandled error:', err);
      sendJson(res, 500, { error: 'Internal server error.' }, allowedOrigin);
    }
  });

  return {
    server,
    db,
    listen: (port = 4100, host = '0.0.0.0') =>
      new Promise((resolve) => {
        server.listen(port, host, () => {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve({ port: boundPort, url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${boundPort}` });
        });
      }),
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => {
          db.close();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
