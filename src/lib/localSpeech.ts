/**
 * Natural Gemini speech playback for non-live replies matching Live Voice quality,
 * with automatic browser SpeechSynthesis fallback when offline or without a server.
 */

import { PitchShifter } from './audio';

export interface SpeakLocallyOptions {
  preferredLanguage?: string;
  rate?: number;
  pitch?: number;
  voiceName?: string;
}

let activeStop: (() => void) | null = null;

function detectTtsLang(text: string, preferred = 'hi-IN'): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  const lower = text.toLowerCase();
  const bnMatches =
    lower.match(/\b(kemon|korcho|korchi|korbo|koro|bhalo|valo|achen|acho|achi|ami|tumi|apni|amake|tomake|amar|tomar|kothay|ekhon|ajke|hoyeche|hobe|jabo|bolcho|bolchi|dao|nao|dhonnobad|nomoshkar)\b/g)
      ?.length ?? 0;
  const hiMatches =
    lower.match(/\b(kya|kaise|kaisa|kaisi|hai|hain|hoon|hu|haan|nahi|mujhe|mera|meri|tum|aap|karo|theek|thik|bhai|accha|namaste|shukriya|batao|samjhao|kaun|kyun|abhi)\b/g)
      ?.length ?? 0;
  if (bnMatches > 0 && bnMatches >= hiMatches) return 'bn-IN';
  if (hiMatches > 0 && hiMatches > bnMatches) return 'hi-IN';
  return preferred === 'en-US' ? 'en-US' : 'en-IN';
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function extractPcm16FromAudioBytes(
  bytes: Uint8Array,
  mimeType: string,
): { samples: Float32Array; sampleRate: number } {
  const rateMatch = /rate=(\d+)/i.exec(mimeType || '');
  let sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]))) : 24000;
  let pcmStart = 0;
  let pcmLength = bytes.byteLength;

  if (
    bytes.byteLength >= 44 &&
    readFourCC(bytes, 0) === 'RIFF' &&
    readFourCC(bytes, 8) === 'WAVE'
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 12;
    while (offset + 8 <= bytes.byteLength) {
      const chunkId = readFourCC(bytes, offset);
      const chunkSize = view.getUint32(offset + 4, true);
      const bodyStart = offset + 8;
      if (chunkId === 'fmt ' && bodyStart + 16 <= bytes.byteLength) {
        const parsedRate = view.getUint32(bodyStart + 4, true);
        if (parsedRate >= 8000 && parsedRate <= 96000) {
          sampleRate = parsedRate;
        }
      } else if (chunkId === 'data' && bodyStart <= bytes.byteLength) {
        pcmStart = bodyStart;
        pcmLength = Math.min(chunkSize, bytes.byteLength - bodyStart);
        break;
      }
      offset = bodyStart + chunkSize + (chunkSize & 1);
    }
  }

  const usableBytes = pcmLength - (pcmLength % 2);
  const sampleCount = usableBytes / 2;
  const samples = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset + pcmStart, usableBytes);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return { samples, sampleRate };
}

function speakWithBrowserFallback(
  clean: string,
  onStart: () => void,
  onError: (message: string) => void,
  finish: () => void,
  isCancelled: () => boolean,
  options?: SpeakLocallyOptions,
): () => void {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    finish();
    onError('Speech playback is unavailable on this browser. Text remains available.');
    return () => {};
  }

  window.speechSynthesis.cancel();
  const lang = detectTtsLang(clean, options?.preferredLanguage || 'hi-IN');
  const utterance = new SpeechSynthesisUtterance(clean);
  const voices = window.speechSynthesis.getVoices();
  const shortLang = lang.slice(0, 2).toLowerCase();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase() && !v.localService) ??
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(shortLang)) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));

  if (preferredVoice) {
    utterance.voice = preferredVoice;
    utterance.lang = preferredVoice.lang;
  } else {
    utterance.lang = lang;
  }
  utterance.rate = Math.max(0.65, Math.min(1.6, options?.rate ?? 1.0));
  utterance.pitch = 1.0 + Math.max(0, Math.min(5, options?.pitch ?? 0)) * 0.08;

  const timer = window.setTimeout(() => {
    window.speechSynthesis.cancel();
    finish();
  }, 120_000);

  utterance.onstart = () => {
    if (!isCancelled()) onStart();
  };
  utterance.onend = () => {
    clearTimeout(timer);
    finish();
  };
  utterance.onerror = (event) => {
    clearTimeout(timer);
    finish();
    if (!['canceled', 'interrupted'].includes(event.error)) {
      onError(`Speech playback failed (${event.error}). Text remains available.`);
    }
  };

  window.speechSynthesis.speak(utterance);
  return () => {
    clearTimeout(timer);
    window.speechSynthesis.cancel();
  };
}

