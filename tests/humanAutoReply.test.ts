import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  buildAutoReplyPromptDirective,
  computeTypingDelayMs,
  countWords,
  detectAutoReplyLanguage,
  extractStarterPhrase,
  getLanguageBadgeCode,
  getReplyWordBounds,
  isOtpOrBankMessage,
  isSincereAiQuestion,
  shouldSuppressHumor,
  trimCleanlyAtSentenceBoundary,
} from '../shared/autoReplyPolicy';

test('Case 1: Tiny Hinglish message "acha" -> Hinglish, 1-5 words, lowercase casual style, stealth AI', () => {
  const dir = buildAutoReplyPromptDirective({ incomingText: 'acha' });
  assert.equal(dir.lang, 'hi');
  assert.equal(dir.bounds.minWords, 1);
  assert.equal(dir.bounds.maxWords, 5);
  assert.equal(dir.lowercaseStyle, true);
  assert.equal(dir.sincereAiQuestion, false);
  assert.match(dir.promptBlock, /Reply ONLY in Hinglish/);
  assert.match(dir.promptBlock, /between 1 and 5 words/);
});

test('Case 2: Multi-line banter "pata ni / ai hai na tu / kuch bata de" -> casual reply without unprompted AI intro', () => {
  const incoming = 'pata ni\nai hai na tu\nkuch bata de';
  const dir = buildAutoReplyPromptDirective({ incomingText: incoming });
  assert.equal(dir.lang, 'hi');
  assert.equal(dir.sincereAiQuestion, false);
  assert.ok(dir.bounds.minWords >= 5 && dir.bounds.maxWords <= 15);
  assert.match(dir.promptBlock, /NEVER mention being an AI/);
});

test('Case 3: Medium 7-word Hinglish advice "mera gf naraj hai usko kayese manao" -> 5-15 words', () => {
  const msg = 'mera gf naraj hai usko kayese manao';
  assert.equal(countWords(msg), 7);
  const dir = buildAutoReplyPromptDirective({ incomingText: msg });
  assert.equal(dir.lang, 'hi');
  assert.equal(dir.bounds.minWords, 5);
  assert.equal(dir.bounds.maxWords, 15);
  assert.equal(dir.bounds.isLongQuery, false);
});

test('Case 4: Arabic single word "اشتركت" -> Arabic script only, 1-5 words', () => {
  const dir = buildAutoReplyPromptDirective({ incomingText: 'اشتركت' });
  assert.equal(dir.lang, 'ar');
  assert.equal(getLanguageBadgeCode(dir.lang), 'AR');
  assert.equal(dir.bounds.minWords, 1);
  assert.equal(dir.bounds.maxWords, 5);
  assert.match(dir.promptBlock, /Reply ONLY in Arabic \(Arabic script\)\./);
});

test('Case 5: Arabic last message "عطني الحساب" after earlier Hindi -> strictly prioritizes Arabic', () => {
  const mixedThread = 'haan bhai sab badhiya\nعطني الحساب';
  assert.equal(detectAutoReplyLanguage(mixedThread, 'hi-IN'), 'ar');
  const dir = buildAutoReplyPromptDirective({ incomingText: mixedThread });
  assert.equal(dir.lang, 'ar');
  assert.match(dir.promptBlock, /Reply ONLY in Arabic \(Arabic script\)\./);
});

test('Case 6: Joke scenario with humor fun + anti-repeat starter rotation & max 1-in-3 question limit', () => {
  const dir = buildAutoReplyPromptDirective({
    incomingText: 'bhai koi mast joke suna de 😂',
    humorLevel: 'fun',
    recentQuestionCount: 1,
    lastStarter: 'haan yaar',
  });
  assert.equal(dir.humorSuppressed, false);
  assert.equal(dir.questionForbidden, true);
  assert.match(dir.promptBlock, /HUMOR \(FUN\)/);
  assert.match(dir.promptBlock, /Never start this reply with "haan yaar"/);
  assert.match(dir.promptBlock, /0 questions/);
  assert.equal(extractStarterPhrase('Sun ek solid joke...'), 'sun ek');
});

test('Case 7: Sad/upset message automatically suppresses humor even when humorLevel is fun', () => {
  assert.equal(shouldSuppressHumor('bhai aaj bahut dukhi aur pareshan hu, job chali gayi', 'fun'), true);
  assert.equal(shouldSuppressHumor('feeling super sad and heartbroken tonight 💔', 'light'), true);
  const dir = buildAutoReplyPromptDirective({
    incomingText: 'bhai aaj bahut pareshan hu tension ho rahi hai',
    humorLevel: 'fun',
  });
  assert.equal(dir.humorSuppressed, true);
  assert.match(dir.promptBlock, /HUMOR OFF \(SAFETY\/MOOD\)/);
});

