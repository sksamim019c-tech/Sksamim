import { getMobileBridge } from '../mobileTypes';

/**
 * Strictly on-device voice speaker profile ("Only My Voice").
 * Stored ONLY locally in Android SharedPreferences / localStorage and NEVER uploaded.
 */
export interface OnDeviceSpeakerProfile {
  version: 1;
  createdAt: number;
  deviceOnly: true;
  centroidMean: number;
  zcrMean: number;
  lowRatioMean: number;
  midRatioMean: number;
  highRatioMean: number;
  pitchHzMean: number;
  sampleCount: number;
}

export interface SpeakerFeatureSample {
  rms: number;
  zcr: number;
  centroid: number;
  lowRatio: number;
  midRatio: number;
  highRatio: number;
  pitchHz: number;
}

const SPEAKER_PROFILE_STORAGE_KEY = 'darkmask.agent.voice_profile.v1';
const VOICE_LOCK_ENABLED_KEY = 'darkmask.agent.only_my_voice.v1';
const VOICE_PROFILE_PROMPT_DISMISSED_KEY = 'darkmask.agent.voice_profile_dismissed.v1';

export function loadOnDeviceSpeakerProfile(): OnDeviceSpeakerProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const bridge = getMobileBridge();
    const raw = bridge?.getVoiceProfile?.() || window.localStorage.getItem(SPEAKER_PROFILE_STORAGE_KEY) || '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OnDeviceSpeakerProfile;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.deviceOnly === true &&
      typeof parsed.centroidMean === 'number' &&
      typeof parsed.pitchHzMean === 'number' &&
      parsed.sampleCount >= 3
    ) {
      return parsed;
    }
  } catch {
    /* ignore malformed local profile */
  }
  return null;
}

export function saveOnDeviceSpeakerProfile(profile: OnDeviceSpeakerProfile): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({ ...profile, deviceOnly: true, version: 1 });
  try {
    window.localStorage.setItem(SPEAKER_PROFILE_STORAGE_KEY, serialized);
  } catch {
    /* ignore */
  }
  try {
    getMobileBridge()?.saveVoiceProfile?.(serialized);
  } catch {
    /* ignore */
  }
}

export function clearOnDeviceSpeakerProfile(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SPEAKER_PROFILE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  try {
    getMobileBridge()?.clearVoiceProfile?.();
  } catch {
    /* ignore */
  }
}

export function isOnlyMyVoiceEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(VOICE_LOCK_ENABLED_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    /* ignore */
  }
  return Boolean(loadOnDeviceSpeakerProfile());
}

export function setOnlyMyVoiceEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_LOCK_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    /* ignore */
  }
}

export function wasVoiceProfileOnboardingDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(VOICE_PROFILE_PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setVoiceProfileOnboardingDismissed(dismissed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_PROFILE_PROMPT_DISMISSED_KEY, dismissed ? 'true' : 'false');
  } catch {
    /* ignore */
  }
}

/**
 * Estimates fundamental pitch (Hz) over speech range (75Hz..340Hz) using bounded autocorrelation.
 */
export function estimatePitchHz(samples: Float32Array, sampleRate = 16000): number {
  const n = Math.min(samples.length, 1024);
  if (n < 128) return 150;
  const minLag = Math.max(20, Math.floor(sampleRate / 340));
  const maxLag = Math.min(n - 2, Math.floor(sampleRate / 75));
  let bestLag = minLag;
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let sum = 0;
    for (let i = 0; i < n - lag; i += 2) {
      sum += samples[i] * samples[i + lag];
    }
    if (sum > bestCorr) {
      bestCorr = sum;
      bestLag = lag;
    }
  }
  if (bestLag <= 0) return 150;
  return Math.max(70, Math.min(360, Math.round(sampleRate / bestLag)));
}

/**
 * Extracts a compact acoustic frame sample directly on-device from time-domain PCM & FFT bins.
 */
