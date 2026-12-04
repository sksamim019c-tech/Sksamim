import { INITIAL_ADMIN_STATE, isPermanentPlan } from '../data/initialAdminState';
import type {
  AdminDashboardState,
  ApkBuildJob,
  AppUserRecord,
  LicensePlan,
  SubscriptionHistoryEntry,
  SubscriptionStatus,
} from '../types/admin';
import { getActiveApiBase, getInMemoryAuthToken, isRemoteBackendActive } from './authService';

const STORAGE_KEY = 'darkmask.superadmin.state.v1';

export interface SubscriptionMutationPayload {
  action:
    | 'assign'
    | 'extend'
    | 'reduce'
    | 'renew'
    | 'activate'
    | 'deactivate'
    | 'set_expiry'
    | 'make_permanent';
  plan?: LicensePlan;
  days?: number | null;
  expiresAt?: string | null;
  note?: string;
}

export function getConfiguredApiBase(): string {
  const explicit = getActiveApiBase();
  if (explicit) return explicit;
  return isRemoteBackendActive() ? 'Same-Origin SQLite API' : '';
}

export async function loadAdminState(): Promise<{ state: AdminDashboardState; source: 'remote_api' | 'local_store' }> {
  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const res = await fetch(`${apiBase}/api/admin/state`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Backend responded with HTTP ${res.status}`);
    }
    const remoteState = (await res.json()) as AdminDashboardState;
    return { state: remoteState, source: 'remote_api' };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AdminDashboardState>;
      return {
        state: {
          ...INITIAL_ADMIN_STATE,
          ...parsed,
          subscriptionHistory: parsed.subscriptionHistory || INITIAL_ADMIN_STATE.subscriptionHistory || [],
          maintenance: { ...INITIAL_ADMIN_STATE.maintenance, ...(parsed.maintenance || {}) },
          theme: { ...INITIAL_ADMIN_STATE.theme, ...(parsed.theme || {}) },
          remoteSettings: { ...INITIAL_ADMIN_STATE.remoteSettings, ...(parsed.remoteSettings || {}) },
          security: { ...INITIAL_ADMIN_STATE.security, ...(parsed.security || {}) },
        },
        source: 'local_store',
      };
    }
  } catch {
    /* ignore storage parse errors */
  }
  return { state: structuredClone(INITIAL_ADMIN_STATE), source: 'local_store' };
}

export async function saveAdminState(next: AdminDashboardState): Promise<'remote_api' | 'local_store'> {
  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const res = await fetch(`${apiBase}/api/admin/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(next),
    });
    if (!res.ok) {
      throw new Error(`Failed to persist to backend (HTTP ${res.status})`);
    }
    return 'remote_api';
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return 'local_store';
}

export function planDurationDays(plan: LicensePlan, customDays?: number | null): number | null {
  switch (plan) {
    case '1d':
      return 1;
    case '3d':
      return 3;
    case '7d':
      return 7;
    case '15d':
      return 15;
    case '30d':
      return 30;
    case 'permanent':
    case 'lifetime':
      return null;
    case 'custom': {
      const parsed = Math.floor(Number(customDays));
      return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
    }
  }
}

export function planDurationHours(plan: LicensePlan, customDays?: number | null): number | null {
  const days = planDurationDays(plan, customDays);
  return days === null ? null : days * 24;
}

export function defaultPriceForPlan(plan: LicensePlan, customDays?: number | null): string {
  switch (plan) {
    case '1d':
      return '₹49';
    case '3d':
      return '₹99';
    case '7d':
      return '₹199';
    case '15d':
      return '₹299';
    case '30d':
      return '₹499';
    case 'permanent':
    case 'lifetime':
      return '₹2,499';
    case 'custom': {
      const d = planDurationDays('custom', customDays) || 1;
      return `₹${Math.max(49, d * 20)}`;
    }
  }
}

