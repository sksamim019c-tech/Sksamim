import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMobileAction } from '../src/mobile/actions';
import {
  buildConversationDirective,
  detectConversationLanguage,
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
test('detects Bengali without forcing Hindi and recognizes Sefa AI identity + automatic writing',()=>{
  assert.equal(detectConversationLanguage('kemon acho tumi', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('ami bhalo achi, ki korcho?', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('কেমন আছো', 'hi-IN'), 'bn');
  assert.equal(detectConversationLanguage('tum kaun ho bhai', 'bn-IN'), 'hi');
  assert.equal(detectConversationLanguage('write a short leave email to my manager', 'hi-IN'), 'en');
  assert.equal(isWritingRequest('ekta WhatsApp reply likhe dao boss ke'), true);
  assert.equal(isWritingRequest('kemon acho'), false);
  const bnDirective = buildConversationDirective('ki korcho ekhon', 'hi-IN');
  assert.match(bnDirective, /English letters/i);
  assert.match(bnDirective, /NEVER reply in Hindi/i);
  assert.match(MYRAA_PERSONALITY, /Main Sefa AI hoon\. Aapki personal AI assistant\./);
});

