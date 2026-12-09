/**
 * DARK MASK AI — Termux & Termux:API Native Bridge & Digest Inspector
 *
 * Connects Android WebView -> MainActivity -> com.termux / com.termux.api cleanly.
 * Never hardcodes credentials or mistakes a 256-bit SHA-256 digest for an API key.
 */

import { getMobileBridge } from '../../mobileTypes';
import type { HostToolchainStatus } from '../types';

export interface TermuxApiToolSpec {
  command: string;
  purpose: string;
  exampleArgs: string[];
  requiresTermuxApiApp: boolean;
}

export const TERMUX_API_TOOLS: TermuxApiToolSpec[] = [
  {
    command: 'termux-battery-status',
    purpose: 'Read battery level, health, plugged state, and temperature via Termux:API',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-device-info',
    purpose: 'Read Android device hardware & OS details from Termux:API',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-wifi-connectioninfo',
    purpose: 'Inspect active Wi-Fi SSID/link speed via Termux:API',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-clipboard-get',
    purpose: 'Read current system clipboard text',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-toast',
    purpose: 'Show a native Android toast message from Termux',
    exampleArgs: ['Hello from DARK MASK AI'],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-notification',
    purpose: 'Post an Android status notification from Termux',
    exampleArgs: ['--title', 'DARK MASK AI', '--content', 'Task completed'],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-tts-engines',
    purpose: 'List installed Android TTS engines known to Termux:API',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
  {
    command: 'termux-volume',
    purpose: 'Inspect or adjust Android audio stream volumes',
    exampleArgs: [],
    requiresTermuxApiApp: true,
  },
];

export interface TermuxBridgeDiagnostics {
  environment: 'android-apk' | 'server-host' | 'browser-only';
  connectionStatus: 'connected' | 'needs-setup' | 'unavailable';
  termuxInstalled: boolean;
  termuxVersion: string;
  termuxApiInstalled: boolean;
  termuxApiVersion: string;
  runCommandPermissionGranted: boolean;
  allowExternalAppsStatus: 'configured' | 'blocked' | 'unknown';
  androidSdk: number;
  androidRelease: string;
  supportedAbis: string[];
  termuxCertSha256: string;
  allowExternalAppsNote: string;
}

export interface DigestInspectionReport {
  kind: 'sha256-hex' | 'api-key-like' | 'unknown';
  bitLength: number;
  isValidSha256Format: boolean;
  summary: string;
  guidance: string;
}

/**
 * Inspects a user-provided integration string without storing it or treating a hash as a secret API key.
 */
export function inspectIntegrationCredential(rawValue: string): DigestInspectionReport {
  const clean = String(rawValue || '').trim();
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    return {
      kind: 'sha256-hex',
      bitLength: 256,
      isValidSha256Format: true,
      summary:
        'Detected a 64-character hexadecimal string (256-bit SHA-256 cryptographic digest / fingerprint).',
      guidance:
        'Termux (com.termux) and Termux:API (com.termux.api) do not authenticate with API keys; they use Android com.termux.permission.RUN_COMMAND plus allow-external-apps=true. You can verify package signing certificates or token digests locally against SHA-256.',
    };
  }
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(clean) || /^sk-[0-9A-Za-z_-]{20,}$/.test(clean)) {
    return {
      kind: 'api-key-like',
      bitLength: clean.length * 6,
      isValidSha256Format: false,
      summary: 'Detected a cloud provider API key format. Keep cloud keys in Settings / server environment variables.',
      guidance: 'Do not embed cloud API keys in terminal scripts.',
    };
  }
  return {
    kind: 'unknown',
    bitLength: clean.length * 8,
    isValidSha256Format: false,
    summary: 'Unrecognized token or configuration value.',
    guidance: 'Verify format before saving or matching against SHA-256.',
  };
}

export async function verifyTextMatchesSha256Hex(
  candidateText: string,
  expectedDigestHex: string,
): Promise<boolean> {
  const cleanExpected = String(expectedDigestHex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanExpected)) return false;

  const bridge = getMobileBridge();
  if (bridge?.verifySha256Hex) {
    try {
      return Boolean(bridge.verifySha256Hex(candidateText, cleanExpected));
    } catch {
      /* fallback to SubtleCrypto below */
    }
  }

  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const encoded = new TextEncoder().encode(candidateText);
    const buf = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    const actualHex = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (actualHex.length !== cleanExpected.length) return false;
    let diff = 0;
    for (let i = 0; i < actualHex.length; i += 1) {
      diff |= actualHex.charCodeAt(i) ^ cleanExpected.charCodeAt(i);
    }
    return diff === 0;
  }
  return false;
}

