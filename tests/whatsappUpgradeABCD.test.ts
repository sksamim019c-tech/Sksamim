import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ALLOWED_EXTERNAL_HOSTS,
  isAllowedExternalUrl,
} from '../src/components/ChannelIcons';
import {
  GEMINI_API_KEY_URL,
  PROVIDER_API_KEYS_CATALOG,
  createEmptyProviderKeysMap,
  deleteStudioApiKey,
  getProviderApiKeysStateMap,
  markProviderKeyNeededUnified,
  saveStudioApiKey,
} from '../src/mobile/coding/studioSecrets';

const ANDROID_JAVA_DIR = 'android/app/src/main/java/com/myraa/mobile';

test('Part A: Full-resolution WhatsApp photo resolver, download wait, OCR, unclear guard, and photo logging', async () => {
  const [resolverJava, geminiJava, brainJava, listenerJava, manifest] = await Promise.all([
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppMediaResolver.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/GeminiAccess.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/AutoReplyBrain.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppAutoReplyService.java`, 'utf8'),
    fs.readFile('android/app/src/main/AndroidManifest.xml', 'utf8'),
  ]);

  // Manifest permissions for reading original WhatsApp media files
  assert.match(manifest, /android\.permission\.READ_MEDIA_IMAGES/);
  assert.match(manifest, /android\.permission\.READ_MEDIA_AUDIO/);
  assert.match(manifest, /android\.permission\.READ_EXTERNAL_STORAGE/);

  // Photo resolver: 2048px cap, JPEG 90%, EXIF rotation, download wait, WhatsApp folders + MediaStore fallback
  assert.match(resolverJava, /MAX_IMAGE_SIDE_PX\s*=\s*2048/);
  assert.match(resolverJava, /JPEG_QUALITY\s*=\s*90/);
  assert.match(resolverJava, /waitUntilFileStable\(/);
  assert.match(resolverJava, /WhatsApp\/Media\/WhatsApp Images/);
  assert.match(resolverJava, /WhatsApp\/Media\/WhatsApp Documents/);
  assert.match(resolverJava, /MediaStore\.Images\.Media\.EXTERNAL_CONTENT_URI/);
  assert.match(resolverJava, /readExifRotationDegrees\(/);

  // Gemini waits cleanly for photo/media analysis (no fast/short instant timeout cutoffs on media)
  assert.match(geminiJava, /public String generateReplyWithMedia[\s\S]*generateReply\(key, candidateModels, systemInstruction, patched, maxOutputTokens, enableGoogleSearch, false, observer\)/);

  // OCR, private medical/ID/certificate protection, no guessing, [SEE: ...] + [UNCLEAR_MEDIA], and width/height/fullImage log
  assert.match(brainJava, /class PhotoLogMetadata/);
  assert.match(brainJava, /width=[\s\S]*height=[\s\S]*fullImage=/);
  assert.match(brainJava, /HIGH-RES PHOTO \/ DOCUMENT OCR ANALYSIS/);
  assert.match(brainJava, /PRIVATE DOCUMENT GUARD/);
  assert.match(brainJava, /\[UNCLEAR_MEDIA\]/);
  assert.match(brainJava, /\[SEE:/);
  assert.match(brainJava, /buildUnclearPhotoLine\(/);

  // WhatsAppAutoReplyService uses WhatsAppMediaResolver and logs photoMeta, without old 768px downscaling
  assert.match(listenerJava, /WhatsAppMediaResolver\.resolvePhoto\(/);
  assert.match(listenerJava, /photoMeta\.formatLogNote\(\)/);
  assert.doesNotMatch(listenerJava, /768/);
});

test('Part B: Reliable replies for long text, 1s-5m voice notes, retries, deleted-message skip, and per-chat FIFO queue', async () => {
  const [resolverJava, geminiJava, brainJava, listenerJava, directJava] = await Promise.all([
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppMediaResolver.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/GeminiAccess.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/AutoReplyBrain.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppAutoReplyService.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppDirectReplyService.java`, 'utf8'),
  ]);

  // Voice note duration support up to ~5 minutes (8MB) with download stabilization
  assert.match(resolverJava, /MAX_AUDIO_BYTES\s*=\s*8\s*\*\s*1024\s*\*\s*1024/);
  assert.match(resolverJava, /readAudioUriWithWait\(/);

  // Transcription retries (up to 2 retries = 3 attempts) & long incoming text chunk summarization (preserving points)
  assert.match(geminiJava, /transcribeAndClassifyVoiceNote\(/);
  assert.match(geminiJava, /TRANSCRIPTION_FAILED/);
  assert.match(geminiJava, /maxRetries\s*=\s*2|attempt\s*<=\s*2|retry\s*<\s*2/);
  assert.match(geminiJava, /summarizeLongTextPreservingPoints\(/);
  assert.match(brainJava, /buildVoiceResendPrompt\(/);

  // Retry queue allows full messages instead of truncating at 1500 chars
  assert.match(brainJava, /truncate\(incomingText,\s*4200\)/);

  // Deleted message detection across listener + direct service logs exact "message deleted"
  assert.match(brainJava, /isDeletedMessagePlaceholder\(/);
  assert.match(brainJava, /this message was deleted/);
  assert.match(listenerJava, /"message deleted"/);
  assert.match(directJava, /"message deleted"/);

  // Sequential per-chat FIFO queue instead of dropping concurrent messages when inFlight
  assert.match(brainJava, /submitChatTask\(/);
  assert.match(brainJava, /CHAT_SERIAL_EXECUTORS/);
  assert.match(listenerJava, /AutoReplyBrain\.submitChatTask\(/);
  assert.match(directJava, /AutoReplyBrain\.submitChatTask\(/);
  assert.match(brainJava, /acquireIncomingSlot\([\s\S]*mediaDedupKey/);

  // Exact failure/skip reasons logged
  assert.match(listenerJava, /"transcription failed"/);
  assert.match(listenerJava, /"too long"/);
  assert.match(listenerJava, /"timeout"/);
  assert.match(listenerJava, /"CC mode"/);
  assert.match(listenerJava, /"key missing:/);
  assert.match(directJava, /"transcription failed"/);
  assert.match(directJava, /"timeout"/);
});

test('Part C: Places/Maps fallback, YouTube Search + SafeSearch, >6s Hold line, and strict private-info refusal', async () => {
  const [placesJava, geminiJava, brainJava, listenerJava, directJava] = await Promise.all([
    fs.readFile(`${ANDROID_JAVA_DIR}/PlaceAndMediaSearch.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/GeminiAccess.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/AutoReplyBrain.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppAutoReplyService.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/WhatsAppDirectReplyService.java`, 'utf8'),
  ]);

  // Places chain: Google Places -> Foursquare -> OpenStreetMap Nominatim + Maps link
  assert.match(placesJava, /searchVerifiedPlaces\(/);
  assert.match(placesJava, /queryGooglePlaces\(/);
  assert.match(placesJava, /queryFoursquarePlaces\(/);
  assert.match(placesJava, /queryNominatimPlaces\(/);
  assert.match(placesJava, /google\.com\/maps\/search/);
  assert.match(placesJava, /KeyVault\.setServiceNeeded\(prefs,\s*KeyVault\.SERVICE_GOOGLE_PLACES/);
  assert.match(placesJava, /KeyVault\.setServiceNeeded\(prefs,\s*KeyVault\.SERVICE_FOURSQUARE/);

  // YouTube search API (safeSearch=strict) + KeyVault Needed tracking + oEmbed fallback
  assert.match(placesJava, /searchYouTubeWithOptionalApi\(/);
  assert.match(placesJava, /safeSearch=strict/);
  assert.match(placesJava, /KeyVault\.setServiceNeeded\(prefs,\s*KeyVault\.SERVICE_YOUTUBE_DATA/);

  // Typed + voice-transcribed + photo routing for "places", "ideas", "video"
  assert.match(geminiJava, /"places"/);
  assert.match(geminiJava, /"ideas"/);
  assert.match(geminiJava, /"video"/);
  assert.match(brainJava, /PlaceAndMediaSearch\.searchVerifiedPlaces\(/);
  assert.match(brainJava, /PlaceAndMediaSearch\.(resolveVideoForReply|searchYouTubeWithOptionalApi)\(/);

  // 6-second hold message callback wired in AutoReplyBrain + Listener + DirectReply
  assert.match(brainJava, /HOLD_SCHEDULER/);
  assert.match(brainJava, /6000L/);
  assert.match(brainJava, /interface HoldReplyCallback/);
  assert.match(brainJava, /buildHoldLine\(/);
  assert.match(listenerJava, /HoldReplyCallback/);
  assert.match(directJava, /HoldReplyCallback/);

  // Strict privacy refusal on private personal info requests (OTP, password, bank/UPI, home address, live location, private files)
  assert.match(brainJava, /isPrivatePersonalInfoRequest\(/);
  assert.match(brainJava, /buildPrivateInfoRefusalReply\(/);
});

test('Part D: Settings API Keys UI, Keystore storage, MainActivity bridge, server test route, and Studio sharing', async () => {
  const [keyVaultJava, mainJava, settingsTsx, appTsx, typesTs, aiProtocolTs, serverTs] = await Promise.all([
    fs.readFile(`${ANDROID_JAVA_DIR}/KeyVault.java`, 'utf8'),
    fs.readFile(`${ANDROID_JAVA_DIR}/MainActivity.java`, 'utf8'),
    fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8'),
    fs.readFile('src/mobile/MobileApp.tsx', 'utf8'),
    fs.readFile('src/mobile/mobileTypes.ts', 'utf8'),
    fs.readFile('src/mobile/coding/aiProtocol.ts', 'utf8'),
    fs.readFile('server.ts', 'utf8'),
  ]);

  // Encrypted Android Keystore KeyVault + masked last4 + Needed/Test state
  assert.match(keyVaultJava, /AES\/GCM\/NoPadding/);
  assert.match(keyVaultJava, /SERVICE_GOOGLE_PLACES\s*=\s*"google_places"/);
  assert.match(keyVaultJava, /SERVICE_YOUTUBE_DATA\s*=\s*"youtube_data"/);
  assert.match(keyVaultJava, /SERVICE_FOURSQUARE\s*=\s*"foursquare"/);
  assert.match(keyVaultJava, /SERVICE_UNSPLASH\s*=\s*"unsplash"/);
  assert.match(keyVaultJava, /SERVICE_PEXELS\s*=\s*"pexels"/);
  assert.match(keyVaultJava, /SERVICE_PIXABAY\s*=\s*"pixabay"/);
  assert.match(keyVaultJava, /getNamedSecretLast4\(/);
  assert.match(keyVaultJava, /setServiceNeeded\(/);
  assert.match(keyVaultJava, /setServiceTestStatus\(/);

  // MainActivity bridge & Chrome Custom Tabs support for official signup pages
  assert.match(mainJava, /getProviderApiKeysState\(/);
  assert.match(mainJava, /saveProviderApiKey\(/);
  assert.match(mainJava, /deleteProviderApiKey\(/);
  assert.match(mainJava, /testProviderApiKey\(/);
  assert.match(mainJava, /readClipboardText\(/);
  assert.match(mainJava, /markProviderKeyNeeded\(/);
  assert.match(mainJava, /verifyProviderKeyLive\(/);
  assert.match(mainJava, /customtabs\.extra\.SESSION/);

  // Existing Gemini Settings controls & IDs preserved + all 6 optional service rows added cleanly inside Settings -> AI models & keys
  assert.match(settingsTsx, /id="key"/);
  assert.match(settingsTsx, /id="save"/);
  assert.match(settingsTsx, /id="check-connection"/);
  assert.match(settingsTsx, /id="settings-status"/);
  assert.match(settingsTsx, /PROVIDER_API_KEYS_CATALOG/);
  assert.match(settingsTsx, /1\. Sign in.*2\. Create key.*3\. Copy it/);
  assert.match(settingsTsx, /Get key/);
  assert.match(settingsTsx, /Paste/);
  assert.match(settingsTsx, /Test/);
  assert.match(settingsTsx, /Remove/);
  assert.match(settingsTsx, /Not set/);
  assert.match(settingsTsx, /Working/);
  assert.match(settingsTsx, /Invalid:/);
  assert.match(settingsTsx, /Needed/);

  // MobileApp wires provider key state + handlers into MobileSettingsPanel
  assert.match(appTsx, /providerKeysState=\{providerKeysState\}/);
  assert.match(appTsx, /testingProviderKey=\{testingProviderKey\}/);
  assert.match(appTsx, /onSaveProviderKey=\{handleSaveProviderKey\}/);
  assert.match(appTsx, /onDeleteProviderKey=\{handleDeleteProviderKey\}/);
  assert.match(appTsx, /onTestProviderKey=\{handleTestProviderKey\}/);

  // TypeScript types & Studio secrets/protocol integration + server validation endpoint
  assert.match(typesTs, /keyLast4\?:\s*string/);
  assert.match(typesTs, /type ProviderApiKeyId\s*=/);
  assert.match(aiProtocolTs, /bridge\?\.markProviderKeyNeeded\?\.\('unsplash', true\)/);
  assert.match(aiProtocolTs, /performProxiedStudioApiRequest/);
  assert.match(serverTs, /app\.post\("\/api\/studio\/provider-key-test"/);

  // Runtime catalog verification (8 services including giphy/tenor + official allowlisted URLs)
  assert.equal(PROVIDER_API_KEYS_CATALOG.length, 8);
  assert.ok(isAllowedExternalUrl(GEMINI_API_KEY_URL));
  for (const item of PROVIDER_API_KEYS_CATALOG) {
    assert.ok(
      ALLOWED_EXTERNAL_HOSTS.has(new URL(item.getKeyUrl).hostname.toLowerCase()),
      `${item.id} getKeyUrl must be allowlisted in ALLOWED_EXTERNAL_HOSTS`,
    );
    assert.ok(isAllowedExternalUrl(item.getKeyUrl));
  }

  // Runtime studioSecrets fallback map & non-secret metadata behavior
  const emptyMap = createEmptyProviderKeysMap();
  assert.equal(Object.keys(emptyMap).length, 8);
  const saved = await saveStudioApiKey('google_places', 'AIzaSyTestExampleKey9876');
  assert.equal(saved.ok, true);
  let stateMap = getProviderApiKeysStateMap();
  assert.equal(stateMap.google_places.configured, true);
  assert.equal(stateMap.google_places.last4, '9876');

  markProviderKeyNeededUnified('youtube_data', true);
  stateMap = getProviderApiKeysStateMap();
  assert.equal(stateMap.youtube_data.needed, true);

  deleteStudioApiKey('google_places');
  stateMap = getProviderApiKeysStateMap();
  assert.equal(stateMap.google_places.configured, false);
  assert.equal(stateMap.google_places.last4, '');
});

test('All Android Java files strictly comply with Java 8 syntax and zero AndroidX imports', async () => {
  const entries = await fs.readdir(ANDROID_JAVA_DIR);
  const javaFiles = entries.filter((f) => f.endsWith('.java'));
  assert.ok(javaFiles.includes('WhatsAppMediaResolver.java'));
  assert.ok(javaFiles.includes('PlaceAndMediaSearch.java'));

  for (const file of javaFiles) {
    const src = await fs.readFile(path.join(ANDROID_JAVA_DIR, file), 'utf8');
    assert.doesNotMatch(src, /^import\s+androidx\./m, `${file} must not import AndroidX`);
    assert.doesNotMatch(src, /\bvar\s+[a-zA-Z_]/, `${file} must stay Java 8 (no var)`);
    assert.doesNotMatch(src, /\b(?:List|Map|Set)\.of\(/, `${file} must stay Java 8 (no .of collections)`);
    assert.doesNotMatch(src, /\.isBlank\(\)/, `${file} must stay Java 8 (no String.isBlank)`);
  }
});
