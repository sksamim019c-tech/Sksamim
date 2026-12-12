import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  buildConversationDirective,
  buildPersonalityModeDirective,
  CREATOR_OWNER_RESPONSE,
  DEFAULT_PERSONALITY_MODE,
  detectConversationLanguage,
  detectSenderBehavior,
  detectSmartIntent,
  isMediaNotificationPlaceholder,
  MYRAA_PERSONALITY,
  normalizePersonalityMode,
  PERSONALITY_MODE_META,
  rankYouTubeCandidatesFromHtml,
  searchVerifiedYouTubeVideo,
  verifyYouTubeVideoCandidate,
} from '../shared/conversation';
import { DEFAULT_APP_SETTINGS, normalizeSettings } from '../settings/appSettings';

test('defaults to friendly human-friend personality and normalizes all 9 personality modes', () => {
  assert.equal(DEFAULT_PERSONALITY_MODE, 'friendly');
  assert.equal(DEFAULT_APP_SETTINGS.behavior.personalityMode, 'friendly');
  assert.equal(PERSONALITY_MODE_META.length, 9);
  assert.deepEqual(
    PERSONALITY_MODE_META.map((m) => m.id),
    ['normal', 'friendly', 'funny', 'roast', 'professional', 'family', 'girlfriend', 'boyfriend', 'custom'],
  );

  assert.equal(normalizePersonalityMode('funny'), 'funny');
  assert.equal(normalizePersonalityMode('ROAST'), 'roast');
  assert.equal(normalizePersonalityMode('professional'), 'professional');
  assert.equal(normalizePersonalityMode('unknown_mode'), 'friendly');

  const normalizedSettings = normalizeSettings({ behavior: { personalityMode: 'roast' } });
  assert.equal(normalizedSettings.behavior.personalityMode, 'roast');
  const defaultNormalized = normalizeSettings({});
  assert.equal(defaultNormalized.behavior.personalityMode, 'friendly');

  for (const mode of ['normal', 'friendly', 'funny', 'roast', 'professional'] as const) {
    const dir = buildPersonalityModeDirective(mode);
    assert.match(dir, /PERSONALITY MODE \(/i);
  }
});

test('enforces natural multilingual matching (Hindi, Hinglish, Mixed, Bengali, Banglish, English) and bans repetitive greetings', () => {
  // Mixed Hindi + English and pure Hinglish
  assert.equal(detectConversationLanguage('Aaj office mein bahut workload hai yaar, mood off ho gaya', 'en-US'), 'hi');
  assert.equal(detectConversationLanguage('आज मौसम काफी बढ़िया लग रहा है', 'en-US'), 'hi_script');
  assert.equal(detectConversationLanguage('আজকে খুব ভালো লাগছে ভাই', 'hi-IN'), 'bn_script');
  assert.equal(detectConversationLanguage('ajke office e khub chap chilo', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('Why did the server return 502 today?', 'hi-IN'), 'en');

  // Repetitive greeting ban & completeness guarantees
  assert.match(MYRAA_PERSONALITY, /STRICTLY AVOID REPETITIVE GREETINGS/i);
  assert.match(MYRAA_PERSONALITY, /How are you\?/i);
  assert.match(MYRAA_PERSONALITY, /COMPLETE & MEANINGFUL REPLIES/i);
  assert.match(MYRAA_PERSONALITY, /SK Sefa Official\./);
  assert.equal(CREATOR_OWNER_RESPONSE, 'My creator and developer is SK Sefa Official.');

  const friendlyDir = buildConversationDirective('Aaj ghar pe sab badhiya hai yaar', 'hi-IN', 'friendly');
  assert.match(friendlyDir, /FRIENDLY/i);
  assert.match(friendlyDir, /REPLY COMPLETENESS/i);
  assert.doesNotMatch(friendlyDir, /1 to 6 words MAX/i);
});

test('distinguishes playful teasing, genuine rudeness, serious/emotional context, and family warmth', () => {
  assert.equal(detectSenderBehavior('haha tu toh bada smart ban raha hai 😂'), 'playful');
  assert.equal(detectSenderBehavior('shut up useless bot, stupid nonsense'), 'rude');
  assert.equal(detectSenderBehavior('aaj bahut tension aur stress hai, exam kharab gaya'), 'serious');
  assert.equal(detectSenderBehavior('mummy papa ghar pe sab theek hain'), 'family');
  assert.equal(detectSenderBehavior('thank you bro, bahut helpful tha'), 'respectful');

  const seriousDirective = buildConversationDirective('I am feeling very lonely and depressed tonight', 'en-US', 'roast');
  assert.match(seriousDirective, /EMPATHETIC SERIOUS MODE/i);
  assert.match(seriousDirective, /Drop jokes\/roasting/i);

  const rudeDirective = buildConversationDirective('bakwas band kar idiot', 'hi-IN', 'friendly');
  assert.match(rudeDirective, /BLUNT \/ SARCASTIC MIRROR|RESPECT & POISE MODE/i);
  assert.match(rudeDirective, /without ever using.*(?:slurs|hate speech|abusive)/i);

  const roastDirective = buildConversationDirective('tu toh slow hai bro 😂', 'hi-IN', 'roast');
  assert.match(roastDirective, /TONE & ROAST MODE/i);
});

test('ranks official YouTube videos higher and verifies candidates via oEmbed before returning watch links', async () => {
  const sampleHtml = `
    {"videoId":"adVideo12345","title":{"runs":[{"text":"Sponsored Product Ad"}]},"adBadges":[{}]}
    {"videoId":"dQw4w9WgXcQ","title":{"runs":[{"text":"Kesariya Official Music Video - Arijit Singh"}]}}
    {"videoId":"abcDEF12345","title":{"runs":[{"text":"Kesariya LoFi Cover"}]}}
  `;
  const ranked = rankYouTubeCandidatesFromHtml(sampleHtml, 'Kesariya Arijit Singh official');
  assert.equal(ranked[0], 'dQw4w9WgXcQ');
  assert.notEqual(ranked[0], 'adVideo12345');

  // Verify oEmbed helper with mocked fetch
  const mockFetchGood: typeof fetch = async (url) => {
    const u = String(url);
    if (u.includes('/results?')) {
      return new Response(sampleHtml, { status: 200 });
    }
    if (u.includes('oembed') && u.includes('dQw4w9WgXcQ')) {
      return new Response(JSON.stringify({ title: 'Kesariya (Official Video)', author_name: 'Sony Music India' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404 });
  };

  const singleVerify = await verifyYouTubeVideoCandidate('dQw4w9WgXcQ', mockFetchGood);
  assert.equal(singleVerify.verified, true);
  assert.equal(singleVerify.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(singleVerify.title, 'Kesariya (Official Video)');

  const fullResult = await searchVerifiedYouTubeVideo('Kesariya Arijit Singh', mockFetchGood);
  assert.equal(fullResult.verified, true);
  assert.equal(fullResult.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(fullResult.authorName, 'Sony Music India');

  // When oEmbed rejects all candidates, never invent a broken watch URL — fall back honestly to YouTube search URL
  const mockFetchFail: typeof fetch = async (url) => {
    const u = String(url);
    if (u.includes('/results?')) return new Response(sampleHtml, { status: 200 });
    return new Response('Not Found', { status: 404 });
  };
  const fallbackResult = await searchVerifiedYouTubeVideo('Kesariya Arijit Singh', mockFetchFail);
  assert.equal(fallbackResult.verified, false);
  assert.match(fallbackResult.url, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
});

test('verifies Android native upgrades: persistent dedup, multi-message burst extraction, foreground keepalive, personalityMode, and Java 8 safety', async () => {
  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');
  const textConvTs = await fs.readFile('memory/textConversation.ts', 'utf8');
  const serverTs = await fs.readFile('server.ts', 'utf8');

  assert.match(geminiJava, /normalizePersonalityMode/);
  assert.match(geminiJava, /detectSenderBehavior/);
  assert.match(geminiJava, /DEFAULT_PERSONALITY_MODE\s*=\s*"friendly"/);
  assert.doesNotMatch(geminiJava, /1 to 6 words max/i);

  assert.match(brainJava, /KEY_DEDUP_STATE_JSON\s*=\s*"wa_dedup_v1"/);
  assert.match(brainJava, /KEY_PERSONALITY_MODE\s*=\s*"personalityMode"/);
  assert.match(brainJava, /searchYouTubeVerified/);
  assert.match(brainJava, /verifyYouTubeCandidateOembed/);

  assert.match(listenerJava, /startForegroundService\(fgIntent\)/);
  assert.match(listenerJava, /isMessageFromSelf/);
  assert.match(directJava, /hasRecentSentEcho\(prefs,\s*chatKey,\s*incomingText\)/);

  assert.match(mainJava, /searchYouTubeVerified/);
  assert.match(mainJava, /personalityMode/);
  assert.match(textConvTs, /searchVerifiedYouTubeVideo/);
  assert.match(serverTs, /buildPersonalityModeDirective/);

  // Ensure strict Java 8 syntax in all modified Android Java files
  for (const [name, src] of [
    ['GeminiAccess.java', geminiJava],
    ['AutoReplyBrain.java', brainJava],
    ['WhatsAppAutoReplyService.java', listenerJava],
    ['WhatsAppDirectReplyService.java', directJava],
    ['MainActivity.java', mainJava],
  ]) {
    assert.doesNotMatch(src, /\bvar\s+/, `${name} must remain Java 8 compatible`);
    assert.doesNotMatch(src, /\bList\.of\(|Map\.of\(|Set\.of\(|\.isBlank\(/, `${name} must remain Java 8 compatible`);
  }
});

test('prevents unsolicited media/search links on casual remarks and syncs Android WhatsApp conversation context', async () => {
  // Conversational reactions & unviewable media placeholders must NOT trigger video/song/search links
  for (const casualRemark of [
    'Kaisa laga video',
    'Sent a video',
    'video mast tha bhai',
    'song acha laga',
    'latest kya scene hai',
  ]) {
    assert.equal(detectSmartIntent(casualRemark), 'chat', casualRemark);
  }

  // Explicit requests still route accurately
  assert.equal(detectSmartIntent('mujhe ek funny video bhejo'), 'video');
  assert.equal(detectSmartIntent('arijit singh song link bhejo'), 'song');
  assert.equal(detectSmartIntent('kesariya song sunao'), 'song');

  assert.equal(isMediaNotificationPlaceholder('Sent a video'), true);
  assert.equal(isMediaNotificationPlaceholder('📷 Photo'), true);
  assert.equal(isMediaNotificationPlaceholder('Aaj kya chal raha hai'), false);

  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  const brainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8');
  const listenerJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8');
  const directJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8');
  const mainJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8');

  assert.match(geminiJava, /isMediaNotificationPlaceholder/);
  assert.match(geminiJava, /isStopAiRequest/);
  assert.match(geminiJava, /generateReplyWithImage/);
  assert.match(brainJava, /syncExternalContextTurns/);
  assert.match(brainJava, /NEVER SEND UNSOLICITED LINKS OR VIDEOS/);
  assert.match(brainJava, /FRIENDLY \+ MATCH REPLY/);
  assert.match(brainJava, /NaturalFollowUpHint/);
  assert.match(brainJava, /normalizeDedupStorageKey/);
  assert.match(brainJava, /\[PHOTO ATTACHED IN CHAT\]/);
  const mediaResolverJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppMediaResolver.java', 'utf8');
  assert.match(listenerJava, /syncExternalContextTurns/);
  assert.match(listenerJava, /WhatsAppMediaResolver\.(resolveIncomingPhoto|encodeBitmap)/);
  assert.match(mediaResolverJava, /Bitmap\.createScaledBitmap|Base64\.encodeToString/);
  assert.match(directJava, /syncExternalContextTurns/);
  assert.match(directJava, /ACTION_FOCUS/);
  assert.match(directJava, /hasSendContentDescription/);
  assert.match(directJava, /conversation_entry_action_button/);
  assert.match(mainJava, /appendChatTurnNormalized/);
});

test('supports Friendly + Match Reply mode and angry/sad emoji classification', () => {
  const friendlyMeta = PERSONALITY_MODE_META.find((m) => m.id === 'friendly');
  assert.equal(friendlyMeta?.label, 'Friendly + Match');
  assert.equal(detectSenderBehavior('gussa aa raha hai 😡😡'), 'angry');
  assert.equal(detectSenderBehavior('bahut bura laga 😭😔'), 'serious');
  const angryDirective = buildConversationDirective('😡 bakwas mat kar yaar', 'hi-IN', 'friendly');
  assert.match(angryDirective, /CALM DE-ESCALATION|RESPECT|FRIENDLY/i);
});