export function readTermuxBridgeDiagnostics(hostEnv: HostToolchainStatus | null): TermuxBridgeDiagnostics {
  const bridge = getMobileBridge();
  if (bridge && typeof window !== 'undefined') {
    let rawInfo: Record<string, any> = {};
    if (bridge.getTermuxEnvironmentInfo) {
      try {
        rawInfo = JSON.parse(bridge.getTermuxEnvironmentInfo() || '{}');
      } catch {
        rawInfo = {};
      }
    }
    const termuxInstalled = Boolean(rawInfo.termuxInstalled ?? bridge.isTermuxInstalled?.());
    const termuxApiInstalled = Boolean(rawInfo.termuxApiInstalled ?? bridge.isTermuxApiInstalled?.());
    const runCommandPermissionGranted = Boolean(rawInfo.runCommandPermissionGranted);
    const rawExtStatus = String(rawInfo.allowExternalAppsStatus || 'unknown');
    const allowExternalAppsStatus: TermuxBridgeDiagnostics['allowExternalAppsStatus'] =
      rawExtStatus === 'configured' || rawExtStatus === 'blocked' ? rawExtStatus : 'unknown';
    const connectionStatus: TermuxBridgeDiagnostics['connectionStatus'] =
      !termuxInstalled
        ? 'unavailable'
        : runCommandPermissionGranted && allowExternalAppsStatus !== 'blocked'
          ? 'connected'
          : 'needs-setup';
    return {
      environment: 'android-apk',
      connectionStatus,
      termuxInstalled,
      termuxVersion: String(rawInfo.termuxVersion || (termuxInstalled ? 'installed' : 'not installed')),
      termuxApiInstalled,
      termuxApiVersion: String(rawInfo.termuxApiVersion || (termuxApiInstalled ? 'installed' : 'not installed')),
      runCommandPermissionGranted,
      allowExternalAppsStatus,
      androidSdk: Number(rawInfo.androidSdk || 0),
      androidRelease: String(rawInfo.androidRelease || 'Android'),
      supportedAbis: Array.isArray(rawInfo.supportedAbis) ? rawInfo.supportedAbis.map(String) : ['arm64-v8a'],
      termuxCertSha256: String(rawInfo.termuxCertSha256 || ''),
      allowExternalAppsNote:
        'Inside Termux run: mkdir -p ~/.termux && echo "allow-external-apps = true" >> ~/.termux/termux.properties && termux-reload-settings',
    };
  }

  return {
    environment: hostEnv ? 'server-host' : 'browser-only',
    connectionStatus: hostEnv?.hostMode === 'termux-host' ? 'connected' : hostEnv ? 'needs-setup' : 'unavailable',
    termuxInstalled: hostEnv?.hostMode === 'termux-host',
    termuxVersion: hostEnv?.tools?.pkg?.available ? hostEnv.tools.pkg.version : 'host-linux',
    termuxApiInstalled: false,
    termuxApiVersion: 'Android APK only',
    runCommandPermissionGranted: hostEnv?.hostMode === 'termux-host',
    allowExternalAppsStatus: hostEnv?.hostMode === 'termux-host' ? 'configured' : 'unknown',
    androidSdk: 0,
    androidRelease: hostEnv ? `${hostEnv.platform}/${hostEnv.arch}` : 'browser',
    supportedAbis: hostEnv ? [hostEnv.arch] : [],
    termuxCertSha256: '',
    allowExternalAppsNote:
      'Browser/server preview runs real Linux host CLIs cleanly; install Android APK + com.termux + com.termux.api for mobile hardware Termux:API bindings.',
  };
}

export function requestAndroidTermuxPermission(): Promise<{ granted: boolean }> {
  const bridge = getMobileBridge();
  if (!bridge?.requestTermuxPermission) {
    return Promise.resolve({ granted: false });
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.removeEventListener('myraa:native', handler as EventListener);
      resolve({ granted: false });
    }, 15_000);
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (detail?.type === 'termux-permission') {
        clearTimeout(timer);
        window.removeEventListener('myraa:native', handler as EventListener);
        resolve({ granted: Boolean(detail.granted) });
      }
    };
    window.addEventListener('myraa:native', handler as EventListener);
    try {
      bridge.requestTermuxPermission?.();
    } catch {
      clearTimeout(timer);
      window.removeEventListener('myraa:native', handler as EventListener);
      resolve({ granted: false });
    }
  });
}

export function isTermuxApiCommandName(cmdWord: string): boolean {
  const clean = cmdWord.trim().toLowerCase();
  return TERMUX_API_TOOLS.some((t) => t.command === clean) || clean.startsWith('termux-');
}
