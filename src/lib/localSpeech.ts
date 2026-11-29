/**
 * Local speech playback for on-demand / voice-initiated replies using browser SpeechSynthesis.
 */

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

export function speakLocally(
  text: string,
  onStart: () => void,
  onEnd: () => void,
  onError: (message: string) => void,
  options?: {
    preferredLanguage?: string;
    rate?: number;
    pitch?: number;
  },
): () => void {
  const clean = (text || '').trim().slice(0, 2400);
  if (!clean) return () => {};
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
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

  let cancelled = false;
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
    if (!cancelled) onStart();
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
    cancelled = true;
    window.speechSynthesis.cancel();
    finish();
  };
}
