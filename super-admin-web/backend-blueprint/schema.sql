-- DARK MASK AI — Super Admin & License Server PostgreSQL Schema
-- Prepared for Supabase, Neon, Railway Postgres, or Google Cloud SQL

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS admin_owners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  passcode_hash TEXT NOT NULL,
  totp_secret_enc TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive', 'blocked')) DEFAULT 'active',
  block_reason TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key_code TEXT UNIQUE NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('1d', '7d', '30d', 'lifetime')),
  duration_hours INTEGER, -- NULL = Lifetime
  price_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('unused', 'active', 'expired', 'revoked')) DEFAULT 'unused',
  assigned_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  customer_label TEXT NOT NULL DEFAULT 'Unassigned Stock',
  bound_device_hash TEXT UNIQUE, -- Enforces strict 1-device-per-key when locked
  bound_device_model TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS device_bindings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_hash TEXT NOT NULL,
  device_model TEXT NOT NULL,
  android_version TEXT NOT NULL,
  app_version_name TEXT NOT NULL,
  app_version_code INTEGER NOT NULL,
  license_id UUID REFERENCES licenses(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('bound', 'blocked', 'unbound')) DEFAULT 'bound',
  blocked_attempt_count INTEGER NOT NULL DEFAULT 0,
  first_bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS remote_config (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  maintenance_json JSONB NOT NULL,
  theme_json JSONB NOT NULL,
  settings_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ota_bundles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_version TEXT UNIQUE NOT NULL,
  min_native_version_code INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  bundle_size_kb INTEGER NOT NULL DEFAULT 0,
  rollout_percent INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 1 AND 100),
  status TEXT NOT NULL CHECK (status IN ('active', 'staged', 'rolled_back')) DEFAULT 'staged',
  summary TEXT NOT NULL DEFAULT '',
  download_url TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apk_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code INTEGER UNIQUE NOT NULL,
  version_name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('release', 'beta')) DEFAULT 'release',
  mandatory_update BOOLEAN NOT NULL DEFAULT FALSE,
  min_supported_version_code INTEGER NOT NULL,
  apk_download_url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_mb NUMERIC(6,2) NOT NULL DEFAULT 0,
  release_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('published', 'deprecated')) DEFAULT 'published',
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apk_build_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code INTEGER NOT NULL,
  version_name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('release', 'beta')),
  github_run_id BIGINT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')) DEFAULT 'queued',
  progress_step TEXT NOT NULL DEFAULT '',
  artifact_name TEXT NOT NULL DEFAULT 'DARK-MYRAA.apk',
  sha256 TEXT NOT NULL DEFAULT '',
  payload_json JSONB NOT NULL,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'update', 'warning')) DEFAULT 'info',
  audience TEXT NOT NULL CHECK (audience IN ('all', 'active_license', 'outdated_apk')) DEFAULT 'all',
  action_label TEXT NOT NULL DEFAULT '',
  action_url TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
