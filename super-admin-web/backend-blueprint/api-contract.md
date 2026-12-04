# DARK MASK AI — Backend & APK Integration Contract

This standalone Super Admin frontend is already wired to call `VITE_ADMIN_API_URL` whenever configured.

## 1. Private Owner Admin Routes (Protected by Owner Allowlist + Bearer JWT + 2FA)

- `POST /api/admin/auth/claim` — One-time initial owner setup (locked to `VITE_OWNER_EMAIL`).
- `POST /api/admin/auth/login` — Verifies owner email, scrypt/bcrypt passcode, and optional TOTP 2FA; returns short-lived Bearer JWT.
- `POST /api/admin/auth/rotate-passcode` — Rotates owner passcode.
- `GET /api/admin/state` — Returns full `AdminDashboardState` from database.
- `PUT /api/admin/state` — Persists updated licenses, device unbinds, user states, maintenance mode, themes, remote settings, OTA bundles, APK releases, and announcements.
- `POST /api/admin/builds/trigger` — Calls GitHub REST API (`POST /repos/{owner}/{repo}/actions/workflows/android-build.yml/dispatches`) using server-side `GITHUB_PAT` (`process.env.GITHUB_PAT`).

## 2. Public APK Client Routes (Used later in Step 2)

- `GET /api/v1/client/bootstrap?versionCode=5&deviceHash=...`
  - Returns maintenance mode, remote theme palette, remote settings, active OTA bundle metadata, latest APK release metadata, and active announcements.
- `POST /api/v1/client/activate`
  - Body: `{ keyCode, deviceHash, deviceModel, androidVersion, appVersionName, appVersionCode }`
  - Inside an atomic SQL transaction (`SELECT ... FOR UPDATE`):
    - Rejects expired/revoked/blocked keys.
    - If `bound_device_hash` is `NULL`, binds `deviceHash` and sets `activated_at = NOW()` + `expires_at` (`NOW() + duration_hours` or `NULL` for lifetime).
    - If `bound_device_hash !== deviceHash`, increments `blocked_attempt_count` and returns HTTP `403` (`"This license key is already locked to another device."`).
- `POST /api/v1/client/verify`
  - Periodic heartbeat validating expiry against server UTC time and returning a short-lived signed offline grace token (if `offlineGraceHours > 0`).
