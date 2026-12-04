import type { StudioVoiceSettings } from './types';

export interface VoiceClarityEvaluation {
  clear: boolean;
  reason?: string;
  clarificationPrompt?: string;
}

const FILLER_ONLY_REGEX = /^(?:um+|uh+|hmm+|hm+|ah+|er+|like|hello|hey|ok|okay|haan|han|hmmm|arey|oye|wait|just|the|a|an)$/i;

/**
 * Evaluate whether recognized speech represents an actionable coding instruction
 * or ambiguous/background noise that needs clarification before running AI edits.
 */
export function evaluateVoiceClarity(
  transcript: string,
  confidence = -1,
): VoiceClarityEvaluation {
  const text = String(transcript || '').trim();
  if (!text || text.length < 3) {
    return {
      clear: false,
      reason: 'empty_or_too_short',
      clarificationPrompt: 'I missed that clearly. Could you repeat your coding instruction?',
    };
  }

  if (confidence >= 0 && confidence < 0.42) {
    return {
      clear: false,
      reason: 'low_confidence',
      clarificationPrompt: `I heard "${text}", but background noise made it uncertain. Did you want me to run that in Coding Studio?`,
    };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 1 && FILLER_ONLY_REGEX.test(words[0])) {
    return {
      clear: false,
      reason: 'filler_or_ambient',
      clarificationPrompt: 'Please share the full coding task or question you want help with.',
    };
  }

  return { clear: true };
}

export interface BrowserMicMonitor {
  stop: () => void;
}

/**
 * Real Web Audio microphone monitor with AEC, NS, AGC and RMS speech-energy VAD
 * for browser preview & web-side barge-in/noise-floor monitoring.
 */
export async function startBrowserVadMonitor(
  settings: StudioVoiceSettings,
  callbacks: {
    onLevel: (rmsNormalized: number, speechDetected: boolean) => void;
    onPermissionError: (message: string) => void;
  },
): Promise<BrowserMicMonitor | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    callbacks.onPermissionError('Microphone access API is unavailable in this browser.');
    return null;
  }

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let rafId = 0;
  let stopped = false;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: settings.echoCancellation,
        noiseSuppression: settings.noiseSuppression,
        autoGainControl: settings.autoGainControl,
        channelCount: 1,
      },
    });
  } catch (err: any) {
    const msg =
      err?.name === 'NotAllowedError'
        ? 'Microphone permission was denied. Allow microphone access in browser/device settings.'
        : `Could not open microphone: ${err?.message || err}`;
    callbacks.onPermissionError(msg);
    return null;
  }

  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new Ctx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);

    const data = new Float32Array(analyser.fftSize);
    // Higher sensitivity lowers threshold so quieter speech triggers, lower sensitivity rejects background chatter
    const threshold = Math.max(0.012, 0.08 - (settings.vadSensitivity / 100) * 0.062);

    const tick = () => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i] * data[i];
      }
      const rms = Math.sqrt(sum / data.length);
      const norm = Math.min(1, rms / 0.16);
      callbacks.onLevel(norm, rms >= threshold);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  } catch {
    /* still keep stream cleanable */
  }

  return {
    stop: () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    },
  };
}
