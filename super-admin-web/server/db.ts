import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AdminDashboardState,
  AnnouncementRecord,
  ApkBuildJob,
  ApkVersionRelease,
  AppUserRecord,
  AuditLogEntry,
  DeviceBindingRecord,
  LicenseKeyRecord,
  LicensePlan,
  OtaBundleRelease,
  SubscriptionHistoryEntry,
  SubscriptionStatus,
} from '../src/types/admin.ts';
import { buildDefaultSeedState } from './seedState.ts';
import { hashPasscodeScrypt, verifyPasscodeScrypt } from './security.ts';

// Pre-hashed initial temporary owner credential (salted scrypt; never store plaintext password in source)
const DEFAULT_OWNER_BOOTSTRAP_HASH =
  '03122d69400e1521558c3cf7a3208b5e:0a115c8eb3c388efc4bfb01327044d1c6157833f0e2453832e7eb87d1f670e3ae05383bd7bbb4ca3ac4e1feb9839d3051b2cef0cb9123b7ea9f93f4957aa2a5b';

export interface OwnerRecord {
  email: string;
  displayName: string;
  passcodeHash: string;
  claimedAt: string;
  updatedAt: string;
}

export interface ActivationRequest {
  keyCode: string;
  deviceHash: string;
  deviceModel: string;
  androidVersion: string;
  appVersionName: string;
  appVersionCode: number;
}

export interface ActivationOutcome {
  ok: boolean;
  statusCode: number;
  error?: string;
  license?: LicenseKeyRecord;
  device?: DeviceBindingRecord;
}

