import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMobileAction } from '../src/mobile/actions';
import {
  buildConversationDirective,
  CREATOR_OWNER_RESPONSE,
  detectAlreadySubscribedProactive,
  detectConversationLanguage,
  detectCreatorOwnerIntent,
  detectOwnerChannelIntent,
  detectRequestedLanguageOverride,
  detectSmartIntent,
  detectSubscriptionResponse,
  getOwnerChannelUrl,
  isWritingRequest,
  MYRAA_PERSONALITY,
  OWNER_GAMING_YOUTUBE_URL,
  OWNER_MAIN_YOUTUBE_URL,
  OWNER_WHATSAPP_CHANNEL_URL,
  SUBSCRIPTION_DECLINED_REPLY,
  SUBSCRIPTION_PROMPT_QUESTION,
} from '../shared/conversation';

import {
  FOUNDER_YOUTUBE_URL,
  GAMING_YOUTUBE_URL,
  isAllowedExternalUrl,
  isValidWhatsAppChannelUrl,
  WHATSAPP_GROUP_1_URL,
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
  assert.match(bnDirective, /REPLY COMPLETENESS/i);

  const hiScriptDirective = buildConversationDirective('कैसे हो', 'hi-IN');
  assert.match(hiScriptDirective, /Devanagari script/i);
  assert.match(hiScriptDirective, /complete, meaningful/i);

  const hinglishDirective = buildConversationDirective('kya kar rahe ho', 'hi-IN');
  assert.match(hinglishDirective, /HINGLISH/i);

  const enDirective = buildConversationDirective('Who are you?', 'hi-IN');
  assert.match(enDirective, /ENGLISH/i);

  assert.equal(isWritingRequest('ekta WhatsApp reply likhe dao boss ke'), true);
  assert.equal(isWritingRequest('kemon acho'), false);
  assert.match(MYRAA_PERSONALITY, /Main DARK MASK AI hoon\. Aapki personal AI assistant\./);
  assert.match(MYRAA_PERSONALITY, /My creator and developer is SK Sefa Official\./);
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
  assert.match(funnyDir, /TONE & FUNNY MODE/i);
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
  assert.match(geminiJava, /gemini-3\.5-flash/);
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

test('wires MobileBridge camera/mic permissions and multimodal Vision analysis natively while keeping Location removed', async () => {
  const fs = await import('node:fs/promises');
  const manifestXml = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const audioTs = await fs.readFile('src/lib/audio.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const mobileTypesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');

  assert.match(manifestXml, /android\.permission\.CAMERA/);
  assert.match(manifestXml, /android\.permission\.READ_PHONE_STATE/);
  assert.match(mobileTypesTs, /requestCameraAndMicPermissions\?\(\):\s*void/);
  assert.match(mobileTypesTs, /analyzeVisionImage\?\(id:\s*string,\s*payloadJson:\s*string\):\s*void/);
  assert.match(mainJava, /requestCameraAndMicPermissions/);
  assert.match(mainJava, /analyzeVisionImage/);
  assert.match(mainJava, /RESOURCE_VIDEO_CAPTURE/);
  assert.match(geminiJava, /analyzeVision\(/);
  assert.match(audioTs, /createBiquadFilter/);
  assert.match(mobileAppTsx, /myraa:vision-event/);
});

test('merges Live transcription deltas cleanly, formats date/time, and removes Location Analysis & Camera Access while keeping Phone Number features', async () => {
  const fs = await import('node:fs/promises');
  const {
    mergeTranscriptionChunk,
    formatCurrentDateTimeContext,
    detectDateTimeIntent,
    formatLocalDateTimeAnswer,
  } = await import('../shared/conversation');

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

  await assert.rejects(fs.access('src/lib/locationApi.ts'));
  await assert.rejects(fs.access('src/components/location/MyraaLocationPortal.tsx'));
  await assert.rejects(fs.access('android/app/src/main/java/com/myraa/mobile/LocationAccess.java'));

  const manifestXml = await fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const actionsJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MobileActions.java', 'utf8');
  const serverTs = await fs.readFile('server.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const desktopAppTsx = await fs.readFile('src/App.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  const mobileTypesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');

  assert.doesNotMatch(manifestXml, /ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|ACCESS_BACKGROUND_LOCATION/);
  assert.match(manifestXml, /android\.permission\.READ_PHONE_STATE/);

  assert.doesNotMatch(mainJava, /getCurrentLocation|queryLocationService|requestLocationPermission|LocationAccess|onGeolocationPermissionsShowPrompt/);
  assert.match(mainJava, /READ_PHONE_STATE/);
  assert.match(actionsJava, /READ_PHONE_STATE/);
  assert.match(actionsJava, /SubscriptionManager/);

  assert.doesNotMatch(serverTs, /\/api\/location\//);
  assert.doesNotMatch(mobileAppTsx, /MyraaLocationPortal|myraa:location-event|detectLocationIntent/);
  assert.doesNotMatch(desktopAppTsx, /MyraaLocationPortal|detectLocationIntent/);
  assert.doesNotMatch(settingsTsx, /ACCESS_CAMERA|requestLocationPermission/);
  assert.doesNotMatch(mobileTypesTs, /ACCESS_CAMERA|requestLocationPermission|getCurrentLocation|queryLocationService/);
});

test('preserves Android lifecycle, live audio readiness, responsive settings, and build hardening', async () => {
  const fs = await import('node:fs/promises');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const audioTs = await fs.readFile('src/lib/audio.ts', 'utf8');
  const indexCss = await fs.readFile('src/index.css', 'utf8');
  const workflowYml = await fs.readFile('.github/workflows/android-build.yml', 'utf8');
  const buildAndroidMjs = await fs.readFile('scripts/build-android.mjs', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');

  assert.match(mainJava, /pendingPermissionCode/);
  assert.match(mainJava, /wakeRestartRunnable/);
  assert.match(mainJava, /ERROR_RECOGNIZER_BUSY/);
  assert.match(mainJava, /setOnApplyWindowInsetsListener/);

  assert.match(audioTs, /createBiquadFilter/);
  assert.match(audioTs, /private micReady = false/);
  assert.match(audioTs, /maybeEnterListeningState/);

  assert.doesNotMatch(indexCss, /\.dark-myraa-core__scanline|dm-scan/);
  assert.doesNotMatch(mobileAppTsx, /aria-label="Assistant modules"/);
  assert.match(settingsTsx, /min-w-\[165px\]/);

  assert.match(workflowYml, /ZIPALIGN.*-c/);
  assert.match(buildAndroidMjs, /zipalign.*-c/);
});

test('locks native mobile viewport zoom and integrates the 3D Golden Arc Reactor scene', async () => {
  const fs = await import('node:fs/promises');
  const mobileHtml = await fs.readFile('mobile.html', 'utf8');
  const indexHtml = await fs.readFile('index.html', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const mobileMainTsx = await fs.readFile('src/mobile/main.tsx', 'utf8');
  const webMainTsx = await fs.readFile('src/main.tsx', 'utf8');
  const viewportLockTs = await fs.readFile('src/lib/mobileViewportLock.ts', 'utf8');
  const indexCss = await fs.readFile('src/index.css', 'utf8');
  const reactorGeometryTs = await fs.readFile('src/components/reactorGeometry.ts', 'utf8');
  const visualizerTsx = await fs.readFile('src/components/MyraaCoreVisualizer.tsx', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const desktopAppTsx = await fs.readFile('src/App.tsx', 'utf8');

  assert.match(mobileHtml, /user-scalable=no/);
  assert.match(mobileHtml, /viewport-fit=cover/);
  assert.match(indexHtml, /user-scalable=no/);
  assert.match(indexHtml, /viewport-fit=cover/);

  assert.match(mainJava, /import android\.view\.View;/);
  assert.match(mainJava, /setSupportZoom\(false\)/);
  assert.match(mainJava, /setBuiltInZoomControls\(false\)/);
  assert.match(mainJava, /setDisplayZoomControls\(false\)/);

  assert.match(mobileMainTsx, /installNativeAppViewportGuard\(\)/);
  assert.match(webMainTsx, /installNativeAppViewportGuard\(\)/);
  assert.match(viewportLockTs, /data-allow-3d-touch/);
  assert.match(indexCss, /overscroll-behavior:\s*none/);
  assert.match(indexCss, /touch-action:\s*manipulation/);

  assert.match(reactorGeometryTs, /buildGoldenArcReactor/);
  assert.match(reactorGeometryTs, /InstancedMesh/);
  assert.match(visualizerTsx, /RoomEnvironment/);
  assert.match(visualizerTsx, /OrbitControls/);
  assert.match(visualizerTsx, /buildGoldenArcReactor/);
  assert.match(visualizerTsx, /data-allow-3d-touch="true"/);
  assert.match(mobileAppTsx, /reactorExploded/);
  assert.match(desktopAppTsx, /reactorExploded/);
});

test('unifies natural Gemini TTS voice, accelerates Live VAD/audioStreamEnd, and enforces creator/owner answer', async () => {
  const fs = await import('node:fs/promises');
  assert.equal(
    CREATOR_OWNER_RESPONSE,
    'My creator and developer is SK Sefa Official.',
  );

  for (const query of [
    'Who created you?',
    'Who is your owner?',
    'tumhe kisne banaya',
    'tumhara malik kaun hai',
    'tomar owner ke',
    'তোমাকে কে বানিয়েছে',
  ]) {
    assert.equal(detectCreatorOwnerIntent(query), true, query);
  }

  for (const nonCreator of [
    'Who is the owner of Tesla?',
    'Hello how are you?',
    'What time is it?',
  ]) {
    assert.equal(detectCreatorOwnerIntent(nonCreator), false, nonCreator);
  }

  const serverTs = await fs.readFile('server.ts', 'utf8');
  const audioTs = await fs.readFile('src/lib/audio.ts', 'utf8');
  const localSpeechTs = await fs.readFile('src/lib/localSpeech.ts', 'utf8');
  const liveTransportTs = await fs.readFile('src/mobile/LiveTransport.ts', 'utf8');
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');

  assert.match(serverTs, /app\.post\(["']\/api\/tts["']/);
  assert.match(serverTs, /automaticActivityDetection/);
  assert.match(serverTs, /audioStreamEnd:\s*true/);
  assert.match(audioTs, /type:\s*["']audioStreamEnd["']/);
  assert.match(localSpeechTs, /fetch\(['"]\/api\/tts['"]/);
  assert.match(liveTransportTs, /automaticActivityDetection/);
  assert.match(liveTransportTs, /audioStreamEnd:\s*true/);
  assert.match(geminiJava, /synthesizeSpeech\(/);
  assert.match(geminiJava, /isCreatorOrOwnerQuery\(/);
  assert.match(geminiJava, /My creator and developer is SK Sefa Official\./);
  assert.match(mainJava, /playGeminiPcmAudio\(/);
  assert.match(mainJava, /readKeySafely\(/);
  assert.match(mainJava, /clearWhatsAppContactMemory\(/);
  assert.match(mainJava, /isCreatorOrOwnerQuery\(/);
  assert.match(brainJava, /isCreatorOrOwnerQuery\(/);
  assert.match(brainJava, /KEY_SMART_MEMORY_ENABLED/);
  assert.match(brainJava, /KEY_ADAPTIVE_TONE_ENABLED/);
  assert.match(brainJava, /detectSenderTone\(/);
  assert.match(brainJava, /searchWebsiteLinks\(/);
  assert.match(brainJava, /clearAllContactMemory\(/);

  const mobileTypesTs = await fs.readFile('src/mobile/mobileTypes.ts', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const settingsTsx = await fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8');
  assert.match(mobileTypesTs, /clearWhatsAppContactMemory\?\(\):\s*void/);
  assert.match(mobileAppTsx, /smartMemoryEnabled/);
  assert.match(settingsTsx, /Per-contact AI memory/);
  assert.match(settingsTsx, /Behavior & humor adaptation/);

  for (const content of [MYRAA_PERSONALITY, serverTs, geminiJava, mainJava, brainJava]) {
    assert.doesNotMatch(content, /Harish/i);
  }
});

test('adapts tone situationally (business, technical, funny, normal), enforces topic lock, and configures low-latency model routing', async () => {
  const fs = await import('node:fs/promises');

  assert.equal(detectSmartIntent('Fix this TypeScript API bug in my React component'), 'technical');
  assert.equal(detectSmartIntent('Prepare a client pricing proposal and Q3 ROI strategy'), 'business');
  assert.equal(detectSmartIntent('ekta funny joke bolo bhai'), 'funny');

  const businessDir = buildConversationDirective('Prepare a client pricing proposal for tomorrow meeting', 'en-US');
  assert.match(businessDir, /BUSINESS \/ PROFESSIONAL MODE/i);
  assert.match(businessDir, /professional|clear/i);

  const techDir = buildConversationDirective('How do I fix a CORS error in Express server?', 'en-US');
  assert.match(techDir, /TECHNICAL MODE/i);
  assert.match(techDir, /accurate/i);

  const normalDir = buildConversationDirective('bhai kya haal hai', 'hi-IN');
  assert.match(normalDir, /TOPIC & NATURAL FRIEND MODE/i);

  const geminiClientTs = await fs.readFile('models/providers/gemini/client.ts', 'utf8');
  const routerTs = await fs.readFile('models/router.ts', 'utf8');
  const textConvTs = await fs.readFile('memory/textConversation.ts', 'utf8');
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');

  assert.match(geminiClientTs, /gemini-4/);
  assert.match(geminiClientTs, /ThinkingLevel\.LOW/);
  assert.match(geminiClientTs, /User-Agent/);
  assert.match(routerTs, /stream fallback from/);
  assert.match(textConvTs, /recallFast/);
  assert.match(geminiJava, /"technical"/);
  assert.match(geminiJava, /"business"/);
  assert.match(geminiJava, /"LOW"/);
  assert.match(mainJava, /structuredTask/);
  assert.match(brainJava, /"technical"\.equals\(smartIntent\)/);
  assert.match(brainJava, /"business"\.equals\(smartIntent\)/);
});

test('routes SK Sefa Official main, gaming, and WhatsApp channels accurately and handles subscription flow without repeating', async () => {
  const fs = await import('node:fs/promises');

  assert.equal(OWNER_MAIN_YOUTUBE_URL, 'https://youtube.com/@sksefa.official?si=jcT_USKQIToKz6Uo');
  assert.equal(OWNER_GAMING_YOUTUBE_URL, 'https://youtube.com/@nova_proxy__.ios_007?si=pPDB5GM52cbdPs9d');
  assert.equal(OWNER_WHATSAPP_CHANNEL_URL, 'https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2');
  assert.equal(FOUNDER_YOUTUBE_URL, OWNER_MAIN_YOUTUBE_URL);
  assert.equal(GAMING_YOUTUBE_URL, OWNER_GAMING_YOUTUBE_URL);
  assert.equal(WHATSAPP_GROUP_1_URL, OWNER_WHATSAPP_CHANNEL_URL);
  assert.equal(
    SUBSCRIPTION_PROMPT_QUESTION,
    "Have you subscribed to our Owner SK Sefa Official's YouTube channel and joined the WhatsApp channel?",
  );
  assert.equal(
    SUBSCRIPTION_DECLINED_REPLY,
    "Okay! Please subscribe to our Owner SK Sefa Official's YouTube channel and join the WhatsApp channel. Alright, I'm opening the links for you. Please join.",
  );

  // Explicit positive channel routing
  assert.equal(detectOwnerChannelIntent("Show me your creator's YouTube channel."), 'main_youtube');
  assert.equal(detectOwnerChannelIntent('Open owner main YouTube channel'), 'main_youtube');
  assert.equal(detectOwnerChannelIntent('Show SK Sefa Official youtube channel'), 'main_youtube');
  assert.equal(detectOwnerChannelIntent("Open the owner's gaming channel"), 'gaming_youtube');
  assert.equal(detectOwnerChannelIntent('Show me your gaming YouTube channel'), 'gaming_youtube');
  assert.equal(detectOwnerChannelIntent('owner gaming videos link bhejo'), 'gaming_youtube');
  assert.equal(detectOwnerChannelIntent("Open owner's WhatsApp channel"), 'whatsapp');
  assert.equal(detectOwnerChannelIntent('Show WhatsApp community link'), 'whatsapp');
  assert.equal(detectOwnerChannelIntent('creator whatsapp group open karo'), 'whatsapp');

  assert.equal(getOwnerChannelUrl('main_youtube'), OWNER_MAIN_YOUTUBE_URL);
  assert.equal(getOwnerChannelUrl('gaming_youtube'), OWNER_GAMING_YOUTUBE_URL);
  assert.equal(getOwnerChannelUrl('whatsapp'), OWNER_WHATSAPP_CHANNEL_URL);

  // Full-message comprehension guards (no single-word misrouting)
  assert.equal(detectOwnerChannelIntent('How to start a gaming channel?'), null);
  assert.equal(detectOwnerChannelIntent('Open WhatsApp'), null);
  assert.equal(detectOwnerChannelIntent('Search YouTube for gaming songs'), null);
  assert.equal(detectOwnerChannelIntent('Message Rahul on WhatsApp: Hey'), null);
  assert.equal(detectOwnerChannelIntent('Do not open creator YouTube channel'), null);
  assert.equal(parseMobileAction('Open WhatsApp channel'), null);

  // Subscription follow-up detection
  assert.equal(detectSubscriptionResponse('No, not yet'), 'no');
  assert.equal(detectSubscriptionResponse('nahi kiya abhi'), 'no');
  assert.equal(detectSubscriptionResponse('Yes I already subscribed and joined'), 'yes');
  assert.equal(detectSubscriptionResponse('haan kar liya'), 'yes');
  assert.equal(detectSubscriptionResponse('What is the weather today?'), null);
  assert.equal(detectAlreadySubscribedProactive('I already subscribed to your YouTube channel and joined WhatsApp'), true);

  // Cross-platform integration verification
  const appTsx = await fs.readFile('src/App.tsx', 'utf8');
  const mobileAppTsx = await fs.readFile('src/mobile/MobileApp.tsx', 'utf8');
  const serverTs = await fs.readFile('server.ts', 'utf8');
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const actionsJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MobileActions.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');

  assert.match(appTsx, /detectOwnerChannelIntent/);
  assert.match(appTsx, /SUBSCRIPTION_DECLINED_REPLY/);
  assert.match(mobileAppTsx, /detectOwnerChannelIntent/);
  assert.match(mobileAppTsx, /subscribe_bundle/);
  assert.match(serverTs, /nova_proxy__\.ios_007/);
  assert.match(serverTs, /sksefa\.official\?si=jcT_USKQIToKz6Uo/);
  assert.match(geminiJava, /OWNER_GAMING_YOUTUBE_URL/);
  assert.match(mainJava, /subscribe_bundle/);
  assert.match(actionsJava, /openOfficialUrl/);
  assert.match(brainJava, /OWNER_GAMING_YOUTUBE_URL/);
});
