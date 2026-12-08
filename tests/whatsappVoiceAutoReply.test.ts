import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const ANDROID_JAVA_FILES = [
  'android/app/src/main/java/com/myraa/mobile/VoiceAudioContentProvider.java',
  'android/app/src/main/java/com/myraa/mobile/WhatsAppVoiceSynthesizer.java',
  'android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java',
  'android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java',
  'android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java',
  'android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java',
  'android/app/src/main/java/com/myraa/mobile/MainActivity.java',
];

test('Android Java sources stay strictly Java 8 & AndroidX-free while registering VoiceAudioContentProvider', async () => {
  const manifest = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  assert.match(manifest, /android:name="\.VoiceAudioContentProvider"/);
  assert.match(manifest, /android:authorities="com\.myraa\.mobile\.voiceaudio"/);
  assert.match(manifest, /android:exported="false"/);
  assert.match(manifest, /android:grantUriPermissions="true"/);

  for (const file of ANDROID_JAVA_FILES) {
    const src = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(src, /^import\s+androidx\./m, `${file} must not import AndroidX`);
    assert.doesNotMatch(src, /\bvar\s+[a-zA-Z_]/, `${file} must remain Java 8 (no var)`);
    assert.doesNotMatch(src, /\b(?:List|Map|Set)\.of\(/, `${file} must remain Java 8 (no List/Map/Set.of)`);
    assert.doesNotMatch(src, /\.isBlank\(\)/, `${file} must remain Java 8 (no String.isBlank)`);
  }
});

test('VoiceAudioContentProvider enforces read-only directory sandboxing and MediaCodec/Gemini neural voice synthesis', async () => {
  const providerJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/VoiceAudioContentProvider.java',
    'utf8',
  );
  const synthJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/WhatsAppVoiceSynthesizer.java',
    'utf8',
  );

  assert.match(providerJava, /DIR_NAME\s*=\s*"wa_voice_replies"/);
  assert.match(providerJava, /contains\("\.\."\)/);
  assert.match(providerJava, /getCanonicalFile\(\)/);
  assert.match(providerJava, /SecurityException/);
  assert.match(providerJava, /UnsupportedOperationException/);
  assert.match(providerJava, /OpenableColumns\.DISPLAY_NAME/);
  assert.match(providerJava, /OpenableColumns\.SIZE/);

  assert.match(synthJava, /engine\.synthesizeSpeech/);
  assert.match(synthJava, /MediaCodec/);
  assert.match(synthJava, /MediaMuxer/);
  assert.match(synthJava, /MIMETYPE_AUDIO_AAC/);
  assert.match(synthJava, /\.m4a/);
  assert.match(synthJava, /\.wav/);
  assert.match(synthJava, /pruneOldClips/);
});

test('Voice Auto-Reply & Incoming Messages Hub work independently while preserving Text Auto-Reply untouched', async () => {
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const fgJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java',
    'utf8',
  );
  const listenerJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java',
    'utf8',
  );
  const directJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java',
    'utf8',
  );

  assert.match(brainJava, /KEY_VOICE_AUTOREPLY_ENABLED/);
  assert.match(brainJava, /KEY_VOICE_AUTOREPLY_AUTOSEND/);
  assert.match(brainJava, /KEY_VOICE_REPLY_NAME/);
  assert.match(brainJava, /KEY_INCOMING_CAPTURE_ENABLED/);
  assert.match(brainJava, /KEY_INCOMING_MESSAGES_JSON/);
  assert.match(brainJava, /resolveVoiceReplyName/);
  assert.match(brainJava, /buildVoiceShareIntent/);
  assert.match(brainJava, /upsertIncomingMessage/);

  assert.match(fgJava, /isVoiceAutoReplyEnabled/);
  assert.match(fgJava, /anyReplyEnabled/);

  assert.match(listenerJava, /!textActive && !voiceActive && !captureActive/);
  assert.match(listenerJava, /WhatsAppVoiceSynthesizer\.synthesizeVoiceReply/);
  assert.match(listenerJava, /resolveVoiceReplyName/);
  assert.match(listenerJava, /RemoteInput\.addResultsToIntent/);

  const voiceIdx = directJava.indexOf('handlePendingVoiceDispatch(');
  const textGateIdx = directJava.indexOf('"whatsappAutoReplyEnabled"');
  assert.ok(voiceIdx > 0, 'WhatsAppDirectReplyService must handle pending voice dispatch');
  assert.ok(textGateIdx > 0, 'WhatsAppDirectReplyService must preserve whatsappAutoReplyEnabled check for text direct reply');
  assert.ok(voiceIdx < textGateIdx, 'Pending voice dispatch must run before text-only whatsappAutoReplyEnabled gate');
});

