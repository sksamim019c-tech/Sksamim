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

test('Auto Voice Reply remains completely removed while preserving main AI Voice & Biometrics', async () => {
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
    /WhatsAppVoiceSynthesizer|VoiceAudioContentProvider|PendingVoiceDispatch|voiceReplyEnabled|voiceReplyVoiceName|voiceReplyAutoSend|KEY_VOICE_|AI Voice Auto-Reply|Auto-Share Audio|VOICE AUTO|playWhatsAppVoiceClip|sendPreparedWhatsAppVoiceClip|generateWhatsAppVoiceReplyNow|autoVoiceResponse|replyOutputMode|textReplyEnabled/;

  for (const content of [brainJava, fgJava, listenerJava, directJava, mainJava, typesTs, hubTsx, settingsTsx, appTsx]) {
    assert.doesNotMatch(content, forbiddenVoiceAutoReply);
  }

  assert.match(mainJava, /testAiVoice/);
  assert.match(mainJava, /authenticateBiometric/);
  assert.match(mainJava, /isBiometricAvailable/);
  assert.match(mainJava, /vibrateLight/);
});

test('Task 1 & 3: Zero duplicate/missed reply engine, retry queue, skip logs, and Mood Mirror conversation quality', async () => {
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');

  // Instant Flash-Lite routing, Mood Mirror & verbose long-conversation helper
  assert.match(geminiJava, /buildAutoReplyCandidateModels/);
  assert.match(geminiJava, /boolean\s+instantAutoReply/);
  assert.match(geminiJava, /BANGLISH_REGEX/);
  assert.match(geminiJava, /detectSenderBehavior/);
  assert.match(geminiJava, /"mirror"\.equals/);
  assert.match(geminiJava, /"casual"\.equals/);
  assert.match(geminiJava, /"funny"\.equals/);
  assert.match(geminiJava, /"roast"\.equals/);
  assert.match(geminiJava, /isVerboseConversationMessage\(/);

  // Persistent dedup fingerprints + exponential retry queue + skip logs + Mood Mirror default
  assert.match(brainJava, /DEFAULT_AUTOREPLY_TONE\s*=\s*"mirror"/);
  assert.match(brainJava, /KEY_REPLIED_IDS_JSON/);
  assert.match(brainJava, /KEY_RETRY_QUEUE_JSON/);
  assert.match(brainJava, /buildMessageFingerprint\(/);
  assert.match(brainJava, /wasMessageAlreadyReplied/);
  assert.match(brainJava, /recordRepliedFingerprintLocked/);
  assert.match(brainJava, /enqueueRetryItem/);
  assert.match(brainJava, /popDueRetryItems/);
  assert.match(brainJava, /removeFromRetryQueue/);
  assert.match(brainJava, /getRetryQueueCount/);
  assert.match(brainJava, /recordSkipEvent/);
  assert.doesNotMatch(brainJava, /SENDER_COOLDOWN_MS/);

  // Listener: backlog scan + retry scheduler + oldest-first sorting + 1-tap Draft Approve
  assert.match(listenerJava, /ACTION_SCAN_BACKLOG/);
  assert.match(listenerJava, /ACTION_APPROVE_DRAFT/);
  assert.match(listenerJava, /scanActiveNotificationsForBacklog/);
  assert.match(listenerJava, /drainRetryQueue/);
  assert.match(listenerJava, /Arrays\.sort\(/);
  assert.match(listenerJava, /Executors\.newFixedThreadPool\(5\)/);
  assert.match(listenerJava, /RemoteInput\.addResultsToIntent/);

  // Direct reply: unread divider + catch-up + skip checks + retry enqueue + draft gating
  assert.match(directJava, /hasUnreadDividerAbove/);
  assert.match(directJava, /shouldCatchUpOpenChat/);
  assert.match(directJava, /recordSkipEvent/);
  assert.match(directJava, /enqueueRetryItem/);
  assert.match(directJava, /isChatDraftOnly/);
});

test('Task 2: AI Max master system across Android Bridge, Settings, Hub, and MobileApp', async () => {
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const fgJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const typesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const hubTsx = await fs.readFile('src/mobile/WhatsAppHubModal.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  // Android AI Max engine & bridge
  assert.match(brainJava, /KEY_AI_MAX_ENABLED/);
  assert.match(brainJava, /matchQuickTemplate\(/);
  assert.match(brainJava, /getActiveScheduleSkipReason\(/);
  assert.match(brainJava, /isUnknownSpamFlood\(/);
  assert.match(brainJava, /buildDailyDigestText\(/);
  assert.match(brainJava, /buildExportBackupJson\(/);
  assert.match(fgJava, /KEY_AI_MAX_ENABLED/);
  assert.match(mainJava, /approveWhatsAppDraft\(/);
  assert.match(mainJava, /toggleWhatsAppChatPause\(/);
  assert.match(mainJava, /toggleWhatsAppChatDraft\(/);
  assert.match(mainJava, /sendWhatsAppDailyDigestNow\(/);
  assert.match(mainJava, /exportAiMaxBackupFile\(/);
  assert.match(mainJava, /exportWhatsAppBackupJson\(/);

  // Types & UI contracts
  assert.match(typesTs, /'sent'\s*\|\s*'prepared'\s*\|\s*'failed'\s*\|\s*'skipped'/);
  assert.match(typesTs, /aiMaxEnabled\?:\s*boolean/);
  assert.match(typesTs, /WhatsAppScheduleConfig/);
  assert.match(typesTs, /WhatsAppQuickTemplate/);
  assert.match(typesTs, /WhatsAppContactRules/);
  assert.match(typesTs, /WhatsAppAnalytics/);
  assert.match(typesTs, /approveWhatsAppDraft\?\(/);
  assert.match(typesTs, /exportAiMaxBackupFile\?\(\):\s*void/);

  assert.match(hubTsx, /AI Max/);
  assert.match(hubTsx, /Approve &amp; Send/);
  assert.match(hubTsx, /Pause Chat/);
  assert.match(hubTsx, /Draft Mode/);
  assert.match(hubTsx, /Catch Up Missed Messages/);
  assert.match(hubTsx, /Open Chat/);

  assert.match(settingsTsx, /Search settings/);
  assert.match(settingsTsx, /aria-label="AI Max"/);
  assert.match(settingsTsx, /Tone Style/);
  assert.match(settingsTsx, /Mood Mirror/);
  assert.match(settingsTsx, /Schedules &amp; Quick Reply Templates/);
  assert.match(settingsTsx, /Contact Rules, Spam Guard &amp; Memory/);
  assert.match(settingsTsx, /Reply Analytics, Daily Digest &amp; Backup/);
  assert.match(settingsTsx, /Biometric Unlock/);
  assert.match(settingsTsx, /2800/);

  assert.match(appTsx, /WhatsAppHubModal/);
  assert.match(appTsx, /AI MAX: ON/);
  assert.match(appTsx, /CATCH UP/);
  assert.match(appTsx, /WA MESSAGES/);
  assert.match(appTsx, /handleApproveWhatsAppDraft/);
  assert.match(appTsx, /handleExportAiMaxBackup/);
  assert.match(appTsx, /Primary app sections/);
  assert.match(appTsx, /Suggested prompts/);
  assert.match(appTsx, /Unlock with Biometrics/);
  assert.match(appTsx, /PINNED_HISTORY_STORAGE_KEY/);
  assert.match(appTsx, /Grant Recommended Permissions/);
});

test('CC (Draft-Only Reply Mode): standalone PC control & safety toggle, foreground Accessibility compose fill, user-typing guard, and AI Max priority exclusivity', async () => {
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const typesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const hubTsx = await fs.readFile('src/mobile/WhatsAppHubModal.tsx', 'utf8');
  const appTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  // AutoReplyBrain & NotificationListener guard (CC never auto-sends in background)
  assert.match(brainJava, /KEY_CC_DRAFT_MODE_ENABLED/);
  assert.match(brainJava, /isCcDraftModeEnabled\(/);
  assert.match(listenerJava, /isCcDraftModeEnabled\(/);
  assert.match(listenerJava, /CC Draft Mode active — open chat in WhatsApp to draft into compose box\./);

  // Foreground WhatsAppDirectReplyService draft-only Accessibility typing + existing user input protection
  assert.match(directJava, /lastCcDraftByChat/);
  assert.match(directJava, /lastCcDraftSourceByChat/);
  assert.match(directJava, /Skipped CC auto-fill — you already started typing in the compose box\./);
  assert.match(directJava, /Skipped CC auto-fill — compose box already contains your typed text\./);
  assert.match(directJava, /CC Draft typed into WhatsApp compose box — review & tap Send\./);
  assert.match(directJava, /ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE/);

  // MainActivity bridge mutual exclusivity & state exposure
  assert.match(mainJava, /"whatsappCcDraftModeEnabled"/);
  assert.match(mainJava, /"ccDraftModeEnabled"/);
  assert.match(mainJava, /KEY_CC_DRAFT_MODE_ENABLED/);

  // TypeScript contracts & standalone UI toggle inside PC control & safety
  assert.match(typesTs, /ccDraftModeEnabled\?:\s*boolean/);
  assert.match(typesTs, /whatsappCcDraftModeEnabled\?:\s*boolean/);
  assert.match(settingsTsx, /title="CC"/);
  assert.match(settingsTsx, /aria-label="CC"/);
  assert.match(settingsTsx, /YIELDED TO CC/);
  assert.match(hubTsx, /CC Draft-Only/);
  assert.match(appTsx, /CC: DRAFT-ONLY/);
});