export function generateLicenseKeyCode(plan: LicensePlan, prefix = 'DMASK', customDays?: number | null): string {
  const planTag =
    plan === 'permanent'
      ? 'PERM'
      : plan === 'lifetime'
        ? 'LIFE'
        : plan === 'custom'
          ? `${planDurationDays('custom', customDays) || 1}D`
          : plan.toUpperCase();
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `${prefix.trim().toUpperCase() || 'DMASK'}-${planTag}-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

export async function mutateUserSubscriptionApi(
  userId: string,
  payload: SubscriptionMutationPayload,
  currentState: AdminDashboardState,
  actorName = 'SK Sefa Official',
): Promise<AdminDashboardState> {
  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const res = await fetch(`${apiBase}/api/admin/users/${encodeURIComponent(userId)}/subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as { state?: AdminDashboardState; error?: string };
    if (!res.ok || !data.state) {
      throw new Error(data.error || `Subscription update failed (HTTP ${res.status})`);
    }
    return data.state;
  }

  const user = currentState.users.find((u) => u.id === userId);
  if (!user) throw new Error('User not found.');

  const now = new Date();
  const nowIso = now.toISOString();
  const prevExpiresAt = user.subscriptionExpiresAt ?? null;
  let nextPlan: LicensePlan = payload.plan || user.plan;
  let nextDays: number | null = user.customDays ?? planDurationDays(user.plan);
  let nextStart = user.subscriptionStartAt || user.joinedAt || nowIso;
  let nextExpiresAt: string | null = prevExpiresAt;
  let nextSubStatus: SubscriptionStatus = user.subscriptionStatus || 'active';
  let nextAccountStatus: AppUserRecord['status'] = user.status;
  let historyAction: SubscriptionHistoryEntry['action'] = 'assigned';
  let auditSummary = '';

  if (payload.action === 'assign' || payload.action === 'renew') {
    nextPlan = payload.plan || (payload.days ? 'custom' : user.plan);
    if (isPermanentPlan(nextPlan)) {
      nextPlan = 'permanent';
      nextDays = null;
      nextStart = nowIso;
      nextExpiresAt = null;
      nextSubStatus = 'permanent';
      nextAccountStatus = 'active';
      historyAction = payload.action === 'renew' ? 'renewed' : 'permanent';
      auditSummary = `${payload.action === 'renew' ? 'Renewed' : 'Assigned'} permanent subscription`;
    } else {
      const days =
        payload.days !== undefined && payload.days !== null
          ? Math.floor(Number(payload.days))
          : planDurationDays(nextPlan, user.customDays) || 30;
      if (!Number.isFinite(days) || days < 1) throw new Error('Enter a valid positive number of days.');
      nextDays = days;
      if (payload.days !== undefined && payload.days !== null && !['1d', '3d', '15d', '30d'].includes(nextPlan)) {
        nextPlan = 'custom';
      }
      nextStart = nowIso;
      nextExpiresAt = new Date(now.getTime() + days * 24 * 3600 * 1000).toISOString();
      nextSubStatus = 'active';
      nextAccountStatus = 'active';
      historyAction = payload.action === 'renew' ? 'renewed' : 'assigned';
      auditSummary = `${payload.action === 'renew' ? 'Renewed' : 'Assigned'} ${days}-day subscription`;
    }
  } else if (payload.action === 'make_permanent') {
    nextPlan = 'permanent';
    nextDays = null;
    nextExpiresAt = null;
    nextSubStatus = 'permanent';
    nextAccountStatus = 'active';
    historyAction = 'permanent';
    auditSummary = 'Assigned permanent subscription';
  } else if (payload.action === 'extend') {
    const addDays = Math.floor(Number(payload.days));
    if (!Number.isFinite(addDays) || addDays < 1) throw new Error('Enter valid days to extend.');
    if (isPermanentPlan(user.plan)) {
      nextSubStatus = 'permanent';
      nextExpiresAt = null;
      historyAction = 'extended';
      auditSummary = 'Confirmed permanent subscription';
    } else {
      const baseMs = prevExpiresAt ? Math.max(now.getTime(), new Date(prevExpiresAt).getTime()) : now.getTime();
      nextExpiresAt = new Date(baseMs + addDays * 24 * 3600 * 1000).toISOString();
      nextDays = (nextDays || 0) + addDays;
      nextSubStatus = 'active';
      nextAccountStatus = 'active';
      historyAction = 'extended';
      auditSummary = `Extended subscription by ${addDays} day(s)`;
    }
  } else if (payload.action === 'reduce') {
    const subDays = Math.floor(Number(payload.days));
    if (!Number.isFinite(subDays) || subDays < 1) throw new Error('Enter valid days to reduce.');
    const baseMs = prevExpiresAt ? new Date(prevExpiresAt).getTime() : now.getTime();
    const reducedMs = baseMs - subDays * 24 * 3600 * 1000;
    nextExpiresAt = new Date(reducedMs).toISOString();
    nextDays = Math.max(0, (nextDays || 1) - subDays);
    if (isPermanentPlan(user.plan)) nextPlan = 'custom';
    nextSubStatus = reducedMs <= now.getTime() ? 'expired' : 'active';
    historyAction = 'reduced';
    auditSummary = `Reduced subscription by ${subDays} day(s)`;
  } else if (payload.action === 'activate') {
    const isPerm = isPermanentPlan(user.plan);
    if (!isPerm && (!prevExpiresAt || new Date(prevExpiresAt).getTime() <= now.getTime())) {
      const fallbackDays = nextDays || planDurationDays(user.plan) || 30;
      nextExpiresAt = new Date(now.getTime() + fallbackDays * 24 * 3600 * 1000).toISOString();
      nextDays = fallbackDays;
    }
    nextSubStatus = isPerm ? 'permanent' : 'active';
    nextAccountStatus = 'active';
    historyAction = 'activated';
    auditSummary = 'Activated subscription';
  } else if (payload.action === 'deactivate') {
    nextSubStatus = 'inactive';
    historyAction = 'deactivated';
    auditSummary = 'Cancelled / deactivated subscription';
  } else if (payload.action === 'set_expiry') {
    const parsed = payload.expiresAt ? new Date(payload.expiresAt) : new Date(NaN);
    if (Number.isNaN(parsed.getTime())) throw new Error('Enter a valid expiry date.');
    nextExpiresAt = parsed.toISOString();
    nextDays = Math.max(0, Math.ceil((parsed.getTime() - now.getTime()) / (24 * 3600 * 1000)));
    if (isPermanentPlan(user.plan)) nextPlan = 'custom';
    nextSubStatus = parsed.getTime() <= now.getTime() ? 'expired' : 'active';
    historyAction = 'expiry_edited';
    auditSummary = `Manually set expiry date to ${nextExpiresAt.slice(0, 10)}`;
  }

  const nextState: AdminDashboardState = {
    ...currentState,
    users: currentState.users.map((u) =>
      u.id === userId
        ? {
            ...u,
            plan: nextPlan,
            customDays: nextDays,
            subscriptionStatus: nextSubStatus,
            subscriptionStartAt: nextStart,
            subscriptionExpiresAt: nextExpiresAt,
            status: nextAccountStatus,
            blockReason: nextAccountStatus === 'active' ? '' : u.blockReason,
          }
        : u,
    ),
    licenses: currentState.licenses.map((l) =>
      user.licenseKey && l.keyCode.toUpperCase() === user.licenseKey.toUpperCase()
        ? {
            ...l,
            plan: nextPlan,
            durationDays: nextDays,
            durationHours: nextDays === null ? null : nextDays * 24,
            status:
              nextSubStatus === 'inactive'
                ? 'revoked'
                : nextSubStatus === 'expired'
                  ? 'expired'
                  : 'active',
            activatedAt: l.activatedAt || nextStart,
            expiresAt: nextExpiresAt,
          }
        : l,
    ),
    subscriptionHistory: [
      {
        id: `subh-${Date.now().toString(36)}`,
        userId,
        licenseKey: user.licenseKey,
        action: historyAction,
        plan: nextPlan,
        durationDays: nextDays,
        previousExpiresAt: prevExpiresAt,
        newExpiresAt: nextExpiresAt,
        actor: actorName,
        note: payload.note?.trim() || auditSummary,
        timestamp: nowIso,
      },
      ...(currentState.subscriptionHistory || []),
    ].slice(0, 200),
    auditLogs: [
      {
        id: `log-${Date.now().toString(36)}`,
        actor: actorName,
        action: auditSummary,
        target: `${user.displayName} (${user.id})`,
        timestamp: nowIso,
      },
      ...currentState.auditLogs,
    ].slice(0, 150),
  };

  await saveAdminState(nextState);
  return nextState;
}