export interface SubscriptionMutationRequest {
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

export function resolvePlanDays(plan: LicensePlan, customDays?: number | null): number | null {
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

export class SuperAdminDatabase {
  private readonly db: DatabaseSync;
  private readonly ownerName: string;
  private readonly ownerEmail: string;

  constructor(
    dbPath: string,
    ownerName: string,
    ownerEmail: string,
    options?: { autoSeedDefaultOwner?: boolean },
  ) {
    this.ownerName = ownerName;
    this.ownerEmail = ownerEmail.trim().toLowerCase();
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedIfEmpty(options?.autoSeedDefaultOwner !== false);
  }

  close(): void {
    this.db.close();
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS admin_owners (
        email TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        passcode_hash TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        contact TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        block_reason TEXT NOT NULL DEFAULT '',
        license_key TEXT NOT NULL DEFAULT '',
        plan TEXT NOT NULL DEFAULT '30d',
        custom_days INTEGER,
        subscription_status TEXT NOT NULL DEFAULT 'active',
        subscription_start_at TEXT,
        subscription_expires_at TEXT,
        device_model TEXT NOT NULL DEFAULT 'Pending activation',
        app_version TEXT NOT NULL DEFAULT '1.0.0-rc.5',
        joined_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS licenses (
        id TEXT PRIMARY KEY,
        key_code TEXT UNIQUE NOT NULL,
        plan TEXT NOT NULL,
        duration_days INTEGER,
        duration_hours INTEGER,
        price_label TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'unused',
        assigned_user_id TEXT,
        customer_label TEXT NOT NULL DEFAULT 'Unassigned Stock',
        bound_device_hash TEXT,
        bound_device_model TEXT,
        created_at TEXT NOT NULL,
        activated_at TEXT,
        expires_at TEXT,
        notes TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS subscription_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        license_key TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        plan TEXT NOT NULL,
        duration_days INTEGER,
        previous_expires_at TEXT,
        new_expires_at TEXT,
        actor TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        timestamp TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS device_bindings (
        id TEXT PRIMARY KEY,
        device_hash TEXT NOT NULL,
        device_model TEXT NOT NULL,
        android_version TEXT NOT NULL,
        app_version_name TEXT NOT NULL,
        app_version_code INTEGER NOT NULL,
        license_key TEXT NOT NULL,
        user_label TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'bound',
        first_bound_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        blocked_attempt_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS remote_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        maintenance_json TEXT NOT NULL,
        theme_json TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        security_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ota_bundles (
        id TEXT PRIMARY KEY,
        bundle_version TEXT NOT NULL,
        min_native_version_code INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        bundle_size_kb INTEGER NOT NULL DEFAULT 0,
        rollout_percent INTEGER NOT NULL DEFAULT 100,
        status TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        download_url TEXT NOT NULL,
        published_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS apk_build_jobs (
        id TEXT PRIMARY KEY,
        version_code INTEGER NOT NULL,
        version_name TEXT NOT NULL,
        channel TEXT NOT NULL,
        enable_ota_updater INTEGER NOT NULL DEFAULT 1,
        enable_license_gate INTEGER NOT NULL DEFAULT 1,
        backend_base_url TEXT NOT NULL DEFAULT '',
        release_notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        progress_step TEXT NOT NULL DEFAULT '',
        artifact_name TEXT NOT NULL DEFAULT 'DARK-MYRAA.apk',
        sha256 TEXT NOT NULL DEFAULT '',
        triggered_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS apk_releases (
        id TEXT PRIMARY KEY,
        version_code INTEGER NOT NULL,
        version_name TEXT NOT NULL,
        channel TEXT NOT NULL,
        mandatory_update INTEGER NOT NULL DEFAULT 0,
        min_supported_version_code INTEGER NOT NULL,
        apk_download_url TEXT NOT NULL,
        sha256 TEXT NOT NULL DEFAULT '',
        size_mb REAL NOT NULL DEFAULT 0,
        release_notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        published_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS announcements (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        severity TEXT NOT NULL,
        audience TEXT NOT NULL,
        action_label TEXT NOT NULL DEFAULT '',
        action_url TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
    `);

    // Upgrade existing DB files safely if created with older schema
    this.ensureColumn('app_users', 'email', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('app_users', 'custom_days', 'INTEGER');
    this.ensureColumn('app_users', 'subscription_status', "TEXT NOT NULL DEFAULT 'active'");
    this.ensureColumn('app_users', 'subscription_start_at', 'TEXT');
    this.ensureColumn('app_users', 'subscription_expires_at', 'TEXT');
    this.ensureColumn('licenses', 'duration_days', 'INTEGER');
  }

  private seedIfEmpty(autoSeedDefaultOwner: boolean): void {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM remote_config').get() as { cnt: number };
    if (row.cnt === 0) {
      const seed = buildDefaultSeedState(this.ownerName, this.ownerEmail);
      this.saveFullState(seed);
    }

    if (autoSeedDefaultOwner && !this.getOwner()) {
      const now = new Date().toISOString();
      const envInitial = (process.env.ADMIN_INITIAL_PASSWORD || '').trim();
      const passcodeHash = envInitial ? hashPasscodeScrypt(envInitial) : DEFAULT_OWNER_BOOTSTRAP_HASH;
      this.db
        .prepare(
          'INSERT INTO admin_owners (email, display_name, passcode_hash, claimed_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(this.ownerEmail, this.ownerName, passcodeHash, now, now);
    }
  }

  getOwner(): OwnerRecord | null {
    const row = this.db
      .prepare('SELECT email, display_name, passcode_hash, claimed_at, updated_at FROM admin_owners WHERE email = ?')
      .get(this.ownerEmail) as
      | { email: string; display_name: string; passcode_hash: string; claimed_at: string; updated_at: string }
      | undefined;
    if (!row) return null;
    return {
      email: row.email,
      displayName: row.display_name,
      passcodeHash: row.passcode_hash,
      claimedAt: row.claimed_at,
      updatedAt: row.updated_at,
    };
  }

  claimOwner(passcode: string): OwnerRecord {
    const existing = this.getOwner();
    if (existing) {
      throw new Error('OWNER_ALREADY_CLAIMED');
    }
    const now = new Date().toISOString();
    const passcodeHash = hashPasscodeScrypt(passcode);
    this.db
      .prepare(
        'INSERT INTO admin_owners (email, display_name, passcode_hash, claimed_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(this.ownerEmail, this.ownerName, passcodeHash, now, now);
    this.appendAuditLog(this.ownerName, 'Claimed Super Admin owner credentials', this.ownerEmail);
    return {
      email: this.ownerEmail,
      displayName: this.ownerName,
      passcodeHash,
      claimedAt: now,
      updatedAt: now,
    };
  }

  verifyOwnerPasscode(passcode: string): boolean {
    const owner = this.getOwner();
    if (!owner) return false;
    return verifyPasscodeScrypt(passcode, owner.passcodeHash);
  }

  rotateOwnerPasscode(currentPasscode: string, newPasscode: string): void {
    const owner = this.getOwner();
    if (!owner) throw new Error('OWNER_NOT_CLAIMED');
    if (!verifyPasscodeScrypt(currentPasscode, owner.passcodeHash)) {
      throw new Error('INVALID_CURRENT_PASSCODE');
    }
    const nextHash = hashPasscodeScrypt(newPasscode);
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE admin_owners SET passcode_hash = ?, updated_at = ? WHERE email = ?')
      .run(nextHash, now, this.ownerEmail);
    this.appendAuditLog(this.ownerName, 'Changed Super Admin password', this.ownerEmail);
  }

  appendAuditLog(actor: string, action: string, target: string): void {
    const id = `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare('INSERT INTO admin_audit_logs (id, actor, action, target, timestamp) VALUES (?, ?, ?, ?, ?)')
      .run(id, actor, action, target, new Date().toISOString());
  }

  private appendSubscriptionHistory(entry: Omit<SubscriptionHistoryEntry, 'id' | 'timestamp'>): void {
    const id = `subh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare(`
        INSERT INTO subscription_history (
          id, user_id, license_key, action, plan, duration_days,
          previous_expires_at, new_expires_at, actor, note, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        entry.userId,
        entry.licenseKey,
        entry.action,
        entry.plan,
        entry.durationDays,
        entry.previousExpiresAt,
        entry.newExpiresAt,
        entry.actor,
        entry.note,
        new Date().toISOString(),
      );
  }

  /** Marks active time-limited keys & user subscriptions as expired if past server UTC expiresAt. */
  syncExpiredLicenses(): void {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE licenses SET status = 'expired' WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?",
      )
      .run(nowIso);
    this.db
      .prepare(
        "UPDATE app_users SET subscription_status = 'expired' WHERE subscription_status = 'active' AND plan NOT IN ('permanent', 'lifetime') AND subscription_expires_at IS NOT NULL AND subscription_expires_at <= ?",
      )
      .run(nowIso);
  }

  getFullState(): AdminDashboardState {
    this.syncExpiredLicenses();

    const licenseRows = this.db
      .prepare('SELECT * FROM licenses ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    const licenses: LicenseKeyRecord[] = licenseRows.map((r) => {
      const plan = r.plan as LicensePlan;
      const durationHours = r.duration_hours === null ? null : Number(r.duration_hours);
      const durationDays =
        r.duration_days !== null && r.duration_days !== undefined
          ? Number(r.duration_days)
          : durationHours === null
            ? null
            : Math.max(1, Math.round(durationHours / 24));
      return {
        id: String(r.id),
        keyCode: String(r.key_code),
        plan,
        durationDays,
        durationHours,
        priceLabel: String(r.price_label || ''),
        status: r.status as LicenseKeyRecord['status'],
        assignedUserId: r.assigned_user_id ? String(r.assigned_user_id) : null,
        customerLabel: String(r.customer_label || 'Unassigned Stock'),
        boundDeviceHash: r.bound_device_hash ? String(r.bound_device_hash) : null,
        boundDeviceModel: r.bound_device_model ? String(r.bound_device_model) : null,
        createdAt: String(r.created_at),
        activatedAt: r.activated_at ? String(r.activated_at) : null,
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        notes: String(r.notes || ''),
      };
    });

    const deviceRows = this.db
      .prepare('SELECT * FROM device_bindings ORDER BY last_seen_at DESC')
      .all() as Record<string, unknown>[];
    const devices: DeviceBindingRecord[] = deviceRows.map((r) => ({
      id: String(r.id),
      deviceHash: String(r.device_hash),
      deviceModel: String(r.device_model),
      androidVersion: String(r.android_version),
      appVersionName: String(r.app_version_name),
      appVersionCode: Number(r.app_version_code),
      licenseKey: String(r.license_key),
      userLabel: String(r.user_label || ''),
      status: r.status as DeviceBindingRecord['status'],
      firstBoundAt: String(r.first_bound_at),
      lastSeenAt: String(r.last_seen_at),
      blockedAttemptCount: Number(r.blocked_attempt_count || 0),
    }));

    const userRows = this.db
      .prepare('SELECT * FROM app_users ORDER BY joined_at DESC')
      .all() as Record<string, unknown>[];
    const users: AppUserRecord[] = userRows.map((r) => {
      const plan = (r.plan as LicensePlan) || '30d';
      const subExp = r.subscription_expires_at ? String(r.subscription_expires_at) : null;
      const rawSubStatus = (r.subscription_status as SubscriptionStatus) || 'active';
      const isPerm = plan === 'permanent' || plan === 'lifetime';
      const computedSubStatus: SubscriptionStatus = isPerm
        ? rawSubStatus === 'inactive'
          ? 'inactive'
          : 'permanent'
        : subExp && new Date(subExp).getTime() <= Date.now() && rawSubStatus === 'active'
          ? 'expired'
          : rawSubStatus;

      return {
        id: String(r.id),
        displayName: String(r.display_name),
        email: String(r.email || ''),
        contact: String(r.contact || ''),
        status: r.status as AppUserRecord['status'],
        blockReason: String(r.block_reason || ''),
        licenseKey: String(r.license_key || ''),
        plan,
        customDays: r.custom_days === null || r.custom_days === undefined ? resolvePlanDays(plan) : Number(r.custom_days),
        subscriptionStatus: computedSubStatus,
        subscriptionStartAt: r.subscription_start_at ? String(r.subscription_start_at) : String(r.joined_at),
        subscriptionExpiresAt: subExp,
        deviceModel: String(r.device_model || ''),
        appVersion: String(r.app_version || ''),
        joinedAt: String(r.joined_at),
        lastActiveAt: String(r.last_active_at),
      };
    });

    const subHistRows = this.db
      .prepare('SELECT * FROM subscription_history ORDER BY timestamp DESC LIMIT 200')
      .all() as Record<string, unknown>[];
    const subscriptionHistory: SubscriptionHistoryEntry[] = subHistRows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      licenseKey: String(r.license_key || ''),
      action: r.action as SubscriptionHistoryEntry['action'],
      plan: r.plan as LicensePlan,
      durationDays: r.duration_days === null || r.duration_days === undefined ? null : Number(r.duration_days),
      previousExpiresAt: r.previous_expires_at ? String(r.previous_expires_at) : null,
      newExpiresAt: r.new_expires_at ? String(r.new_expires_at) : null,
      actor: String(r.actor),
      note: String(r.note || ''),
      timestamp: String(r.timestamp),
    }));

    const cfgRow = this.db
      .prepare('SELECT maintenance_json, theme_json, settings_json, security_json FROM remote_config WHERE id = 1')
      .get() as
      | {
          maintenance_json: string;
          theme_json: string;
          settings_json: string;
          security_json: string;
        }
      | undefined;
    const fallbackSeed = buildDefaultSeedState(this.ownerName, this.ownerEmail);
    const maintenance = cfgRow ? JSON.parse(cfgRow.maintenance_json) : fallbackSeed.maintenance;
    const theme = cfgRow ? JSON.parse(cfgRow.theme_json) : fallbackSeed.theme;
    const remoteSettings = cfgRow ? JSON.parse(cfgRow.settings_json) : fallbackSeed.remoteSettings;
    const security = cfgRow ? JSON.parse(cfgRow.security_json) : fallbackSeed.security;

    const otaRows = this.db
      .prepare('SELECT * FROM ota_bundles ORDER BY published_at DESC')
      .all() as Record<string, unknown>[];
    const otaBundles: OtaBundleRelease[] = otaRows.map((r) => ({
      id: String(r.id),
      bundleVersion: String(r.bundle_version),
      minNativeVersionCode: Number(r.min_native_version_code),
      sha256: String(r.sha256),
      bundleSizeKb: Number(r.bundle_size_kb),
      rolloutPercent: Number(r.rollout_percent),
      status: r.status as OtaBundleRelease['status'],
      summary: String(r.summary || ''),
      downloadUrl: String(r.download_url),
      publishedAt: String(r.published_at),
    }));

    const jobRows = this.db
      .prepare('SELECT * FROM apk_build_jobs ORDER BY triggered_at DESC')
      .all() as Record<string, unknown>[];
    const buildJobs: ApkBuildJob[] = jobRows.map((r) => ({
      id: String(r.id),
      versionCode: Number(r.version_code),
      versionName: String(r.version_name),
      channel: r.channel as ApkBuildJob['channel'],
      enableOtaUpdater: Boolean(r.enable_ota_updater),
      enableLicenseGate: Boolean(r.enable_license_gate),
      backendBaseUrl: String(r.backend_base_url || ''),
      releaseNotes: String(r.release_notes || ''),
      status: r.status as ApkBuildJob['status'],
      progressStep: String(r.progress_step || ''),
      artifactName: String(r.artifact_name || 'DARK-MYRAA.apk'),
      sha256: String(r.sha256 || ''),
      triggeredAt: String(r.triggered_at),
      completedAt: r.completed_at ? String(r.completed_at) : null,
    }));

    const releaseRows = this.db
      .prepare('SELECT * FROM apk_releases ORDER BY version_code DESC')
      .all() as Record<string, unknown>[];
    const apkReleases: ApkVersionRelease[] = releaseRows.map((r) => ({
      id: String(r.id),
      versionCode: Number(r.version_code),
      versionName: String(r.version_name),
      channel: r.channel as ApkVersionRelease['channel'],
      mandatoryUpdate: Boolean(r.mandatory_update),
      minSupportedVersionCode: Number(r.min_supported_version_code),
      apkDownloadUrl: String(r.apk_download_url),
      sha256: String(r.sha256 || ''),
      sizeMb: Number(r.size_mb || 0),
      releaseNotes: String(r.release_notes || ''),
      status: r.status as ApkVersionRelease['status'],
      publishedAt: String(r.published_at),
    }));

    const annRows = this.db
      .prepare('SELECT * FROM announcements ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    const announcements: AnnouncementRecord[] = annRows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      body: String(r.body),
      severity: r.severity as AnnouncementRecord['severity'],
      audience: r.audience as AnnouncementRecord['audience'],
      actionLabel: String(r.action_label || ''),
      actionUrl: String(r.action_url || ''),
      active: Boolean(r.active),
      createdAt: String(r.created_at),
    }));

    const logRows = this.db
      .prepare('SELECT * FROM admin_audit_logs ORDER BY timestamp DESC LIMIT 150')
      .all() as Record<string, unknown>[];
    const auditLogs: AuditLogEntry[] = logRows.map((r) => ({
      id: String(r.id),
      actor: String(r.actor),
      action: String(r.action),
      target: String(r.target),
      timestamp: String(r.timestamp),
    }));

    return {
      licenses,
      devices,
      users,
      subscriptionHistory,
      maintenance,
      theme,
      remoteSettings,
      otaBundles,
      buildJobs,
      apkReleases,
      announcements,
      security,
      auditLogs,
    };
  }

  saveFullState(next: AdminDashboardState): void {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec(`
        DELETE FROM licenses;
        DELETE FROM device_bindings;
        DELETE FROM app_users;
        DELETE FROM subscription_history;
        DELETE FROM ota_bundles;
        DELETE FROM apk_build_jobs;
        DELETE FROM apk_releases;
        DELETE FROM announcements;
        DELETE FROM admin_audit_logs;
      `);

      const insertLicense = this.db.prepare(`
        INSERT INTO licenses (
          id, key_code, plan, duration_days, duration_hours, price_label, status,
          assigned_user_id, customer_label, bound_device_hash, bound_device_model,
          created_at, activated_at, expires_at, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of next.licenses) {
        const dDays =
          l.durationDays !== undefined
            ? l.durationDays
            : l.durationHours === null
              ? null
              : Math.max(1, Math.round(l.durationHours / 24));
        insertLicense.run(
          l.id,
          l.keyCode,
          l.plan,
          dDays,
          l.durationHours,
          l.priceLabel,
          l.status,
          l.assignedUserId,
          l.customerLabel,
          l.boundDeviceHash,
          l.boundDeviceModel,
          l.createdAt,
          l.activatedAt,
          l.expiresAt,
          l.notes,
        );
      }

      const insertDevice = this.db.prepare(`
        INSERT INTO device_bindings (
          id, device_hash, device_model, android_version, app_version_name,
          app_version_code, license_key, user_label, status,
          first_bound_at, last_seen_at, blocked_attempt_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of next.devices) {
        insertDevice.run(
          d.id,
          d.deviceHash,
          d.deviceModel,
          d.androidVersion,
          d.appVersionName,
          d.appVersionCode,
          d.licenseKey,
          d.userLabel,
          d.status,
          d.firstBoundAt,
          d.lastSeenAt,
          d.blockedAttemptCount,
        );
      }

      const insertUser = this.db.prepare(`
        INSERT INTO app_users (
          id, display_name, email, contact, status, block_reason, license_key,
          plan, custom_days, subscription_status, subscription_start_at,
          subscription_expires_at, device_model, app_version, joined_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const u of next.users) {
        insertUser.run(
          u.id,
          u.displayName,
          u.email || '',
          u.contact,
          u.status,
          u.blockReason,
          u.licenseKey,
          u.plan,
          u.customDays ?? resolvePlanDays(u.plan),
          u.subscriptionStatus || (u.plan === 'permanent' || u.plan === 'lifetime' ? 'permanent' : 'active'),
          u.subscriptionStartAt ?? u.joinedAt,
          u.subscriptionExpiresAt ?? null,
          u.deviceModel,
          u.appVersion,
          u.joinedAt,
          u.lastActiveAt,
        );
      }

      const insertHist = this.db.prepare(`
        INSERT INTO subscription_history (
          id, user_id, license_key, action, plan, duration_days,
          previous_expires_at, new_expires_at, actor, note, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const h of (next.subscriptionHistory || []).slice(0, 200)) {
        insertHist.run(
          h.id,
          h.userId,
          h.licenseKey,
          h.action,
          h.plan,
          h.durationDays,
          h.previousExpiresAt,
          h.newExpiresAt,
          h.actor,
          h.note,
          h.timestamp,
        );
      }

      this.db
        .prepare(`
          INSERT INTO remote_config (id, maintenance_json, theme_json, settings_json, security_json, updated_at)
          VALUES (1, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            maintenance_json = excluded.maintenance_json,
            theme_json = excluded.theme_json,
            settings_json = excluded.settings_json,
            security_json = excluded.security_json,
            updated_at = excluded.updated_at
        `)
        .run(
          JSON.stringify(next.maintenance),
          JSON.stringify(next.theme),
          JSON.stringify(next.remoteSettings),
          JSON.stringify({
            ...next.security,
            ownerName: this.ownerName,
            ownerEmail: this.ownerEmail,
          }),
          new Date().toISOString(),
        );

      const insertOta = this.db.prepare(`
        INSERT INTO ota_bundles (
          id, bundle_version, min_native_version_code, sha256, bundle_size_kb,
          rollout_percent, status, summary, download_url, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const o of next.otaBundles) {
        insertOta.run(
          o.id,
          o.bundleVersion,
          o.minNativeVersionCode,
          o.sha256,
          o.bundleSizeKb,
          o.rolloutPercent,
          o.status,
          o.summary,
          o.downloadUrl,
          o.publishedAt,
        );
      }

      const insertJob = this.db.prepare(`
        INSERT INTO apk_build_jobs (
          id, version_code, version_name, channel, enable_ota_updater,
          enable_license_gate, backend_base_url, release_notes, status,
          progress_step, artifact_name, sha256, triggered_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const j of next.buildJobs) {
        insertJob.run(
          j.id,
          j.versionCode,
          j.versionName,
          j.channel,
          j.enableOtaUpdater ? 1 : 0,
          j.enableLicenseGate ? 1 : 0,
          j.backendBaseUrl,
          j.releaseNotes,
          j.status,
          j.progressStep,
          j.artifactName,
          j.sha256,
          j.triggeredAt,
          j.completedAt,
        );
      }

      const insertRelease = this.db.prepare(`
        INSERT INTO apk_releases (
          id, version_code, version_name, channel, mandatory_update,
          min_supported_version_code, apk_download_url, sha256, size_mb,
          release_notes, status, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of next.apkReleases) {
        insertRelease.run(
          r.id,
          r.versionCode,
          r.versionName,
          r.channel,
          r.mandatoryUpdate ? 1 : 0,
          r.minSupportedVersionCode,
          r.apkDownloadUrl,
          r.sha256,
          r.sizeMb,
          r.releaseNotes,
          r.status,
          r.publishedAt,
        );
      }

      const insertAnn = this.db.prepare(`
        INSERT INTO announcements (
          id, title, body, severity, audience, action_label, action_url, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of next.announcements) {
        insertAnn.run(
          a.id,
          a.title,
          a.body,
          a.severity,
          a.audience,
          a.actionLabel,
          a.actionUrl,
          a.active ? 1 : 0,
          a.createdAt,
        );
      }

      const insertLog = this.db.prepare(`
        INSERT INTO admin_audit_logs (id, actor, action, target, timestamp)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const l of next.auditLogs.slice(0, 150)) {
        insertLog.run(l.id, l.actor, l.action, l.target, l.timestamp);
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  mutateUserSubscription(userId: string, req: SubscriptionMutationRequest): { user: AppUserRecord; state: AdminDashboardState } {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const userRow = this.db
        .prepare('SELECT * FROM app_users WHERE id = ?')
        .get(userId) as Record<string, unknown> | undefined;
      if (!userRow) {
        throw new Error('USER_NOT_FOUND');
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const prevPlan = (String(userRow.plan || '30d')) as LicensePlan;
      const prevCustomDays = userRow.custom_days === null ? null : Number(userRow.custom_days);
      const prevExpiresAt = userRow.subscription_expires_at ? String(userRow.subscription_expires_at) : null;
      const licenseKey = String(userRow.license_key || '');
      const displayName = String(userRow.display_name || 'User');

      let nextPlan: LicensePlan = req.plan || prevPlan;
      let nextDays: number | null = prevCustomDays;
      let nextStart = userRow.subscription_start_at ? String(userRow.subscription_start_at) : nowIso;
      let nextExpiresAt: string | null = prevExpiresAt;
      let nextSubStatus: SubscriptionStatus = (String(userRow.subscription_status || 'active')) as SubscriptionStatus;
      let nextAccountStatus = String(userRow.status || 'active');
      let historyAction: SubscriptionHistoryEntry['action'] = 'assigned';
      let auditSummary = '';

      if (req.action === 'assign' || req.action === 'renew') {
        nextPlan = req.plan || (req.days ? 'custom' : prevPlan);
        if (nextPlan === 'permanent' || nextPlan === 'lifetime') {
          nextPlan = 'permanent';
          nextDays = null;
          nextStart = nowIso;
          nextExpiresAt = null;
          nextSubStatus = 'permanent';
          nextAccountStatus = 'active';
          historyAction = req.action === 'renew' ? 'renewed' : 'permanent';
          auditSummary = `${req.action === 'renew' ? 'Renewed' : 'Assigned'} permanent subscription`;
        } else {
          const days =
            req.days !== undefined && req.days !== null
              ? Math.floor(Number(req.days))
              : resolvePlanDays(nextPlan, prevCustomDays) || 30;
          if (!Number.isFinite(days) || days < 1) {
            throw new Error('INVALID_DAYS');
          }
          nextDays = days;
          if (req.days !== undefined && req.days !== null && !['1d', '3d', '15d', '30d'].includes(nextPlan)) {
            nextPlan = 'custom';
          }
          nextStart = nowIso;
          nextExpiresAt = new Date(now.getTime() + days * 24 * 3600 * 1000).toISOString();
          nextSubStatus = 'active';
          nextAccountStatus = 'active';
          historyAction = req.action === 'renew' ? 'renewed' : 'assigned';
          auditSummary = `${req.action === 'renew' ? 'Renewed' : 'Assigned'} ${days}-day subscription`;
        }
      } else if (req.action === 'make_permanent') {
        nextPlan = 'permanent';
        nextDays = null;
        nextStart = userRow.subscription_start_at ? String(userRow.subscription_start_at) : nowIso;
        nextExpiresAt = null;
        nextSubStatus = 'permanent';
        nextAccountStatus = 'active';
        historyAction = 'permanent';
        auditSummary = 'Assigned permanent subscription';
      } else if (req.action === 'extend') {
        const addDays = Math.floor(Number(req.days));
        if (!Number.isFinite(addDays) || addDays < 1) {
          throw new Error('INVALID_DAYS');
        }
        if (prevPlan === 'permanent' || prevPlan === 'lifetime') {
          nextSubStatus = 'permanent';
          nextExpiresAt = null;
          historyAction = 'extended';
          auditSummary = 'Confirmed permanent subscription';
        } else {
          const baseMs = prevExpiresAt ? Math.max(now.getTime(), new Date(prevExpiresAt).getTime()) : now.getTime();
          nextExpiresAt = new Date(baseMs + addDays * 24 * 3600 * 1000).toISOString();
          nextDays = (prevCustomDays || 0) + addDays;
          nextSubStatus = 'active';
          nextAccountStatus = 'active';
          historyAction = 'extended';
          auditSummary = `Extended subscription by ${addDays} day(s)`;
        }
      } else if (req.action === 'reduce') {
        const subDays = Math.floor(Number(req.days));
        if (!Number.isFinite(subDays) || subDays < 1) {
          throw new Error('INVALID_DAYS');
        }
        const baseMs = prevExpiresAt ? new Date(prevExpiresAt).getTime() : now.getTime();
        const reducedMs = baseMs - subDays * 24 * 3600 * 1000;
        nextExpiresAt = new Date(reducedMs).toISOString();
        nextDays = Math.max(0, (prevCustomDays || 1) - subDays);
        if (prevPlan === 'permanent' || prevPlan === 'lifetime') {
          nextPlan = 'custom';
        }
        nextSubStatus = reducedMs <= now.getTime() ? 'expired' : 'active';
        historyAction = 'reduced';
        auditSummary = `Reduced subscription by ${subDays} day(s)`;
      } else if (req.action === 'activate') {
        const isPerm = prevPlan === 'permanent' || prevPlan === 'lifetime';
        if (!isPerm && (!prevExpiresAt || new Date(prevExpiresAt).getTime() <= now.getTime())) {
          const fallbackDays = prevCustomDays || resolvePlanDays(prevPlan) || 30;
          nextExpiresAt = new Date(now.getTime() + fallbackDays * 24 * 3600 * 1000).toISOString();
          nextDays = fallbackDays;
        }
        nextSubStatus = isPerm ? 'permanent' : 'active';
        nextAccountStatus = 'active';
        historyAction = 'activated';
        auditSummary = 'Activated subscription';
      } else if (req.action === 'deactivate') {
        nextSubStatus = 'inactive';
        historyAction = 'deactivated';
        auditSummary = 'Cancelled / deactivated subscription';
      } else if (req.action === 'set_expiry') {
        if (!req.expiresAt) {
          throw new Error('INVALID_EXPIRY');
        }
        const parsed = new Date(req.expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error('INVALID_EXPIRY');
        }
        nextExpiresAt = parsed.toISOString();
        const remainingDays = Math.max(0, Math.ceil((parsed.getTime() - now.getTime()) / (24 * 3600 * 1000)));
        nextDays = remainingDays;
        if (prevPlan === 'permanent' || prevPlan === 'lifetime') {
          nextPlan = 'custom';
        }
        nextSubStatus = parsed.getTime() <= now.getTime() ? 'expired' : 'active';
        historyAction = 'expiry_edited';
        auditSummary = `Manually set expiry date to ${nextExpiresAt.slice(0, 10)}`;
      }

      this.db
        .prepare(`
          UPDATE app_users
          SET plan = ?,
              custom_days = ?,
              subscription_status = ?,
              subscription_start_at = ?,
              subscription_expires_at = ?,
              status = ?,
              block_reason = CASE WHEN ? = 'active' THEN '' ELSE block_reason END
          WHERE id = ?
        `)
        .run(
          nextPlan,
          nextDays,
          nextSubStatus,
          nextStart,
          nextExpiresAt,
          nextAccountStatus,
          nextAccountStatus,
          userId,
        );

      if (licenseKey) {
        const licStatus =
          nextSubStatus === 'inactive'
            ? 'revoked'
            : nextSubStatus === 'expired'
              ? 'expired'
              : 'active';
        this.db
          .prepare(`
            UPDATE licenses
            SET plan = ?,
                duration_days = ?,
                duration_hours = ?,
                status = ?,
                activated_at = COALESCE(activated_at, ?),
                expires_at = ?
            WHERE UPPER(key_code) = UPPER(?)
          `)
          .run(
            nextPlan,
            nextDays,
            nextDays === null ? null : nextDays * 24,
            licStatus,
            nextStart,
            nextExpiresAt,
            licenseKey,
          );
      }

      this.appendSubscriptionHistory({
        userId,
        licenseKey,
        action: historyAction,
        plan: nextPlan,
        durationDays: nextDays,
        previousExpiresAt: prevExpiresAt,
        newExpiresAt: nextExpiresAt,
        actor: this.ownerName,
        note: req.note?.trim() || auditSummary,
      });
      this.appendAuditLog(this.ownerName, auditSummary, `${displayName} (${userId})`);
      this.db.exec('COMMIT;');

      const state = this.getFullState();
      const updatedUser = state.users.find((u) => u.id === userId)!;
      return { user: updatedUser, state };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  setUserAccountStatus(
    userId: string,
    status: AppUserRecord['status'],
    blockReason?: string,
  ): { user: AppUserRecord; state: AdminDashboardState } {
    const existing = this.db
      .prepare('SELECT id, display_name, status FROM app_users WHERE id = ?')
      .get(userId) as { id: string; display_name: string; status: string } | undefined;
    if (!existing) throw new Error('USER_NOT_FOUND');

    const reason =
      status === 'blocked'
        ? blockReason?.trim() || `Blocked by Super Admin ${this.ownerName}`
        : status === 'inactive'
          ? blockReason?.trim() || 'Deactivated by Super Admin'
          : '';

    this.db
      .prepare('UPDATE app_users SET status = ?, block_reason = ? WHERE id = ?')
      .run(status, reason, userId);

    const actionLabel =
      status === 'blocked'
        ? 'Blocked user'
        : existing.status === 'blocked' && status === 'active'
          ? 'Unblocked user'
          : status === 'active'
            ? 'Activated account'
            : 'Deactivated account';

    this.appendAuditLog(this.ownerName, actionLabel, `${existing.display_name} (${userId})`);
    const state = this.getFullState();
    return { user: state.users.find((u) => u.id === userId)!, state };
  }

  insertBuildJob(job: ApkBuildJob): void {
    this.db
      .prepare(`
        INSERT INTO apk_build_jobs (
          id, version_code, version_name, channel, enable_ota_updater,
          enable_license_gate, backend_base_url, release_notes, status,
          progress_step, artifact_name, sha256, triggered_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        job.id,
        job.versionCode,
        job.versionName,
        job.channel,
        job.enableOtaUpdater ? 1 : 0,
        job.enableLicenseGate ? 1 : 0,
        job.backendBaseUrl,
        job.releaseNotes,
        job.status,
        job.progressStep,
        job.artifactName,
        job.sha256,
        job.triggeredAt,
        job.completedAt,
      );
    this.appendAuditLog(this.ownerName, `Triggered APK build v${job.versionName}`, `code ${job.versionCode}`);
  }

  activateLicenseAtomic(req: ActivationRequest): ActivationOutcome {
    const cleanKey = req.keyCode.trim().toUpperCase();
    const cleanDeviceHash = req.deviceHash.trim();
    if (!cleanKey || !cleanDeviceHash) {
      return { ok: false, statusCode: 400, error: 'keyCode and deviceHash are required.' };
    }

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.syncExpiredLicenses();
      const licRow = this.db
        .prepare('SELECT * FROM licenses WHERE UPPER(key_code) = ?')
        .get(cleanKey) as Record<string, unknown> | undefined;

      if (!licRow) {
        this.db.exec('COMMIT;');
        return { ok: false, statusCode: 404, error: 'License key not found.' };
      }

      const status = String(licRow.status);
      if (status === 'revoked') {
        this.db.exec('COMMIT;');
        return { ok: false, statusCode: 403, error: 'This license key has been revoked by the owner.' };
      }
      if (status === 'expired') {
        this.db.exec('COMMIT;');
        return { ok: false, statusCode: 403, error: 'This license key has expired. Contact SK Sefa Official to renew.' };
      }

      if (licRow.assigned_user_id) {
        const userRow = this.db
          .prepare('SELECT status, block_reason FROM app_users WHERE id = ?')
          .get(String(licRow.assigned_user_id)) as { status: string; block_reason: string } | undefined;
        if (userRow && userRow.status === 'blocked') {
          this.db.exec('COMMIT;');
          return {
            ok: false,
            statusCode: 403,
            error: userRow.block_reason || 'Account blocked by Super Admin.',
          };
        }
      }

      const blockedDevice = this.db
        .prepare("SELECT id FROM device_bindings WHERE device_hash = ? AND status = 'blocked'")
        .get(cleanDeviceHash) as { id: string } | undefined;
      if (blockedDevice) {
        this.db.exec('COMMIT;');
        return { ok: false, statusCode: 403, error: 'This device is blocked by Super Admin.' };
      }

      const currentBound = licRow.bound_device_hash ? String(licRow.bound_device_hash) : null;
      const now = new Date();
      const nowIso = now.toISOString();

      if (currentBound && currentBound !== cleanDeviceHash) {
        this.db
          .prepare(
            "UPDATE device_bindings SET blocked_attempt_count = blocked_attempt_count + 1 WHERE license_key = ? AND status = 'bound'",
          )
          .run(String(licRow.key_code));
        this.appendAuditLog(
          'License Gate',
          `Blocked clone activation on ${req.deviceModel || cleanDeviceHash}`,
          String(licRow.key_code),
        );
        this.db.exec('COMMIT;');
        return {
          ok: false,
          statusCode: 403,
          error: 'This license key is already locked to another device.',
        };
      }

      const durationHours = licRow.duration_hours === null ? null : Number(licRow.duration_hours);
      const activatedAt = licRow.activated_at ? String(licRow.activated_at) : nowIso;
      const expiresAt =
        licRow.expires_at
          ? String(licRow.expires_at)
          : durationHours === null
            ? null
            : new Date(now.getTime() + durationHours * 3600 * 1000).toISOString();

      this.db
        .prepare(`
          UPDATE licenses
          SET status = 'active',
              bound_device_hash = ?,
              bound_device_model = ?,
              activated_at = ?,
              expires_at = ?
          WHERE id = ?
        `)
        .run(
          cleanDeviceHash,
          req.deviceModel || 'Android Device',
          activatedAt,
          expiresAt,
          String(licRow.id),
        );

      if (licRow.assigned_user_id) {
        const isPerm = String(licRow.plan) === 'permanent' || String(licRow.plan) === 'lifetime';
        this.db
          .prepare(`
            UPDATE app_users
            SET subscription_status = ?,
                subscription_start_at = COALESCE(subscription_start_at, ?),
                subscription_expires_at = ?,
                device_model = ?,
                last_active_at = ?
            WHERE id = ?
          `)
          .run(
            isPerm ? 'permanent' : 'active',
            activatedAt,
            expiresAt,
            req.deviceModel || 'Android Device',
            nowIso,
            String(licRow.assigned_user_id),
          );
      }

      const existingBinding = this.db
        .prepare('SELECT id FROM device_bindings WHERE device_hash = ? AND license_key = ?')
        .get(cleanDeviceHash, String(licRow.key_code)) as { id: string } | undefined;

      const deviceId = existingBinding?.id || `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (existingBinding) {
        this.db
          .prepare(`
            UPDATE device_bindings
            SET status = 'bound',
                device_model = ?,
                android_version = ?,
                app_version_name = ?,
                app_version_code = ?,
                last_seen_at = ?
            WHERE id = ?
          `)
          .run(
            req.deviceModel || 'Android Device',
            req.androidVersion || 'Android',
            req.appVersionName || '1.0.0',
            req.appVersionCode || 1,
            nowIso,
            deviceId,
          );
      } else {
        this.db
          .prepare(`
            INSERT INTO device_bindings (
              id, device_hash, device_model, android_version, app_version_name,
              app_version_code, license_key, user_label, status,
              first_bound_at, last_seen_at, blocked_attempt_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bound', ?, ?, 0)
          `)
          .run(
            deviceId,
            cleanDeviceHash,
            req.deviceModel || 'Android Device',
            req.androidVersion || 'Android',
            req.appVersionName || '1.0.0',
            req.appVersionCode || 1,
            String(licRow.key_code),
            String(licRow.customer_label || 'User'),
            nowIso,
            nowIso,
          );
      }

      if (!currentBound) {
        this.appendAuditLog(
          'License Gate',
          `Bound key ${String(licRow.key_code)} to ${req.deviceModel || cleanDeviceHash}`,
          cleanDeviceHash,
        );
      }

      this.db.exec('COMMIT;');
      const state = this.getFullState();
      return {
        ok: true,
        statusCode: 200,
        license: state.licenses.find((l) => l.id === String(licRow.id)),
        device: state.devices.find((d) => d.id === deviceId),
      };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }
}
