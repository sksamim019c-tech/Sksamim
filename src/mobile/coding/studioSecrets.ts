import {
  getMobileBridge,
  type ProviderApiKeyId,
  type ProviderApiKeyState,
  type ProviderApiKeyStatesMap,
} from '../mobileTypes';

export const GEMINI_API_KEY_URL = 'https://aistudio.google.com/app/apikey';

export interface ProviderApiKeyCatalogEntry {
  id: ProviderApiKeyId;
  name: string;
  description: string;
  getKeyUrl: string;
  stepsHint: string;
  placeholder: string;
}

export const PROVIDER_API_KEYS_CATALOG: ProviderApiKeyCatalogEntry[] = [
  {
    id: 'google_places',
    name: 'Google Places API key',
    description: 'Search real nearby restaurants, cafes & shops with ratings and Maps links.',
    getKeyUrl: 'https://console.cloud.google.com/apis/credentials',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'AIza...',
  },
  {
    id: 'youtube_data',
    name: 'YouTube Data API v3 key',
    description: 'Fetch exact verified YouTube video links cleanly when a contact asks.',
    getKeyUrl: 'https://console.cloud.google.com/apis/credentials',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'AIza...',
  },
  {
    id: 'foursquare',
    name: 'Foursquare Places API key',
    description: 'Backup real places search & ratings when Google Places key is absent.',
    getKeyUrl: 'https://foursquare.com/developers',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'fsq3... or Service API key',
  },
  {
    id: 'unsplash',
    name: 'Unsplash Access Key',
    description: 'Fetch live high-resolution commercial photos in Coding Studio.',
    getKeyUrl: 'https://unsplash.com/developers',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'Paste Unsplash Access Key...',
  },
  {
    id: 'pexels',
    name: 'Pexels API key',
    description: 'High-quality stock photography shared by Coding Studio & image enrichment.',
    getKeyUrl: 'https://www.pexels.com/api/',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'Paste Pexels API key...',
  },
  {
    id: 'pixabay',
    name: 'Pixabay API key',
    description: 'Royalty-free photo search backup for Coding Studio generated web apps.',
    getKeyUrl: 'https://pixabay.com/api/docs/',
    stepsHint: '1. Sign in  2. Create key  3. Copy it',
    placeholder: 'Paste Pixabay API key...',
  },
  {
    id: 'giphy',
    name: 'GIPHY API key',
    description: 'Instant funny & reaction MP4 clips for WhatsApp auto-replies.',
    getKeyUrl: 'https://developers.giphy.com/dashboard/',
    stepsHint: '1. Sign in  2. Create API app  3. Copy key',
    placeholder: 'Paste GIPHY API key...',
  },
  {
    id: 'tenor',
    name: 'Tenor API key',
    description: 'Backup MP4 meme & reaction clip search for WhatsApp auto-replies.',
    getKeyUrl: 'https://developers.google.com/tenor/guides/quickstart',
    stepsHint: '1. Sign in  2. Get Tenor key  3. Copy it',
    placeholder: 'AIza...',
  },
];

export interface StudioApiKeyRequirement {
  service: string;
  label: string;
  reason: string;
  headerName: string;
  headerPrefix?: string;
  placeholder: string;
}