export function speakLocally(
  text: string,
  onStart: () => void,
  onEnd: () => void,
  onError: (message: string) => void,
  options?: SpeakLocallyOptions,
): () => void {
  const clean = (text || '').trim().slice(0, 2400);
  if (!clean) return () => {};

  if (activeStop) {
    const prevStop = activeStop;
    activeStop = null;
    prevStop();
  }

  let cancelled = false;
  let finished = false;
  const abortController = new AbortController();
  let audioCtx: AudioContext | null = null;
  let activeSource: AudioBufferSourceNode | null = null;
  let fallbackCancel: (() => void) | null = null;
  let playbackTimer: number | null = null;

  const cleanupAudio = () => {
    if (playbackTimer !== null) {
      clearTimeout(playbackTimer);
      playbackTimer = null;
    }
    if (activeSource) {
      try {
        activeSource.onended = null;
        activeSource.stop();
        activeSource.disconnect();
      } catch {
        // ignore stopped source
      }
      activeSource = null;
    }
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      void ctx.close().catch(() => {});
    }
  };

  const finish = () => {
    if (!finished) {
      finished = true;
      if (activeStop === stop) activeStop = null;
      cleanupAudio();
      onEnd();
    }
  };

  const stop = () => {
    cancelled = true;
    abortController.abort();
    if (fallbackCancel) {
      fallbackCancel();
      fallbackCancel = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    finish();
  };

  activeStop = stop;

  const canUseWebAudio =
    typeof window !== 'undefined' &&
    (typeof window.AudioContext !== 'undefined' ||
      typeof (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext !== 'undefined');

  const canTryServerTts =
    canUseWebAudio &&
    typeof fetch === 'function' &&
    typeof window.location?.protocol === 'string' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    window.location.hostname !== 'appassets.androidplatform.net';

  const startFallback = () => {
    if (cancelled) return;
    fallbackCancel = speakWithBrowserFallback(
      clean,
      onStart,
      onError,
      finish,
      () => cancelled,
      options,
    );
  };

  if (!canTryServerTts) {
    startFallback();
    return stop;
  }

  void (async () => {
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          ...(options?.voiceName ? { voiceName: options.voiceName } : {}),
        }),
        signal: abortController.signal,
      });
      if (!response.ok) throw new Error(`TTS HTTP ${response.status}`);
      const payload = (await response.json()) as {
        audioBase64?: string;
        mimeType?: string;
      };
      if (cancelled || !payload?.audioBase64) throw new Error('Empty TTS audio');

      const bytes = decodeBase64Bytes(payload.audioBase64);
      const { samples, sampleRate } = extractPcm16FromAudioBytes(bytes, payload.mimeType || 'audio/pcm');
      if (samples.length === 0 || cancelled) throw new Error('Empty decoded PCM');

      const pitchSteps = Math.max(0, Math.min(5, options?.pitch ?? 0));
      const processed =
        pitchSteps > 0 ? new PitchShifter(1 + pitchSteps * 0.045, sampleRate).process(samples) : samples;

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtxCtor({ sampleRate });
      audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (cancelled) {
        cleanupAudio();
        return;
      }

      const audioBuffer = ctx.createBuffer(1, processed.length, sampleRate);
      audioBuffer.copyToChannel(processed, 0);
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.playbackRate.value = Math.max(0.7, Math.min(1.5, options?.rate ?? 1.0));
      source.connect(ctx.destination);
      activeSource = source;
      source.onended = finish;
      playbackTimer = window.setTimeout(finish, 120_000);
      onStart();
      source.start();
    } catch {
      cleanupAudio();
      if (!cancelled) {
        startFallback();
      }
    }
  })();

  return stop;
}