test('Case 8: Link request keeps existing owner YouTube & WhatsApp URLs intact', async () => {
  const dir = buildAutoReplyPromptDirective({ incomingText: 'apne youtube channel ka link bhej do' });
  assert.equal(dir.lang, 'hi');
  assert.equal(dir.bounds.minWords, 5);
  assert.equal(dir.bounds.maxWords, 15);

  const geminiJava = await fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8');
  assert.match(geminiJava, /OWNER_MAIN_YOUTUBE_URL/);
  assert.match(geminiJava, /OWNER_GAMING_YOUTUBE_URL/);
  assert.match(geminiJava, /OWNER_WHATSAPP_CHANNEL_URL/);
});

test('Case 9: Sincere AI identity questions ("are you AI?", "kya tu ek AI hai?") confirm casually & briefly', () => {
  assert.equal(isSincereAiQuestion('are you an AI?'), true);
  assert.equal(isSincereAiQuestion('kya tu ek AI hai?'), true);
  assert.equal(isSincereAiQuestion('هل أنت ذكاء اصطناعي؟'), true);
  const dir = buildAutoReplyPromptDirective({ incomingText: 'are you an AI?' });
  assert.equal(dir.lang, 'en');
  assert.equal(dir.sincereAiQuestion, true);
  assert.match(dir.promptBlock, /AI IDENTITY \(SINCERE QUESTION\)/);
});

test('Case 10: 40-word detailed question -> 30-150 words and sentence-boundary trim never chops under 30 words', () => {
  const q40 = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ') + '?';
  const bounds = getReplyWordBounds(q40, 'match');
  assert.equal(bounds.minWords, 30);
  assert.equal(bounds.maxWords, 150);
  assert.equal(bounds.isLongQuery, true);

  const reply160 = Array.from({ length: 160 }, (_, i) => (i === 139 ? 'done.' : `tok${i}`)).join(' ');
  const trimmed = trimCleanlyAtSentenceBoundary(reply160, bounds.minWords, bounds.maxWords);
  const wc = countWords(trimmed);
  assert.ok(wc >= 30 && wc <= 150, `Expected 30..150 words, got ${wc}`);
  assert.ok(trimmed.endsWith('.'));
});

test('Case 11: 100-word detailed message -> 30-150 words and generous token budget', () => {
  const msg100 = Array.from({ length: 100 }, (_, i) => `explain${i}`).join(' ');
  const bounds = getReplyWordBounds(msg100, 'match');
  assert.equal(bounds.minWords, 30);
  assert.equal(bounds.maxWords, 150);
  assert.ok(bounds.maxOutputTokens >= 512);

  const shortMode = getReplyWordBounds(msg100, 'short');
  assert.equal(shortMode.maxWords, 60);
  const detailedMode = getReplyWordBounds(msg100, 'detailed');
  assert.equal(detailedMode.maxWords, 165);
});

test('Case 12: OTP & bank alerts skipped safely; natural 1000-4000ms typing delay; Java & UI settings parity verified', async () => {
  assert.equal(isOtpOrBankMessage('482910 is your OTP for login. Do not share with anyone.'), true);
  assert.equal(isOtpOrBankMessage('Rs. 4,500 debited from A/C XX9182 via UPI Ref 123456.'), true);
  assert.equal(isOtpOrBankMessage('bhai 500 bhej de chai ke liye'), false);

  const shortDelay = computeTypingDelayMs('hmm');
  const medDelay = computeTypingDelayMs('haan bhai abhi nikal raha hu bas paanch minute');
  const hugeDelay = computeTypingDelayMs('x '.repeat(80));
  assert.ok(shortDelay >= 1000 && shortDelay <= 1500);
  assert.ok(medDelay > shortDelay && medDelay <= 4000);
  assert.equal(hugeDelay, 4000);

  const [geminiJava, brainJava, waSvcJava, directSvcJava, mainJava, settingsTsx] = await Promise.all([
    fs.readFile('android/app/src/main/java/com/myraa/mobile/GeminiAccess.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/MainActivity.java', 'utf8'),
    fs.readFile('src/mobile/MobileSettingsPanel.tsx', 'utf8'),
  ]);

  assert.match(geminiJava, /extractLastIncomingSegment/);
  assert.match(geminiJava, /isArabicChar/);
  assert.match(brainJava, /KEY_REPLY_LENGTH/);
  assert.match(brainJava, /KEY_HUMOR_LEVEL/);
  assert.match(brainJava, /isOtpOrBankMessage/);
  assert.match(brainJava, /isSincereAiIdentityQuestion/);
  assert.match(brainJava, /trimCleanlyAtSentenceBoundary/);
  assert.match(brainJava, /deleteAutoReplyLogEntry/);
  assert.match(waSvcJava, /isOtpOrBankMessage/);
  assert.match(waSvcJava, /computeTypingDelayMs/);
  assert.match(directSvcJava, /isOtpOrBankMessage/);
  assert.match(directSvcJava, /computeTypingDelayMs/);
  assert.match(mainJava, /deleteWhatsAppAutoReplyLog/);
  assert.match(mainJava, /resendWhatsAppAutoReplyLog/);
  assert.match(settingsTsx, /Reply length/);
  assert.match(settingsTsx, /Humor level/);
});