const KNOWN_SERVICE_SPECS: Record<string, Omit<StudioApiKeyRequirement, 'reason'>> = {
  google_places: {
    service: 'google_places',
    label: 'Google Places API key',
    headerName: 'X-Goog-Api-Key',
    headerPrefix: '',
    placeholder: 'AIza...',
  },
  youtube_data: {
    service: 'youtube_data',
    label: 'YouTube Data API v3 key',
    headerName: 'X-Goog-Api-Key',
    headerPrefix: '',
    placeholder: 'AIza...',
  },
  foursquare: {
    service: 'foursquare',
    label: 'Foursquare Places API key',
    headerName: 'Authorization',
    headerPrefix: 'Bearer ',
    placeholder: 'fsq3... or Service API key',
  },
  unsplash: {
    service: 'unsplash',
    label: 'Unsplash Access Key',
    headerName: 'Authorization',
    headerPrefix: 'Client-ID ',
    placeholder: 'Paste Unsplash Access Key...',
  },
  pexels: {
    service: 'pexels',
    label: 'Pexels API Key',
    headerName: 'Authorization',
    headerPrefix: '',
    placeholder: 'Paste Pexels API Key...',
  },
  pixabay: {
    service: 'pixabay',
    label: 'Pixabay API Key',
    headerName: 'X-Pixabay-Key',
    headerPrefix: '',
    placeholder: 'Paste Pixabay API Key...',
  },
  giphy: {
    service: 'giphy',
    label: 'GIPHY API Key',
    headerName: 'X-Giphy-Key',
    headerPrefix: '',
    placeholder: 'Paste GIPHY API key...',
  },
  tenor: {
    service: 'tenor',
    label: 'Tenor API Key',
    headerName: 'X-Tenor-Key',
    headerPrefix: '',
    placeholder: 'AIza...',
  },
  stripe: {
    service: 'stripe',
    label: 'Stripe Publishable / Server Key',
    headerName: 'Authorization',
    headerPrefix: 'Bearer ',
    placeholder: 'pk_test_... or sk_test_...',
  },
  google_maps: {
    service: 'google_maps',
    label: 'Google Maps API Key',
    headerName: 'X-Goog-Api-Key',
    headerPrefix: '',
    placeholder: 'AIza...',
  },
  openweather: {
    service: 'openweather',
    label: 'OpenWeather API Key',
    headerName: 'X-Api-Key',
    headerPrefix: '',
    placeholder: 'Paste OpenWeather API key...',
  },
  supabase: {
    service: 'supabase',
    label: 'Supabase Anon Key',
    headerName: 'apikey',
    headerPrefix: '',
    placeholder: 'eyJ...',
  },
  firebase: {
    service: 'firebase',
    label: 'Firebase Web API Key',
    headerName: 'X-Firebase-Key',
    headerPrefix: '',
    placeholder: 'AIza...',
  },
};

const SESSION_VAULT_KEY = 'darkmask.studio.secrets.v1';
const PROVIDER_META_KEY = 'darkmask.provider.keymeta.v1';
const memorySecretMap = new Map<string, string>();

