import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const ANDROID_JAVA_FILES = [
  'android/app/src/main/java/com/myraa/mobile/GeminiAccess.java',
  'android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java',
  'android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java',
  'android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java',
  'android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java',
  'android/app/src/main/java/com/myraa/mobile/MainActivity.java',
];

test('Android Java sources stay strictly Java 8 & AndroidX-free and remove Auto Voice Reply files completely', async () => {
  await assert.rejects(fs.access('android/app/src/main/java/com/myraa/mobile/VoiceAudioContentProvider.java'));
  await assert.rejects(fs.access('android/app/src/main/java/com/myraa/mobile/WhatsAppVoiceSynthesizer.java'));

  const manifest = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  assert.doesNotMatch(manifest, /VoiceAudioContentProvider/);
  assert.doesNotMatch(manifest, /com\.myraa\.mobile\.voiceaudio/);
  assert.match(manifest, /android\.permission\.USE_BIOMETRIC/);

  for (const file of ANDROID_JAVA_FILES) {
    const src = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(src, /^import\s+androidx\./m, `${file} must not import AndroidX`);
    assert.doesNotMatch(src, /\bvar\s+[a-zA-Z_]/, `${file} must remain Java 8 (no var)`);
    assert.doesNotMatch(src, /\b(?:List|Map|Set)\.of\(/, `${file} must remain Java 8 (no List/Map/Set.of)`);
    assert.doesNotMatch(src, /\.isBlank\(\)/, `${file} must remain Java 8 (no String.isBlank)`);
  }
});

test('Auto Voice Reply is completely removed across Android, Bridge, Settings, Hub, and MobileApp while preserving main AI Voice', async () => {
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const fgJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const typesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const hubTsx = await fs.readFile('src/mobile/WhatsAppHubModal.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  const forbiddenVoiceAutoReply =
    /WhatsAppVoiceSynthesizer|VoiceAudioContentProvider|PendingVoiceDispatch|voiceReplyEnabled|voiceReplyVoiceName|voiceReplyAutoSend|KEY_VOICE_AUTOREPLY|AI Voice Auto-Reply|Auto-Share Audio|VOICE AUTO|playWhatsAppVoiceClip|sendPreparedWhatsAppVoiceClip|generateWhatsAppVoiceReplyNow|autoVoiceResponse|replyOutputMode|textReplyEnabled/;

  for (const content of [brainJava, fgJava, listenerJava, directJava, mainJava, typesTs, hubTsx, settingsTsx, appTsx]) {
    assert.doesNotMatch(content, forbiddenVoiceAutoReply);
  }

  // Preserved DARK MASK AI main Live Voice & Voice Settings
  assert.match(mainJava, /testAiVoice/);
  assert.match(mainJava, /authenticateBiometric/);
  assert.match(mainJava, /isBiometricAvailable/);
  assert.match(mainJava, /vibrateLight/);
});

test('WhatsApp Text Auto-Reply implements backlog catch-up, near-instant speed, strict language matching, and mood mirroring', async () => {
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');

  // Instant Flash-Lite routing & fast timeouts
  assert.match(geminiJava, /buildAutoReplyCandidateModels/);
  assert.match(geminiJava, /boolean\s+instantAutoReply/);
  assert.match(geminiJava, /BANGLISH_REGEX/);
  assert.match(geminiJava, /detectSenderBehavior/);
  assert.match(geminiJava, /"mirror"\.equals/);
  assert.match(geminiJava, /"casual"\.equals/);

  // Reliability & backlog catch-up + zero false sender cooldown drops
  assert.match(brainJava, /KEY_REPLY_SPEED/);
  assert.match(brainJava, /KEY_LANGUAGE_AUTO_DETECT/);
  assert.match(brainJava, /KEY_CATCH_UP_MISSED/);
  assert.match(brainJava, /shouldCatchUpOpenChat/);
  assert.match(brainJava, /wasMessageAlreadyReplied/);
  assert.doesNotMatch(brainJava, /SENDER_COOLDOWN_MS/);

  assert.match(listenerJava, /ACTION_SCAN_BACKLOG/);
  assert.match(listenerJava, /scanActiveNotificationsForBacklog/);
  assert.match(listenerJava, /Executors\.newFixedThreadPool\(5\)/);
  assert.match(listenerJava, /RemoteInput\.addResultsToIntent/);

  assert.match(directJava, /hasUnreadDividerAbove/);
  assert.match(directJava, /shouldCatchUpOpenChat/);
  assert.match(directJava, /35L/);
  assert.match(directJava, /40L/);

  assert.match(mainJava, /catchUpWhatsAppBacklog\(/);
  assert.match(mainJava, /replyToWhatsAppMessageNow\(/);
  assert.match(mainJava, /openWhatsAppChat\(/);
  assert.match(mainJava, /clearWhatsAppIncomingMessages\(/);
  assert.match(mainJava, /triggerWhatsAppBacklogScan\(/);
});

test('WhatsAppHubModal, MobileSettingsPanel, and MobileApp expose polished Text Auto-Reply UI & controls', async () => {
  const typesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const hubTsx = await fs.readFile('src/mobile/WhatsAppHubModal.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  assert.match(typesTs, /type WhatsAppReplySpeed = 'instant' \| 'balanced' \| 'thoughtful'/);
  assert.match(typesTs, /languageAutoDetect\?:\s*boolean/);
  assert.match(typesTs, /catchUpMissedEnabled\?:\s*boolean/);
  assert.match(typesTs, /catchUpWhatsAppBacklog\?\(\):\s*void/);
  assert.match(typesTs, /replyToWhatsAppMessageNow\?\(/);

  assert.match(hubTsx, /WhatsApp Text Auto-Reply/);
  assert.match(hubTsx, /Catch Up Missed Messages/);
  assert.match(hubTsx, /Reply Now/);
  assert.match(hubTsx, /Open in WhatsApp/);

  assert.match(settingsTsx, /Search settings/);
  assert.match(settingsTsx, /Enable WhatsApp Text Auto-Reply/);
  assert.match(settingsTsx, /Reply Speed/);
  assert.match(settingsTsx, /Auto-detect & match sender language/);
  assert.match(settingsTsx, /Catch up missed & unread messages/);
  assert.match(settingsTsx, /Tone Style/);
  assert.match(settingsTsx, /Mood Mirror/);
  assert.match(settingsTsx, /Biometric Unlock/);
  assert.match(settingsTsx, /2800/);

  assert.match(appTsx, /WhatsAppHubModal/);
  assert.match(appTsx, /CATCH UP/);
  assert.match(appTsx, /WA MESSAGES/);
  assert.match(appTsx, /Primary app sections/);
  assert.match(appTsx, /Suggested prompts/);
  assert.match(appTsx, /Unlock with Biometrics/);
  assert.match(appTsx, /PINNED_HISTORY_STORAGE_KEY/);
  assert.match(appTsx, /Grant Recommended Permissions/);
});
