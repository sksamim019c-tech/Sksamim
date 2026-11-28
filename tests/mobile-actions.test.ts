import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMobileAction } from '../src/mobile/actions';
import {
  buildConversationDirective,
  detectConversationLanguage,
  detectRequestedLanguageOverride,
  detectSmartIntent,
  isWritingRequest,
  MYRAA_PERSONALITY,
} from '../shared/conversation';

import {
  isAllowedExternalUrl,
  isValidWhatsAppChannelUrl,
  YOUTUBE_CHANNEL_URL,
} from '../src/components/ChannelIcons';

test('opens named apps and WP aliases without a cloud call',()=>{
  for(const [text,app] of [['Open Chrome!','Chrome'],['dark mask, open WhatsApp','WhatsApp'],['dark mask ai, open Chrome','Chrome'],['myraa, open WhatsApp','WhatsApp'],['wp kholo','wp'],['please launch Google Maps','Google Maps']]) assert.deepEqual(parseMobileAction(text),{action:'open_app',app});
});
test('handles typos, short commands, Hinglish and Banglish app/search actions',()=>{
  assert.deepEqual(parseMobileAction('opn watsapp'),{action:'open_app',app:'WhatsApp'});
  assert.deepEqual(parseMobileAction('yt khulo'),{action:'open_app',app:'YouTube'});
  assert.deepEqual(parseMobileAction('chrome kholo'),{action:'open_app',app:'chrome'});
  assert.deepEqual(parseMobileAction('youtube te bangla gan search koro'),{action:'search_youtube',query:'bangla gan'});
  assert.deepEqual(parseMobileAction('utube serch lo-fi beats'),{action:'search_youtube',query:'lo-fi beats'});
});
test('search intent preserves the requested query',()=>{
  assert.deepEqual(parseMobileAction('Open YouTube and search for Hindi songs'),{action:'search_youtube',query:'Hindi songs'});
  assert.deepEqual(parseMobileAction('search for why is the sky blue? on youtube'),{action:'search_youtube',query:'why is the sky blue?'});
  assert.deepEqual(parseMobileAction('Chrome search for cats & dogs?'),{action:'search_web',query:'cats & dogs?'});
});
test('WhatsApp recipient and message remain separate and exact',()=>{
  assert.deepEqual(parseMobileAction('Message Rahul Sharma on WhatsApp: Hello!\nI am late.'),{action:'whatsapp_message',recipient:'Rahul Sharma',message:'Hello!\nI am late.'});
  assert.deepEqual(parseMobileAction('WP msg to +919999000001: Meet at 5?'),{action:'whatsapp_message',recipient:'+919999000001',message:'Meet at 5?'});
});
test('negation, explanation, arbitrary URLs and compound requests are not executed locally',()=>{
  for(const text of ['do not open chrome','how do I open WhatsApp?','open javascript:alert(1)','open chrome and delete files','message Rahul on WhatsApp:','I like youtube search videos']) assert.equal(parseMobileAction(text),null,text);
});
test('detects Bengali, Hindi Devanagari, Hinglish and English accurately with short natural directives',()=>{
  // Bengali (Banglish & Bangla script) -> never forced Hindi
  assert.equal(detectConversationLanguage('kemon acho tumi', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('ami bhalo achi, ki korcho?', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('tomar ki khabar? sob thikthak?', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('কেমন আছো', 'hi-IN'), 'bn_script');

  // Hindi (Devanagari script) -> Devanagari Hindi
  assert.equal(detectConversationLanguage('कैसे हो भाई?', 'hi-IN'), 'hi_script');
  assert.equal(detectConversationLanguage('तुम कौन हो', 'bn-IN'), 'hi_script');

  // Hinglish (Hindi in English letters) -> Hinglish
  assert.equal(detectConversationLanguage('tum kaun ho bhai', 'bn-IN'), 'hi');
  assert.equal(detectConversationLanguage('pagal', 'hi-IN'), 'hi');
  assert.equal(detectConversationLanguage('kaise ho yaar', 'bn-IN'), 'hi');

  // English -> English
  assert.equal(detectConversationLanguage('How are you doing today?', 'hi-IN'), 'en');
  assert.equal(detectConversationLanguage('write a short leave email to my manager', 'hi-IN'), 'en');

  // Directives & word-count mirroring
  const bnScriptDirective = buildConversationDirective('কেমন আছো', 'hi-IN');
  assert.match(bnScriptDirective, /BENGALI SCRIPT/i);
  assert.match(bnScriptDirective, /বাংলা লিপি/);

  const bnDirective = buildConversationDirective('ki korcho', 'hi-IN');
  assert.match(bnDirective, /English letters/i);
  assert.match(bnDirective, /NEVER reply in Hindi/i);
  assert.match(bnDirective, /1 to 6 words MAX/i);

  const hiScriptDirective = buildConversationDirective('कैसे हो', 'hi-IN');
  assert.match(hiScriptDirective, /Devanagari script/i);
  assert.match(hiScriptDirective, /1 to 6 words MAX/i);

  const hinglishDirective = buildConversationDirective('kya kar rahe ho', 'hi-IN');
  assert.match(hinglishDirective, /HINGLISH/i);

  const enDirective = buildConversationDirective('Who are you?', 'hi-IN');
  assert.match(enDirective, /ENGLISH/i);

  assert.equal(isWritingRequest('ekta WhatsApp reply likhe dao boss ke'), true);
  assert.equal(isWritingRequest('kemon acho'), false);
  assert.match(MYRAA_PERSONALITY, /Main DARK MASK AI hoon\. Aapki personal AI assistant\./);
  assert.match(MYRAA_PERSONALITY, /I was developed by SK SEFA OFFICIAL\./);
});

test('detects smart intents (video, song, funny, search, translate) and language override requests',()=>{
  assert.equal(detectSmartIntent('mujhe ek funny video bhejo'), 'video');
  assert.equal(detectSmartIntent('song sunne ka mann hai arijit singh'), 'song');
  assert.equal(detectSmartIntent('ekta bhalo bangla gaan dao'), 'song');
  assert.equal(detectSmartIntent('koi funny joke sunao yaar'), 'funny');
  assert.equal(detectSmartIntent('aaj ka weather mausam kya hai search karke batao'), 'search');
  assert.equal(detectSmartIntent('English mein bolo'), 'translate');
  assert.equal(detectRequestedLanguageOverride('English mein bolo'), 'English');
  assert.match(detectRequestedLanguageOverride('Banglay kotha bolo') || '', /Bengali/i);
  assert.equal(detectRequestedLanguageOverride('translate to Hindi: how are you'), 'Hindi');

  const mediaDir = buildConversationDirective('mujhe ek video bhejo', 'hi-IN');
  assert.match(mediaDir, /MEDIA MODE/i);
  assert.match(mediaDir, /verified YouTube links/i);

  const funnyDir = buildConversationDirective('koi mast joke sunao', 'hi-IN');
  assert.match(funnyDir, /FUNNY MODE/i);
  assert.match(funnyDir, /never insult anyone/i);

  const overrideDir = buildConversationDirective('Banglay kotha bolo', 'hi-IN');
  assert.match(overrideDir, /USER REQUESTED.*Bengali/i);
});

test('parses expanded Android device controls (status, alarms, timers, settings) with guards',()=>{
  assert.deepEqual(parseMobileAction('check battery percentage'),{action:'device_status',target:'battery'});
  assert.deepEqual(parseMobileAction('wifi network status batao'),{action:'device_status',target:'network'});
  assert.deepEqual(parseMobileAction('sim status check koro'),{action:'device_status',target:'sim'});
  assert.deepEqual(parseMobileAction('phone device info check'),{action:'device_status',target:'device'});

  assert.deepEqual(parseMobileAction('set alarm for 7:30 am'),{action:'set_alarm',type:'alarm',hour:7,minute:30,label:'DARK MASK Alarm'});
  assert.deepEqual(parseMobileAction('6:15 pm ka alarm lagao'),{action:'set_alarm',type:'alarm',hour:18,minute:15,label:'DARK MASK Alarm'});
  assert.deepEqual(parseMobileAction('set a 5 minute timer'),{action:'set_alarm',type:'timer',seconds:300,label:'DARK MASK Timer'});

  assert.deepEqual(parseMobileAction('open wifi settings'),{action:'open_settings',panel:'wifi'});
  assert.deepEqual(parseMobileAction('bluetooth settings kholo'),{action:'open_settings',panel:'bluetooth'});
  assert.deepEqual(parseMobileAction('accessibility settings open karo'),{action:'open_settings',panel:'accessibility'});

  for(const text of ['how do I set an alarm?','do not open wifi settings','explain how battery works']) {
    assert.equal(parseMobileAction(text),null,text);
  }
});

test('handles Roman Bengali shorthand/typos and keeps Android Auto-Reply sources valid', async () => {
  const fs = await import('node:fs/promises');
  for (const text of [
    'kmn acho',
    'ami vlo asi',
    'ki khbr tmr',
    'tmi ki korchho',
    'valobashi tomake',
    'thikache ami jabo',
    'ajke baje lagche',
  ]) {
    assert.equal(detectConversationLanguage(text, 'hi-IN'), 'bn', text);
  }
  for (const text of [
    'kse ho bhai',
    'thik h yaar',
    'kya krdo mjhe btao',
    'aaj khana khaana hai',
  ]) {
    assert.equal(detectConversationLanguage(text, 'bn-IN'), 'hi', text);
  }
  assert.equal(detectConversationLanguage('good morning', 'hi-IN'), 'en');

  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const fgJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');

  assert.match(geminiJava, /gemini-2\.5-flash/);
  assert.match(geminiJava, /gemini-2\.0-flash/);
  assert.match(geminiJava, /extractReplyText/);
  assert.match(geminiJava, /Main DARK MASK AI hoon/);
  assert.match(brainJava, /rollbackAndReleaseInFlight/);
  assert.match(brainJava, /confirmedNewTurn/);
  assert.match(brainJava, /isAutoReplyPaused/);
  assert.match(brainJava, /isConversationAllowed/);
  assert.match(brainJava, /KEY_PAUSED_UNTIL/);
  assert.match(brainJava, /KEY_RULE_MODE/);
  assert.match(brainJava, /KEY_SELECTED_CONTACTS/);
  assert.match(brainJava, /Main DARK MASK AI hoon/);
  assert.match(listenerJava, /onListenerConnected/);
  assert.match(listenerJava, /setResultsSource/);
  assert.match(listenerJava, /isAutoReplyPaused/);
  assert.match(listenerJava, /isConversationAllowed/);
  assert.match(directJava, /onServiceConnected/);
  assert.match(directJava, /attemptClickSendWithRetry/);
  assert.match(directJava, /isAutoReplyPaused/);
  assert.match(directJava, /isConversationAllowed/);
  assert.match(fgJava, /\.commit\(\)/);
  assert.match(fgJava, /DARK MASK AI Auto-Reply/);
  assert.match(mainJava, /requestRebind/);
  assert.match(mainJava, /listenerConnected/);
  assert.match(mainJava, /accessibilityConnected/);
  assert.match(mainJava, /hey dark mask/);
  assert.match(mainJava, /whatsapp\.com/);
});

test('enforces strict HTTPS channel and external URL allowlists', () => {
  assert.equal(isValidWhatsAppChannelUrl(''), true);
  assert.equal(isValidWhatsAppChannelUrl('https://whatsapp.com/channel/0029VaExample'), true);
  assert.equal(isValidWhatsAppChannelUrl('https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm'), true);
  assert.equal(isValidWhatsAppChannelUrl('https://wa.me/919999000001'), true);
  assert.equal(isValidWhatsAppChannelUrl('http://whatsapp.com/channel/insecure'), false);
  assert.equal(isValidWhatsAppChannelUrl('javascript:alert(1)'), false);
  assert.equal(isValidWhatsAppChannelUrl('https://evil.example.com/channel'), false);

  assert.equal(isAllowedExternalUrl(YOUTUBE_CHANNEL_URL), true);
  assert.equal(isAllowedExternalUrl('https://evil.example.com'), false);
});

test('restores pre-VIP Voice, Permissions, Auto-Reply sections, Owners & Developers YouTube channels, and disables Auto Voice', async () => {
  const fs = await import('node:fs/promises');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const fgJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyForegroundService.java', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const mobileTypesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');

  await assert.rejects(fs.access('src/mobile/MobileVipSettings.tsx'));

  assert.match(brainJava, /KEY_NOTIFICATION_REPLY_ENABLED/);
  assert.match(brainJava, /KEY_AUTO_DETECT_ENABLED/);
  assert.match(brainJava, /KEY_DUPLICATE_PROTECTION_ENABLED/);
  assert.match(brainJava, /KEY_BACKGROUND_SERVICE_ENABLED/);
  assert.match(fgJava, /isBackgroundServiceEnabled/);

  assert.match(mainJava, /openSpeechRecognitionSettings/);
  assert.match(mainJava, /testAiVoice/);
  assert.match(mainJava, /voiceSpeed/);
  assert.match(mainJava, /incomingVoiceRecognition/);
  assert.match(mainJava, /internetAccess/);
  assert.match(mainJava, /isInternetConnected/);

  assert.doesNotMatch(mainJava, /autoVoiceResponse|replyOutputMode|textReplyEnabled/);
  assert.doesNotMatch(mobileTypesTs, /autoVoiceResponse|replyOutputMode|textReplyEnabled/);
  assert.doesNotMatch(mobileAppTsx, /autoVoiceResponse|replyOutputMode|MobileVipSettings|openVipSettings/);
  assert.match(mobileTypesTs, /spokenReplies:\s*false/);

  assert.doesNotMatch(settingsTsx, /id:\s*'vip'/);
  assert.match(settingsTsx, /id:\s*'voice'/);
  assert.match(settingsTsx, /id:\s*'agent'/);
  assert.match(settingsTsx, /id:\s*'permissions'/);
  assert.match(settingsTsx, /id:\s*'owners'/);
  assert.match(settingsTsx, /WhatsApp Auto-Reply/);
  assert.match(settingsTsx, /Owners & Developers/);
  assert.match(settingsTsx, /FOUNDER_YOUTUBE_URL/);
  assert.match(settingsTsx, /YOUTUBE_CHANNEL_URL/);
});

test('persists only explicitly approved AI avatar locally and deletes cleanly', async () => {
  const storeMap = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, v);
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
    },
  };

  try {
    const {
      AVATAR_STORAGE_KEY,
      loadSavedAvatar,
      saveApprovedAvatar,
      updateAvatarStagePreference,
      deleteSavedAvatar,
    } = await import('../src/lib/avatarStore');

    assert.equal(loadSavedAvatar(), null);

    // Reject unapproved or non-image entries
    storeMap.set(AVATAR_STORAGE_KEY, JSON.stringify({ approved: false, portraitDataUrl: 'data:image/jpeg;base64,abc' }));
    assert.equal(loadSavedAvatar(), null);

    const saved = saveApprovedAvatar({
      portraitDataUrl: 'data:image/jpeg;base64,testPortrait',
      anglesCaptured: 5,
      style: 'hologram',
      useOnMainStage: true,
    });
    assert.equal(saved.approved, true);
    assert.equal(saved.style, 'hologram');
    assert.equal(loadSavedAvatar()?.portraitDataUrl, 'data:image/jpeg;base64,testPortrait');

    const toggled = updateAvatarStagePreference(false);
    assert.equal(toggled?.useOnMainStage, false);
    assert.equal(loadSavedAvatar()?.useOnMainStage, false);

    deleteSavedAvatar();
    assert.equal(loadSavedAvatar(), null);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('parses structured Vision responses, clamps bounding boxes, and wires Android/Web Vision & Avatar', async () => {
  const fs = await import('node:fs/promises');
  const { parseVisionModelPayload, buildVisionPromptForMode } = await import('../src/lib/visionApi');

  const parsed = parseVisionModelPayload(
    '```json\n{"summary":"Laptop on wooden desk","answer":"This is a silver laptop.","extractedText":"MYRAA","detectedItems":[{"label":"Laptop","detail":"Open on desk","category":"tech","box":[-20,100,900,1200]}]}\n```',
  );
  assert.equal(parsed.summary, 'Laptop on wooden desk');
  assert.equal(parsed.answer, 'This is a silver laptop.');
  assert.equal(parsed.extractedText, 'MYRAA');
  assert.deepEqual(parsed.detectedItems[0].box, [0, 100, 900, 1000]);

  const fallback = parseVisionModelPayload('City street with trees.');
  assert.equal(fallback.answer, 'City street with trees.');
  assert.deepEqual(fallback.detectedItems, []);

  const qaPrompt = buildVisionPromptForMode('qa', 'What brand is this bottle?');
  assert.match(qaPrompt, /User Question: What brand is this bottle\?/);

  const manifestXml = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const serverTs = await fs.readFile('server.ts', 'utf8');
  const audioTs = await fs.readFile('src/lib/audio.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const desktopAppTsx = await fs.readFile('src/App.tsx', 'utf8');

  assert.match(manifestXml, /android\.permission\.CAMERA/);
  assert.match(mainJava, /requestCameraAndMicPermissions/);
  assert.match(mainJava, /analyzeVisionImage/);
  assert.match(mainJava, /RESOURCE_VIDEO_CAPTURE/);
  assert.match(geminiJava, /analyzeVision/);
  assert.match(serverTs, /\/api\/vision\/analyze/);
  assert.match(audioTs, /createBiquadFilter/);
  assert.match(mobileAppTsx, /FaceScannerModal/);
  assert.match(mobileAppTsx, /LiveTalkingAvatar/);
  assert.match(mobileAppTsx, /MyraaVisionPortal/);
  assert.match(mobileAppTsx, /myraa:vision-event/);
  assert.match(settingsTsx, /Your AI Avatar/);
  assert.match(settingsTsx, /id:\s*'camera'/);
  assert.match(desktopAppTsx, /FaceScannerModal/);
  assert.match(desktopAppTsx, /MyraaVisionPortal/);
});

test('merges Live transcription deltas cleanly, formats date/time, and wires foreground-only Location + real-time Face Tracking', async () => {
  const fs = await import('node:fs/promises');
  const { mergeTranscriptionChunk, formatCurrentDateTimeContext } = await import('../shared/conversation');
  const {
    haversineMeters,
    formatDistance,
    detectLocationIntent,
    detectDateTimeIntent,
    formatLocalDateTimeAnswer,
  } = await import('../src/lib/locationApi');

  assert.equal(mergeTranscriptionChunk('', 'Hello'), 'Hello');
  assert.equal(mergeTranscriptionChunk('Hel', 'lo'), 'Hello');
  assert.equal(mergeTranscriptionChunk('Hello', ' MYRAA'), 'Hello MYRAA');
  assert.equal(mergeTranscriptionChunk('Hello', 'Hello MYRAA'), 'Hello MYRAA');
  assert.equal(mergeTranscriptionChunk('How are', ' you?'), 'How are you?');

  const dtCtx = formatCurrentDateTimeContext(new Date('2026-11-28T10:30:00Z'));
  assert.match(dtCtx, /Current Date & Time:/);

  assert.equal(detectDateTimeIntent("What is today's date?"), 'date');
  assert.equal(detectDateTimeIntent('What time is it right now?'), 'time');
  assert.match(formatLocalDateTimeAnswer('date', new Date('2026-11-28T10:30:00Z')), /2026/);

  assert.equal(detectLocationIntent('Find nearest shopping mall near me')?.category, 'mall');
  assert.equal(detectLocationIntent('Any hospital near me?')?.category, 'hospital');
  assert.equal(detectLocationIntent('Hello MYRAA'), null);

  const dist = haversineMeters(22.5726, 88.3639, 22.5769, 88.3728);
  assert.ok(dist > 800 && dist < 1300);
  assert.equal(formatDistance(420), '420 m');
  assert.equal(formatDistance(1450), '1.45 km');

  const faceModalTsx = await fs.readFile('src/components/avatar/FaceScannerModal.tsx', 'utf8');
  const manifestXml = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const locationJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/LocationAccess.java', 'utf8');
  const serverTs = await fs.readFile('server.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const desktopAppTsx = await fs.readFile('src/App.tsx', 'utf8');

  assert.doesNotMatch(faceModalTsx, /captureCurrentAngle|type="file"/);
  assert.match(faceModalTsx, /FaceTracker/);

  assert.match(manifestXml, /android\.permission\.ACCESS_FINE_LOCATION/);
  assert.doesNotMatch(manifestXml, /ACCESS_BACKGROUND_LOCATION/);

  assert.match(mainJava, /getCurrentLocation/);
  assert.match(mainJava, /queryLocationService/);
  assert.match(mainJava, /requestLocationPermission/);
  assert.match(locationJava, /overpass-api\.de/);
  assert.match(serverTs, /\/api\/location\/nearby/);
  assert.match(mobileAppTsx, /MyraaLocationPortal/);
  assert.match(mobileAppTsx, /myraa:location-event/);
  assert.match(desktopAppTsx, /MyraaLocationPortal/);
});