export function extractMaskedLast4(secretValue: string): string {
  const clean = String(secretValue || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return clean;
  return clean.slice(-4);
}

function emptyProviderKeyState(): ProviderApiKeyState {
  return {
    configured: false,
    last4: '',
    needed: false,
    testStatus: '',
    testReason: '',
  };
}

export function createEmptyProviderKeysMap(): ProviderApiKeyStatesMap {
  return {
    google_places: emptyProviderKeyState(),
    youtube_data: emptyProviderKeyState(),
    foursquare: emptyProviderKeyState(),
    unsplash: emptyProviderKeyState(),
    pexels: emptyProviderKeyState(),
    pixabay: emptyProviderKeyState(),
    giphy: emptyProviderKeyState(),
    tenor: emptyProviderKeyState(),
  };
}

export function normalizeSecretServiceName(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return clean || 'custom_api';
}

function readBrowserSessionVault(): Record<string, string> {
  if (typeof window === 'undefined' || !window.sessionStorage) return {};
  try {
    const raw = window.sessionStorage.getItem(SESSION_VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeBrowserSessionVault(map: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(SESSION_VAULT_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota failure */
  }
}

let memoryProviderMeta: Partial<ProviderApiKeyStatesMap> = {};

function readPreviewProviderMeta(): Partial<ProviderApiKeyStatesMap> {
  if (typeof window === 'undefined' || !window.localStorage) return memoryProviderMeta;
  try {
    const raw = window.localStorage.getItem(PROVIDER_META_KEY);
    if (!raw) return memoryProviderMeta;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : memoryProviderMeta;
  } catch {
    return memoryProviderMeta;
  }
}

function writePreviewProviderMeta(map: ProviderApiKeyStatesMap): void {
  memoryProviderMeta = { ...map };
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Only non-secret UI status metadata (never raw API keys!) is persisted in browser storage.
    window.localStorage.setItem(PROVIDER_META_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage failure */
  }
}

export function getKnownServiceSpec(serviceRaw: string): Omit<StudioApiKeyRequirement, 'reason'> {
  const service = normalizeSecretServiceName(serviceRaw);
  if (KNOWN_SERVICE_SPECS[service]) {
    return KNOWN_SERVICE_SPECS[service];
  }
  return {
    service,
    label: `${service.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} API Key`,
    headerName: 'Authorization',
    headerPrefix: 'Bearer ',
    placeholder: `Paste ${service} key...`,
  };
}

export function getProviderApiKeysStateMap(): ProviderApiKeyStatesMap {
  const base = createEmptyProviderKeysMap();
  const bridge = getMobileBridge();
  if (bridge?.getProviderApiKeysState) {
    try {
      const parsed = JSON.parse(bridge.getProviderApiKeysState() || '{}');
      for (const entry of PROVIDER_API_KEYS_CATALOG) {
        const rec = parsed?.[entry.id];
        if (rec && typeof rec === 'object') {
          base[entry.id] = {
            configured: Boolean(rec.configured),
            last4: typeof rec.last4 === 'string' ? rec.last4 : '',
            needed: Boolean(rec.needed),
            testStatus: rec.testStatus === 'working' || rec.testStatus === 'invalid' ? rec.testStatus : '',
            testReason: typeof rec.testReason === 'string' ? rec.testReason : '',
          };
        }
      }
      return base;
    } catch {
      return base;
    }
  }

  const vault = readBrowserSessionVault();
  const meta = readPreviewProviderMeta();
  for (const entry of PROVIDER_API_KEYS_CATALOG) {
    const rawKey = memorySecretMap.get(entry.id) || vault[entry.id] || '';
    const savedMeta = meta[entry.id];
    const configured = rawKey.length > 0;
    base[entry.id] = {
      configured,
      last4: configured ? extractMaskedLast4(rawKey) : '',
      needed: Boolean(savedMeta?.needed) && !configured,
      testStatus: configured && (savedMeta?.testStatus === 'working' || savedMeta?.testStatus === 'invalid') ? savedMeta.testStatus : '',
      testReason: configured && typeof savedMeta?.testReason === 'string' ? savedMeta.testReason : '',
    };
  }
  return base;
}

/**
 * Encrypts & stores a third-party project API key in Android Keystore via native
 * KeyVault (or transient session vault in browser preview). Never logs plaintext.
 */
export async function saveStudioApiKey(
  serviceRaw: string,
  secretValue: string,
): Promise<{ ok: boolean; storage: 'android-keystore' | 'session'; message: string; state?: ProviderApiKeyStatesMap }> {
  const service = normalizeSecretServiceName(serviceRaw);
  const trimmed = String(secretValue || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, storage: 'session', message: 'Enter a valid API key.' };
  }

  const bridge = getMobileBridge();
  if (bridge?.saveProviderApiKey) {
    const saved = bridge.saveProviderApiKey(service, trimmed);
    if (saved) {
      return {
        ok: true,
        storage: 'android-keystore',
        message: `${getKnownServiceSpec(service).label} encrypted in Android Keystore.`,
        state: getProviderApiKeysStateMap(),
      };
    }
    return {
      ok: false,
      storage: 'android-keystore',
      message: 'Could not encrypt API key inside Android Keystore.',
    };
  }
  if (bridge?.saveStudioSecret) {
    const saved = bridge.saveStudioSecret(service, trimmed);
    if (saved) {
      return {
        ok: true,
        storage: 'android-keystore',
        message: `${getKnownServiceSpec(service).label} encrypted in Android Keystore.`,
        state: getProviderApiKeysStateMap(),
      };
    }
    return {
      ok: false,
      storage: 'android-keystore',
      message: 'Could not encrypt API key inside Android Keystore.',
    };
  }

  memorySecretMap.set(service, trimmed);
  const vault = readBrowserSessionVault();
  vault[service] = trimmed;
  writeBrowserSessionVault(vault);

  const metaMap = getProviderApiKeysStateMap();
  if (service in metaMap) {
    const id = service as ProviderApiKeyId;
    metaMap[id] = {
      configured: true,
      last4: extractMaskedLast4(trimmed),
      needed: false,
      testStatus: '',
      testReason: '',
    };
    writePreviewProviderMeta(metaMap);
  }
  return {
    ok: true,
    storage: 'session',
    message: `${getKnownServiceSpec(service).label} saved in encrypted session memory.`,
    state: metaMap,
  };
}

export function hasStudioApiKey(serviceRaw: string): boolean {
  const service = normalizeSecretServiceName(serviceRaw);
  const bridge = getMobileBridge();
  if (bridge?.hasStudioSecret) {
    return Boolean(bridge.hasStudioSecret(service));
  }
  if (memorySecretMap.has(service)) return true;
  const vault = readBrowserSessionVault();
  return typeof vault[service] === 'string' && vault[service].length > 0;
}

export function listStoredStudioSecretServices(): string[] {
  const bridge = getMobileBridge();
  if (bridge?.listStudioSecrets) {
    try {
      const parsed = JSON.parse(bridge.listStudioSecrets() || '[]');
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  const set = new Set<string>(memorySecretMap.keys());
  for (const k of Object.keys(readBrowserSessionVault())) set.add(k);
  return Array.from(set);
}

export function deleteStudioApiKey(serviceRaw: string): ProviderApiKeyStatesMap {
  const service = normalizeSecretServiceName(serviceRaw);
  const bridge = getMobileBridge();
  if (bridge?.deleteProviderApiKey) {
    bridge.deleteProviderApiKey(service);
  } else {
    bridge?.deleteStudioSecret?.(service);
  }
  memorySecretMap.delete(service);
  const vault = readBrowserSessionVault();
  delete vault[service];
  writeBrowserSessionVault(vault);
  const metaMap = getProviderApiKeysStateMap();
  if (service in metaMap) {
    metaMap[service as ProviderApiKeyId] = emptyProviderKeyState();
    writePreviewProviderMeta(metaMap);
  }
  return metaMap;
}

export function markProviderKeyNeededUnified(service: ProviderApiKeyId, needed: boolean): ProviderApiKeyStatesMap {
  const bridge = getMobileBridge();
  if (bridge?.markProviderKeyNeeded) {
    bridge.markProviderKeyNeeded(service, needed);
    return getProviderApiKeysStateMap();
  }
  const metaMap = getProviderApiKeysStateMap();
  metaMap[service] = {
    ...metaMap[service],
    needed: Boolean(needed) && !metaMap[service].configured,
  };
  writePreviewProviderMeta(metaMap);
  return metaMap;
}

export async function testProviderKeyPreview(
  service: ProviderApiKeyId,
  candidateKey: string,
): Promise<{ ok: boolean; status: 'working' | 'invalid'; reason: string; state: ProviderApiKeyStatesMap }> {
  const raw = String(candidateKey || '').trim() || readTransientSessionKeyForProxy(service);
  if (!raw) {
    const metaMap = getProviderApiKeysStateMap();
    metaMap[service] = { ...metaMap[service], testStatus: 'invalid', testReason: 'Key not set' };
    writePreviewProviderMeta(metaMap);
    return { ok: false, status: 'invalid', reason: 'Key not set', state: metaMap };
  }
  try {
    const resp = await fetch('/api/studio/provider-key-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service, key: raw }),
    });
    const data = await resp.json().catch(() => ({}));
    const ok = Boolean(data?.ok);
    const reason = typeof data?.reason === 'string' ? data.reason : ok ? '' : 'Invalid API key';
    if (ok && candidateKey.trim()) {
      await saveStudioApiKey(service, candidateKey.trim());
    }
    const metaMap = getProviderApiKeysStateMap();
    metaMap[service] = {
      ...metaMap[service],
      needed: false,
      testStatus: ok ? 'working' : 'invalid',
      testReason: reason,
    };
    writePreviewProviderMeta(metaMap);
    return { ok, status: ok ? 'working' : 'invalid', reason, state: metaMap };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network error';
    const metaMap = getProviderApiKeysStateMap();
    metaMap[service] = { ...metaMap[service], testStatus: 'invalid', testReason: reason };
    writePreviewProviderMeta(metaMap);
    return { ok: false, status: 'invalid', reason, state: metaMap };
  }
}

export function readTransientSessionKeyForProxy(serviceRaw: string): string {
  const service = normalizeSecretServiceName(serviceRaw);
  return memorySecretMap.get(service) || readBrowserSessionVault()[service] || '';
}

/**
 * Parses `NEED_API_KEY: service | reason` from AI replies if an external API requires
 * user credentials and the key is not already present in Android Keystore.
 */
export function parseNeedApiKeyDirective(text: string): StudioApiKeyRequirement | null {
  const m = /(?:^|\n)\s*NEED_API_KEY\s*:\s*([a-zA-Z0-9._ -]{2,48})(?:\s*\|\s*([^\n]{4,200}))?/i.exec(
    text || '',
  );
  if (!m) return null;
  const service = normalizeSecretServiceName(m[1]);
  if (hasStudioApiKey(service)) return null;
  const spec = getKnownServiceSpec(service);
  return {
    ...spec,
    reason: (m[2] || `Enter your ${spec.label} once to connect this feature. Keys stay encrypted on-device.`).trim(),
  };
}

/**
 * Executes a third-party HTTPS API request via Android Keystore native proxy or
 * server `/api/studio/api-proxy` without ever embedding secret keys into project HTML/JS.
 */
export async function performProxiedStudioApiRequest(params: {
  url: string;
  method?: 'GET' | 'POST';
  service?: string;
  headerName?: string;
  headerPrefix?: string;
  body?: unknown;
}): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const bridge = getMobileBridge();
  const service = params.service ? normalizeSecretServiceName(params.service) : '';
  const spec = service ? getKnownServiceSpec(service) : null;
  const headerName = params.headerName || spec?.headerName || 'Authorization';
  const headerPrefix = params.headerPrefix ?? spec?.headerPrefix ?? 'Bearer ';

  if (bridge?.studioProxyFetch) {
    const raw = bridge.studioProxyFetch(
      JSON.stringify({
        url: params.url,
        method: params.method || 'GET',
        service,
        headerName,
        headerPrefix,
        body: params.body ?? null,
      }),
    );
    try {
      return JSON.parse(raw || '{}');
    } catch {
      return { ok: false, status: 500, data: null, error: 'Invalid native proxy response.' };
    }
  }

  const secret = service ? readTransientSessionKeyForProxy(service) : '';
  const resp = await fetch('/api/studio/api-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: params.url,
      method: params.method || 'GET',
      headerName,
      headerValue: secret ? `${headerPrefix}${secret}` : undefined,
      body: params.body ?? undefined,
    }),
  });
  const payload = await resp.json().catch(() => ({}));
  return {
    ok: resp.ok && Boolean(payload?.ok),
    status: Number(payload?.status || resp.status),
    data: payload?.data ?? null,
    error: typeof payload?.error === 'string' ? payload.error : undefined,
  };
}