export function extractSpeakerSample(
  timeDomain: Float32Array,
  freqBins?: Uint8Array | null,
  sampleRate = 16000,
): SpeakerFeatureSample | null {
  if (!timeDomain || timeDomain.length === 0) return null;
  let energy = 0;
  let crossings = 0;
  let prev = timeDomain[0] || 0;
  for (let i = 0; i < timeDomain.length; i += 1) {
    const v = timeDomain[i];
    energy += v * v;
    if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) crossings += 1;
    prev = v;
  }
  const rms = Math.sqrt(energy / timeDomain.length);
  if (rms < 0.012) return null;
  const zcr = crossings / timeDomain.length;
  const pitchHz = estimatePitchHz(timeDomain, sampleRate);

  let centroid = 0.28;
  let lowRatio = 0.52;
  let midRatio = 0.34;
  let highRatio = 0.14;

  if (freqBins && freqBins.length >= 16) {
    const len = freqBins.length;
    let totalMag = 1e-6;
    let weightedSum = 0;
    let lowSum = 0;
    let midSum = 0;
    let highSum = 0;
    const lowEnd = Math.floor(len * 0.2);
    const midEnd = Math.floor(len * 0.6);

    for (let i = 0; i < len; i += 1) {
      const mag = freqBins[i];
      totalMag += mag;
      weightedSum += i * mag;
      if (i < lowEnd) lowSum += mag;
      else if (i < midEnd) midSum += mag;
      else highSum += mag;
    }
    centroid = weightedSum / (totalMag * len);
    lowRatio = lowSum / totalMag;
    midRatio = midSum / totalMag;
    highRatio = highSum / totalMag;
  }

  return { rms, zcr, centroid, lowRatio, midRatio, highRatio, pitchHz };
}

export function buildSpeakerProfileFromSamples(samples: SpeakerFeatureSample[]): OnDeviceSpeakerProfile | null {
  const voiced = samples.filter((s) => s.rms >= 0.014);
  if (voiced.length < 3) return null;
  const count = voiced.length;
  const mean = (fn: (s: SpeakerFeatureSample) => number) =>
    voiced.reduce((acc, s) => acc + fn(s), 0) / count;

  return {
    version: 1,
    createdAt: Date.now(),
    deviceOnly: true,
    centroidMean: Number(mean((s) => s.centroid).toFixed(4)),
    zcrMean: Number(mean((s) => s.zcr).toFixed(4)),
    lowRatioMean: Number(mean((s) => s.lowRatio).toFixed(4)),
    midRatioMean: Number(mean((s) => s.midRatio).toFixed(4)),
    highRatioMean: Number(mean((s) => s.highRatio).toFixed(4)),
    pitchHzMean: Math.round(mean((s) => s.pitchHz)),
    sampleCount: count,
  };
}

/**
 * Compares live incoming vocal sample against the saved on-device speaker fingerprint.
 * Uses pitch proximity + spectral band envelope similarity so background TV or distant voices are rejected cleanly.
 */
export function verifySpeakerMatch(
  sample: SpeakerFeatureSample,
  profile: OnDeviceSpeakerProfile,
): { matched: boolean; score: number; reason: string } {
  const pitchDiff = Math.abs(sample.pitchHz - profile.pitchHzMean);
  const pitchScore = Math.max(0, 1 - pitchDiff / Math.max(95, profile.pitchHzMean * 0.65));

  const envDist =
    Math.abs(sample.lowRatio - profile.lowRatioMean) +
    Math.abs(sample.midRatio - profile.midRatioMean) +
    Math.abs(sample.highRatio - profile.highRatioMean) +
    Math.abs(sample.centroid - profile.centroidMean) * 1.4 +
    Math.abs(sample.zcr - profile.zcrMean) * 1.6;
  const specScore = Math.max(0, 1 - envDist / 1.45);

  const combined = Number((pitchScore * 0.45 + specScore * 0.55).toFixed(3));
  const matched = combined >= 0.48;
  return {
    matched,
    score: combined,
    reason: matched ? 'speaker-verified' : 'background-speaker-rejected',
  };
}

/**
 * Adaptive near-field speech check: separates close-to-mic human speech from distant TV / ambient chatter.
 */
export function evaluateNearFieldVoice(
  rms: number,
  noiseFloor: number,
): { accepted: boolean; threshold: number; snr: number } {
  const clampedFloor = Math.max(0.0015, Math.min(0.045, noiseFloor));
  const adaptiveThreshold = Math.max(0.0085, Math.min(0.06, clampedFloor * 2.35));
  const snr = rms / clampedFloor;
  return {
    accepted: rms >= adaptiveThreshold && snr >= 1.55,
    threshold: adaptiveThreshold,
    snr: Number(snr.toFixed(2)),
  };
}
