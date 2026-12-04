# DARK MASK AI — Standalone Super Admin Control Panel

Completely independent Full-Stack Super Admin Website & License Server built for **SK Sefa Official**.
This folder is completely separated from the DARK MASK AI Android APK project (`android/`, `src/`, etc. remain untouched).

## Easiest Way to Publish Online (Netlify Drop — No Coding Required)

1. Inside the Super Admin Dashboard, click **Download Website** (or use `super-admin-web-netlify-drop.zip`).
2. Download the **Netlify Drop Production ZIP** (`super-admin-web-netlify-drop.zip`). Do **not** unzip it.
3. Open **https://app.netlify.com/drop** in your phone or PC browser.
4. Drag and drop (or upload) `super-admin-web-netlify-drop.zip`.
5. Netlify immediately publishes your live HTTPS Super Admin URL.

> **Important Security Note**: When running purely on static Netlify Drop (with no Node backend connected), you will set your private browser-local passcode on the first visit. To enable full multi-device SQLite authentication, persistent database sync, and live APK APIs, deploy the full-stack server (`super-admin-web-complete.zip`) on **Render**, **Railway**, **Fly.io**, or a Node.js VPS.

## Full-Stack Hosting (Frontend + SQLite Backend + API)

### Deploy on Render / Railway / Fly.io / VPS
1. Upload `super-admin-web-complete.zip` or connect the `super-admin-web/` folder.
2. Build Command: `npm install && npm run build`
3. Start Command: `npm start`
4. Optional Environment Variables:
   - `PORT=4100` (Render/Railway automatically inject `PORT`)
   - `ADMIN_INITIAL_PASSWORD` (optional override for initial owner login password; hashed securely with `scrypt` in SQLite on first boot)
   - `OWNER_EMAIL=indian8hacker@gmail.com`
   - `ADMIN_TOTP_SECRET` (optional Base32 2FA secret)
5. Log in with your owner email and change your Super Admin password anytime inside **Owner & API -> Change Super Admin Passcode**.

## Local Development & Verification

```bash
cd super-admin-web
npm install
npm run lint
npm test
npm run build
npm start            # Serves dist/ frontend and /api/* SQLite backend on http://127.0.0.1:4100
```
