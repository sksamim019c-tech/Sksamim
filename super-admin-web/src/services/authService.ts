export interface AdminSession {
  ownerName: string;
  ownerEmail: string;
  mode: 'remote_api' | 'local_sandbox';
  authenticatedAt: string;
}

interface StoredOwnerCredential {
  ownerEmail: string;
  saltHex: string;
  passcodeHashHex: string;
  claimedAt: string;
}

const CREDENTIAL_KEY = 'darkmask.superadmin.owner_credential.v1';

const OWNER_EMAIL = (import.meta.env.VITE_OWNER_EMAIL || 'indian8hacker@gmail.com').trim().toLowerCase();
const OWNER_NAME = (import.meta.env.VITE_OWNER_NAME || 'SK Sefa Official').trim();
const EXPLICIT_API_BASE = (import.meta.env.VITE_ADMIN_API_URL || '').trim().replace(/\/$/, '');

// Memory-only bearer token & detected backend mode
let inMemoryBearerToken: string | null = null;
let detectedRemoteBackend: boolean | null = EXPLICIT_API_BASE ? true : null;

export function getActiveApiBase(): string {
  return EXPLICIT_API_BASE;
}

export function isRemoteBackendActive(): boolean {
  return Boolean(EXPLICIT_API_BASE) || detectedRemoteBackend === true;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function sha256FallbackHex(input: string): string {
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const bytes = Array.from(new TextEncoder().encode(input));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push((bitLen / Math.pow(2, i * 8)) & 0xff);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const rrot = (n: number, b: number) => (n >>> b) | (n << (32 - b));

  for (let offset = 0; offset < bytes.length; offset += 64) {
    const w = new Array<number>(64);
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rrot(w[i - 15], 7) ^ rrot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rrot(w[i - 2], 17) ^ rrot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 64; i++) {
      const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function hashPasscode(saltHex: string, passcode: string): Promise<string> {
  const raw = `${saltHex}:${passcode}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256FallbackHex(raw);
}

function loadLocalCredential(): StoredOwnerCredential | null {
  try {
    const raw = window.localStorage.getItem(CREDENTIAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredOwnerCredential;
    if (!parsed.ownerEmail || !parsed.saltHex || !parsed.passcodeHashHex) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function probeBackendAuthStatus(): Promise<{
  isRemoteBackendConfigured: boolean;
  claimed: boolean;
  totpRequired: boolean;
  ownerName: string;
  expectedOwnerEmail: string;
}> {
  try {
    const res = await fetch(`${EXPLICIT_API_BASE}/api/admin/auth/status`, {
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = (await res.json()) as {
        claimed?: boolean;
        totpRequired?: boolean;
        ownerName?: string;
        ownerEmail?: string;
      };
      if (typeof data.claimed === 'boolean') {
        detectedRemoteBackend = true;
        return {
          isRemoteBackendConfigured: true,
          claimed: data.claimed,
          totpRequired: Boolean(data.totpRequired),
          ownerName: data.ownerName || OWNER_NAME,
          expectedOwnerEmail: (data.ownerEmail || OWNER_EMAIL).toLowerCase(),
        };
      }
    }
  } catch {
    /* static-only mode fallback */
  }
  detectedRemoteBackend = Boolean(EXPLICIT_API_BASE);
  return {
    isRemoteBackendConfigured: Boolean(EXPLICIT_API_BASE),
    claimed: Boolean(loadLocalCredential()),
    totpRequired: false,
    ownerName: OWNER_NAME,
    expectedOwnerEmail: OWNER_EMAIL,
  };
}

export function getAuthEnvironmentInfo() {
  return {
    ownerName: OWNER_NAME,
    expectedOwnerEmail: OWNER_EMAIL,
    isRemoteBackendConfigured: isRemoteBackendActive(),
    apiBaseUrl: EXPLICIT_API_BASE,
    hasClaimedLocalOwner: Boolean(loadLocalCredential()),
  };
}

export function getInMemoryAuthToken(): string | null {
  return inMemoryBearerToken;
}

export async function claimFirstRunOwnerAccess(
  email: string,
  passcode: string,
  confirmPasscode: string,
): Promise<AdminSession> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail !== OWNER_EMAIL) {
    throw new Error(`Access denied. Only owner email (${OWNER_EMAIL}) may claim this Super Admin panel.`);
  }
  if (passcode.length < 8) {
    throw new Error('Passcode must be at least 8 characters long.');
  }
  if (passcode !== confirmPasscode) {
    throw new Error('Passcode confirmation does not match.');
  }

  if (isRemoteBackendActive()) {
    const response = await fetch(`${EXPLICIT_API_BASE}/api/admin/auth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, passcode }),
    });
    const payload = (await response.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!response.ok || !payload.token) {
      throw new Error(payload.error || 'Could not claim owner access on remote backend.');
    }
    inMemoryBearerToken = payload.token;
    return {
      ownerName: OWNER_NAME,
      ownerEmail: cleanEmail,
      mode: 'remote_api',
      authenticatedAt: new Date().toISOString(),
    };
  }

  if (loadLocalCredential()) {
    throw new Error('Owner credential is already claimed. Sign in with your passcode.');
  }

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const passcodeHashHex = await hashPasscode(saltHex, passcode);

  const record: StoredOwnerCredential = {
    ownerEmail: cleanEmail,
    saltHex,
    passcodeHashHex,
    claimedAt: new Date().toISOString(),
  };
  window.localStorage.setItem(CREDENTIAL_KEY, JSON.stringify(record));

  return {
    ownerName: OWNER_NAME,
    ownerEmail: cleanEmail,
    mode: 'local_sandbox',
    authenticatedAt: new Date().toISOString(),
  };
}