test('MainActivity, mobileTypes, Settings, and WhatsAppHubModal keep voice synced and forbid collision identifiers', async () => {
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const typesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const hubTsx = await fs.readFile('src/mobile/WhatsAppHubModal.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  for (const content of [mainJava, typesTs, hubTsx, settingsTsx, appTsx]) {
    assert.doesNotMatch(content, /autoVoiceResponse|replyOutputMode|textReplyEnabled/);
  }

  assert.match(mainJava, /playWhatsAppVoiceClip/);
  assert.match(mainJava, /sendPreparedWhatsAppVoiceClip/);
  assert.match(mainJava, /generateWhatsAppVoiceReplyNow/);
  assert.match(mainJava, /openWhatsAppChat/);
  assert.match(mainJava, /clearWhatsAppIncomingMessages/);

  assert.match(typesTs, /interface WhatsAppIncomingMessageItem/);
  assert.match(typesTs, /voiceReplyEnabled\?:\s*boolean/);
  assert.match(typesTs, /voiceReplyVoiceName\?:\s*string/);
  assert.match(typesTs, /incomingMessages\?:\s*WhatsAppIncomingMessageItem\[\]/);

  assert.match(hubTsx, /Text Auto-Reply/);
  assert.match(hubTsx, /AI Voice Auto-Reply/);
  assert.match(hubTsx, /Open in WhatsApp/);
  assert.match(hubTsx, /Play Voice/);
  assert.match(hubTsx, /Send AI Voice/);

  assert.match(settingsTsx, /Enable AI Voice Auto-Reply/);
  assert.match(settingsTsx, /Auto-Reply AI Voice/);
  assert.match(settingsTsx, /voiceReplyVoiceName/);

  assert.match(appTsx, /WhatsAppHubModal/);
  assert.match(appTsx, /VOICE AUTO: ON/);
  assert.match(appTsx, /WA MESSAGES/);
});

test('enforces voice TTS fallback, one-tap dependency activation, Settings directory, Home bottom nav, and biometrics', async () => {
  const synthJava = await fs.readFile(
    'android/app/src/main/java/com/myraa/mobile/WhatsAppVoiceSynthesizer.java',
    'utf8',
  );
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const manifestXml = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');

  assert.match(manifestXml, /android\.permission\.USE_BIOMETRIC/);
  assert.match(synthJava, /synthesizeWithAndroidTtsFile/);
  assert.match(synthJava, /fallbackUsed/);
  assert.match(synthJava, /failure\.status\s*==\s*401/);
  assert.doesNotMatch(synthJava, /httpStatus/);

  assert.match(mainJava, /wasVoiceReplyEnabled/);
  assert.match(mainJava, /authenticateBiometric/);
  assert.match(mainJava, /isBiometricAvailable/);
  assert.match(mainJava, /vibrateLight/);

  assert.match(settingsTsx, /Search settings/);
  assert.match(settingsTsx, /Advanced Voice Delivery Options/);
  assert.match(settingsTsx, /Biometric Unlock/);
  assert.match(settingsTsx, /2800/);

  assert.match(appTsx, /Primary app sections/);
  assert.match(appTsx, /Suggested prompts/);
  assert.match(appTsx, /Unlock with Biometrics/);
  assert.match(appTsx, /PINNED_HISTORY_STORAGE_KEY/);
  assert.match(appTsx, /Grant Recommended Permissions/);
});

