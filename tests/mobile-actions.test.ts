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

test('opens named apps and WP aliases without a cloud call',()=>{
  for(const [text,app] of [['Open Chrome!','Chrome'],['myraa, open WhatsApp','WhatsApp'],['wp kholo','wp'],['please launch Google Maps','Google Maps']]) assert.deepEqual(parseMobileAction(text),{action:'open_app',app});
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
  assert.equal(detectConversationLanguage('কেমন আছো', 'hi-IN'), 'bn');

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
  assert.match(MYRAA_PERSONALITY, /Main Sefa AI hoon\. Aapki personal AI assistant\./);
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


