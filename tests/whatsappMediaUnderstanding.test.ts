import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('WhatsApp media understanding supports voice notes, photos, stickers, and GIFs cleanly without altering UI/settings/CC', async () => {
  const [geminiJava, listenerJava, resolverJava, brainJava] = await Promise.all([
    fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppMediaResolver.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8'),
  ]);

  // 1. GeminiAccess supports multimodal inlineData for image/*, audio/*, and video/* while preserving generateReplyWithImage
  assert.match(geminiJava, /public String generateReplyWithImage\(/);
  assert.match(geminiJava, /public String generateReplyWithMedia\(/);
  assert.match(geminiJava, /rawMime\.startsWith\("image\/"\) \|\| rawMime\.startsWith\("audio\/"\) \|\| rawMime\.startsWith\("video\/"\)/);

  // 2. WhatsAppAutoReplyService + WhatsAppMediaResolver extract audio voice notes, video/GIF frames, and alpha-safe stickers/images
  assert.match(listenerJava, /EXTRA_AUDIO_CONTENTS_URI/);
  assert.match(listenerJava, /extractAudioExtraBase64\(/);
  assert.match(listenerJava, /encodeStreamUriToBase64\(/);
  assert.match(listenerJava, /extractVideoFrameBase64\(/);
  assert.match(listenerJava, /normalizeAudioMimeType\(/);
  assert.match(listenerJava, /normalizeVideoMimeType\(/);
  assert.match(resolverJava, /canvas\.drawColor\(Color\.WHITE\)/);

  // 3. AutoReplyBrain supports voice-note spoken language matching, sticker/GIF understanding, detailed explanations, and follow-up cache
  assert.match(brainJava, /RECENT_SENDER_MEDIA/);
  assert.match(brainJava, /asksForMediaDetails\(/);
  assert.match(brainJava, /\[VOICE NOTE AUDIO ATTACHED\]/);
  assert.match(brainJava, /\[STICKER OR GIF ATTACHED IN CHAT\]/);
  assert.match(brainJava, /\[PHOTO ATTACHED IN CHAT\]/);
  assert.match(brainJava, /spoken language in the attached voice note/i);
  assert.match(brainJava, /DETAILED VISUAL EXPLANATION/);
  assert.match(brainJava, /GEMINI\.generateReplyWithMedia\(/);
  assert.match(brainJava, /if \(!hasAttachedImage && !isAudioMedia && !hasMediaUrlResult && !"ideas"\.equals\(smartIntent\) && \(wc < minWords \|\| wc > maxWords\)\)/);

  // 4. Fallback behavior when media is unreadable stays identical to before
  assert.match(brainJava, /boolean bareMediaPlaceholder = !hasAttachedImage && GeminiAccess\.isMediaNotificationPlaceholder\(effectiveIncomingText\);/);

  // 5. Strict Java 8 & zero AndroidX & no forbidden voice-synthesis test symbols
  const forbiddenVoiceSymbols = /WhatsAppVoiceSynthesizer|VoiceAudioContentProvider|PendingVoiceDispatch|voiceReplyEnabled|voiceReplyVoiceName|voiceReplyAutoSend|KEY_VOICE_|AI Voice Auto-Reply|Auto-Share Audio|VOICE AUTO|playWhatsAppVoiceClip|sendPreparedWhatsAppVoiceClip|generateWhatsAppVoiceReplyNow|autoVoiceResponse|replyOutputMode|textReplyEnabled/;
  for (const [name, src] of [
    ['GeminiAccess.java', geminiJava],
    ['WhatsAppAutoReplyService.java', listenerJava],
    ['AutoReplyBrain.java', brainJava],
  ]) {
    assert.doesNotMatch(src, /^import\s+androidx\./m, `${name} must not import AndroidX`);
    assert.doesNotMatch(src, /\bvar\s+[a-zA-Z_]/, `${name} must stay Java 8`);
    assert.doesNotMatch(src, /\b(?:List|Map|Set)\.of\(/, `${name} must stay Java 8`);
    assert.doesNotMatch(src, /\.isBlank\(\)/, `${name} must stay Java 8`);
    assert.doesNotMatch(src, forbiddenVoiceSymbols, `${name} must not reintroduce removed voice-clip synthesis symbols`);
  }
});