export async function signInOwner(
  email: string,
  passcode: string,
  totpCode?: string,
): Promise<AdminSession> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail !== OWNER_EMAIL) {
    throw new Error('Unauthorized email. Super Admin access is strictly restricted to SK Sefa Official.');
  }
  if (!passcode) {
    throw new Error('Enter your Super Admin passcode.');
  }

  if (isRemoteBackendActive()) {
    const response = await fetch(`${EXPLICIT_API_BASE}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        passcode,
        totpCode: totpCode?.trim() || undefined,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as { token?: string; error?: string };
    if (!response.ok || !payload.token) {
      throw new Error(payload.error || 'Invalid owner credentials or 2FA verification.');
    }
    inMemoryBearerToken = payload.token;
    return {
      ownerName: OWNER_NAME,
      ownerEmail: cleanEmail,
      mode: 'remote_api',
      authenticatedAt: new Date().toISOString(),
    };
  }

  const saved = loadLocalCredential();
  if (!saved) {
    throw new Error('Owner passcode has not been claimed yet.');
  }
  const candidateHash = await hashPasscode(saved.saltHex, passcode);
  if (candidateHash !== saved.passcodeHashHex || saved.ownerEmail !== cleanEmail) {
    throw new Error('Invalid owner email or passcode.');
  }

  return {
    ownerName: OWNER_NAME,
    ownerEmail: cleanEmail,
    mode: 'local_sandbox',
    authenticatedAt: new Date().toISOString(),
  };
}

export async function rotateLocalOwnerPasscode(currentPasscode: string, newPasscode: string): Promise<void> {
  if (newPasscode.length < 8) {
    throw new Error('New passcode must be at least 8 characters long.');
  }
  if (isRemoteBackendActive()) {
    const res = await fetch(`${EXPLICIT_API_BASE}/api/admin/auth/rotate-passcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(inMemoryBearerToken ? { Authorization: `Bearer ${inMemoryBearerToken}` } : {}),
      },
      body: JSON.stringify({ currentPasscode, newPasscode }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || 'Failed to update passcode on backend.');
    }
    return;
  }

  const saved = loadLocalCredential();
  if (!saved) throw new Error('No claimed local credential found.');
  const currentHash = await hashPasscode(saved.saltHex, currentPasscode);
  if (currentHash !== saved.passcodeHashHex) {
    throw new Error('Current passcode is incorrect.');
  }
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const passcodeHashHex = await hashPasscode(saltHex, newPasscode);
  window.localStorage.setItem(
    CREDENTIAL_KEY,
    JSON.stringify({
      ...saved,
      saltHex,
      passcodeHashHex,
      claimedAt: new Date().toISOString(),
    }),
  );
}

export function signOutOwner(): void {
  inMemoryBearerToken = null;
}

export function resetLocalClaimForTesting(): void {
  inMemoryBearerToken = null;
  window.localStorage.removeItem(CREDENTIAL_KEY);
}