export async function updateUserAccountStatusApi(
  userId: string,
  status: AppUserRecord['status'],
  blockReason: string,
  currentState: AdminDashboardState,
  actorName = 'SK Sefa Official',
): Promise<AdminDashboardState> {
  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const res = await fetch(`${apiBase}/api/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ status, blockReason }),
    });
    const data = (await res.json().catch(() => ({}))) as { state?: AdminDashboardState; error?: string };
    if (!res.ok || !data.state) {
      throw new Error(data.error || `Account status update failed (HTTP ${res.status})`);
    }
    return data.state;
  }

  const user = currentState.users.find((u) => u.id === userId);
  if (!user) throw new Error('User not found.');

  const reason =
    status === 'blocked'
      ? blockReason.trim() || `Blocked by Super Admin ${actorName}`
      : status === 'inactive'
        ? blockReason.trim() || 'Deactivated by Super Admin'
        : '';

  const actionLabel =
    status === 'blocked'
      ? 'Blocked user'
      : user.status === 'blocked' && status === 'active'
        ? 'Unblocked user'
        : status === 'active'
          ? 'Activated account'
          : 'Deactivated account';

  const nextState: AdminDashboardState = {
    ...currentState,
    users: currentState.users.map((u) =>
      u.id === userId ? { ...u, status, blockReason: reason } : u,
    ),
    auditLogs: [
      {
        id: `log-${Date.now().toString(36)}`,
        actor: actorName,
        action: actionLabel,
        target: `${user.displayName} (${user.id})`,
        timestamp: new Date().toISOString(),
      },
      ...currentState.auditLogs,
    ].slice(0, 150),
  };

  await saveAdminState(nextState);
  return nextState;
}

export async function downloadWebsiteArchive(kind: 'netlify' | 'source'): Promise<string> {
  const fileName =
    kind === 'netlify' ? 'super-admin-web-netlify-drop.zip' : 'super-admin-web-complete.zip';

  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const endpoint =
      kind === 'netlify' ? '/api/admin/download/netlify-zip' : '/api/admin/download/source-zip';
    const res = await fetch(`${apiBase}${endpoint}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Download failed (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return fileName;
  }

  // Fallback for preview environments where static zips are hosted next to super-admin-web
  const candidates = [`/super-admin-web/${fileName}`, `./${fileName}`];
  for (const candidateUrl of candidates) {
    try {
      const probe = await fetch(candidateUrl, { method: 'HEAD' });
      const contentType = probe.headers.get('content-type') || '';
      if (probe.ok && !contentType.includes('text/html')) {
        const a = document.createElement('a');
        a.href = candidateUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return fileName;
      }
    } catch {
      /* continue */
    }
  }
  throw new Error(
    'Direct ZIP generation requires the full-stack Node server (npm start inside super-admin-web) or the hosted preview files.',
  );
}

export async function triggerRemoteApkBuild(jobInput: {
  versionCode: number;
  versionName: string;
  channel: 'release' | 'beta';
  enableOtaUpdater: boolean;
  enableLicenseGate: boolean;
  backendBaseUrl: string;
  releaseNotes: string;
}): Promise<ApkBuildJob> {
  if (isRemoteBackendActive()) {
    const apiBase = getActiveApiBase();
    const token = getInMemoryAuthToken();
    const res = await fetch(`${apiBase}/api/admin/builds/trigger`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(jobInput),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Build dispatch failed (HTTP ${res.status})`);
    }
    return (await res.json()) as ApkBuildJob;
  }

  return {
    id: `job-${Date.now().toString(36)}`,
    ...jobInput,
    status: 'queued',
    progressStep: 'Prepared workflow_dispatch payload (connect backend + GitHub PAT to execute on GitHub Actions)',
    artifactName: 'DARK-MYRAA.apk',
    sha256: 'pending-cloud-build',
    triggeredAt: new Date().toISOString(),
    completedAt: null,
  };
}

export function buildApkBootstrapPreview(state: AdminDashboardState) {
  const latestApk = state.apkReleases.find((r) => r.status === 'published') || state.apkReleases[0] || null;
  const activeOta = state.otaBundles.find((b) => b.status === 'active') || null;
  const activeAnnouncements = state.announcements.filter((a) => a.active);

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    maintenance: {
      enabled: state.maintenance.enabled,
      title: state.maintenance.title,
      message: state.maintenance.message,
      allowBypassForOwnerDevices: state.maintenance.allowBypassForOwnerDevices,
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
          apkDownloadUrl: latestApk.apkDownloadUrl,
          sha256: latestApk.sha256,
          releaseNotes: latestApk.releaseNotes,
        }
      : null,
    announcements: activeAnnouncements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      severity: a.severity,
      audience: a.audience,
      actionLabel: a.actionLabel,
      actionUrl: a.actionUrl,
    })),
  };
}

export function resetLocalAdminState(): AdminDashboardState {
  window.localStorage.removeItem(STORAGE_KEY);
  return structuredClone(INITIAL_ADMIN_STATE);
}
