/**
 * Natural speech playback for on-demand / voice-initiated replies.
 * Tries the natural Gemini TTS proxy endpoint (/api/tts) first when online,
 * with clean cancellation and graceful fallback to browser SpeechSynthesis.
 */

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function stopActiveTtsAudio(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      /* ignore */
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      /* ignore */
    }
    activeAudioUrl = null;
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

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

function speakWithBrowserSynthesis(
  clean: string,
  lang: string,
  onStart: () => void,
  onEnd: () => void,
  onError: (message: string) => void,
  cancelledRef: { current: boolean },
  rate = 1.0,
  pitchSemitones = 0,
): () => void {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    onError('Speech playback is unavailable on this browser. Text remains available.');
    return () => {};
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(clean.slice(0, 3000));
  const voices = window.speechSynthesis.getVoices();
  const shortLang = lang.slice(0, 2).toLowerCase();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase() && !v.localService) ??
    voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
    voices.find((v => v.lang.toLowerCase().startsWith(shortLang))) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));

  if (preferredVoice) {
    utterance.voice = preferredVoice;
    utterance.lang = preferredVoice.lang;
  } else {
    utterance.lang = lang;
  }
  utterance.rate = Math.max(0.65, Math.min(1.6, rate));
  utterance.pitch = 1.0 + Math.max(0, Math.min(5, pitchSemitones)) * 0.08;

  let finished = false;
  const finish = () => {
    if (!finished) {
      finished = true;
      clearTimeout(timer);
      onEnd();
    }
  };
  const timer = window.setTimeout(() => {
    window.speechSynthesis.cancel();
    finish();
  }, 120_000);

  utterance.onstart = () => {
    if (!cancelledRef.current) onStart();
  };
  utterance.onend = finish;
  utterance.onerror = (event) => {
    finish();
    if (!['canceled', 'interrupted'].includes(event.error)) {
      onError(`Speech playback failed (${event.error}). Text remains available.`);
    }
  };
  window.speechSynthesis.speak(utterance);
  return () => {
    cancelledRef.current = true;
    window.speechSynthesis.cancel();
    finish();
  };
}

export function speakLocally(
  text: string,
  onStart: () => void,
  onEnd: () => void,
  onError: (message: string) => void,
  options?: {
    voiceName?: string;
    preferredLanguage?: string;
    rate?: number;
    pitch?: number;
    preferCloudTts?: boolean;
  },
): () => void {
  const clean = (text || '').trim().slice(0, 2400);
  if (!clean) return () => {};

  const cancelledRef = { current: false };
  const abortController = new AbortController();
  let cleanupFallback: (() => void) | null = null;
  let ended = false;

  const safeEnd = () => {
    if (!ended) {
      ended = true;
      stopActiveTtsAudio();
      onEnd();
    }
  };

  stopActiveTtsAudio();
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }

  const lang = detectTtsLang(clean, options?.preferredLanguage || 'hi-IN');
  const tryCloud = options?.preferCloudTts !== false;

  if (tryCloud && typeof fetch === 'function') {
    void (async () => {
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            voiceName: options?.voiceName || 'Aoede',
            language: lang,
          }),
          signal: abortController.signal,
        });
        if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
        const payload = (await res.json()) as { ok?: boolean; audioBase64?: string; mimeType?: string };
        if (cancelledRef.current || !payload?.ok || !payload.audioBase64) {
          throw new Error('TTS payload unavailable');
        }
        const blob = base64ToBlob(payload.audioBase64, payload.mimeType || 'audio/wav');
        const url = URL.createObjectURL(blob);
        if (cancelledRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        activeAudioUrl = url;
        const audio = new Audio(url);
        audio.playbackRate = Math.max(0.75, Math.min(1.45, options?.rate ?? 1.0));
        activeAudioEl = audio;
        audio.onplay = () => {
          if (!cancelledRef.current) onStart();
        };
        audio.onended = safeEnd;
        audio.onerror = () => {
          stopActiveTtsAudio();
          if (!cancelledRef.current) {
            cleanupFallback = speakWithBrowserSynthesis(
              clean,
              lang,
              onStart,
              safeEnd,
              onError,
              cancelledRef,
              options?.rate,
              options?.pitch,
            );
          }
        };
        await audio.play();
      } catch {
        if (cancelledRef.current) return;
        cleanupFallback = speakWithBrowserSynthesis(
          clean,
          lang,
          onStart,
          safeEnd,
          onError,
          cancelledRef,
          options?.rate,
          options?.pitch,
        );
      }
    })();

    return () => {
      cancelledRef.current = true;
      abortController.abort();
      stopActiveTtsAudio();
      cleanupFallback?.();
      safeEnd();
    };
  }

  return speakWithBrowserSynthesis(
    clean,
    lang,
    onStart,
    safeEnd,
    onError,
    cancelledRef,
    options?.rate,
    options?.pitch,
  );
}
