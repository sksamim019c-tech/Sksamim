import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('CC Draft Mode prepares & saves background drafts for closed chats, flushes on open, supports stickers/media, and never clicks Send', async () => {
  const [brainJava, listenerJava, directJava] = await Promise.all([
    fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppAutoReplyService.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8'),
  ]);

  // Persistent pending CC draft store + instant broadcast to active AccessibilityService
  assert.match(brainJava, /ACTION_CC_DRAFT_READY/);
  assert.match(brainJava, /KEY_CC_PENDING_DRAFTS_JSON/);
  assert.match(brainJava, /savePendingCcDraft\(/);
  assert.match(brainJava, /getPendingCcDraft\(/);
  assert.match(brainJava, /hasPendingCcDraftForIncoming\(/);
  assert.match(brainJava, /clearPendingCcDraft\(/);

  // Notification listener drafts in background when CC is ON and never calls sendInlineReply in processCcDraftInBackground
  assert.match(listenerJava, /processCcDraftInBackground\(/);
  assert.match(listenerJava, /savePendingCcDraft\(/);
  const ccBgStart = listenerJava.indexOf('private void processCcDraftInBackground(');
  assert.ok(ccBgStart >= 0);
  const ccBgEnd = listenerJava.indexOf('private void storePendingDraftAndNotify(', ccBgStart);
  const ccBgMethod = listenerJava.slice(ccBgStart, ccBgEnd);
  assert.doesNotMatch(ccBgMethod, /sendInlineReply/);
  assert.doesNotMatch(ccBgMethod, /postPreparedNotification/);

  // Accessibility service flushes saved pending drafts on chat open, protects user input, and never clicks Send when CC is ON
  assert.match(directJava, /ccDraftReadyReceiver/);
  assert.match(directJava, /getPendingCcDraft\(prefs,\s*chatKey,\s*chatTitle\)/);
  assert.match(directJava, /isUserOwnedDraftInEntry\(/);
  assert.match(directJava, /setEntryTextWithRetry\(/);
  assert.match(directJava, /boolean effectivelyAutoSend = autoSend && !draftOnly && !liveCc;/);
  assert.match(directJava, /if \(!effectivelyAutoSend\)/);

  // Sticker, GIF, voice, photo, video, document extraction in open-chat rows & notifications
  assert.match(directJava, /💟 Sticker/);
  assert.match(directJava, /🎞️ GIF/);
  assert.match(directJava, /🎤 Voice message/);
  assert.match(directJava, /📷 Photo/);
  assert.match(listenerJava, /💟 Sticker/);
});

test('CC-OFF open-chat AI Max auto-reply removes scroll_bottom & compose-draft blockers and fixes WhatsApp accessibility detection', async () => {
  const [brainJava, directJava] = await Promise.all([
    fs.readFile('android/app/src/main/java/com/myraa/mobile/AutoReplyBrain.java', 'utf8'),
    fs.readFile('android/app/src/main/java/com/myraa/mobile/WhatsAppDirectReplyService.java', 'utf8'),
  ]);

  // Must NOT block CC-OFF replies when compose box or scroll_bottom FAB is visible
  assert.doesNotMatch(directJava, /if\s*\(\s*!ccMode\s*&&\s*userHasDraft\s*\)\s*return;/);
  assert.doesNotMatch(directJava, /isScrollBottomVisible/);

  // Only CC / draftOnly may block on user-typed compose draft inside dispatchDirectReply
  assert.match(directJava, /boolean blockedByUserDraft = \(liveCc \|\| draftOnly\) && isUserOwnedDraftInEntry\(/);

  // Records activeChatKey even when bottom bubble is outgoing so subsequent incoming messages while watching are never dropped
  assert.match(directJava, /OUTGOING_BASELINE_MARKER/);

  // Tallest visible message list (including android:id/list) instead of picking first RecyclerView blindly
  assert.match(directJava, /android:id\/list/);
  assert.doesNotMatch(directJava, /findFirstByClass\(root,\s*"androidx\.recyclerview\.widget\.RecyclerView"\)/);

  // Outgoing status detection must never falsely match "Read more" or "Unread" inside incoming messages
  assert.match(directJava, /!lower\.contains\("read more"\) && !lower\.contains\("unread"\)/);

  // Turn signature allows consecutive identical-text incoming turns while looking at an open chat
  assert.match(directJava, /buildIncomingTurnSignature\(/);
  assert.match(brainJava, /!confirmedNewTurn \|\| \(now - state\.lastRepliedAt\) < 1200L/);

  // Strict Java 8 & zero AndroidX
  for (const [name, src] of [
    ['AutoReplyBrain.java', brainJava],
    ['WhatsAppDirectReplyService.java', directJava],
  ]) {
    assert.doesNotMatch(src, /^import\s+androidx\./m, `${name} must not import AndroidX`);
    assert.doesNotMatch(src, /\bvar\s+[a-zA-Z_]/, `${name} must stay Java 8`);
    assert.doesNotMatch(src, /\b(?:List|Map|Set)\.of\(/, `${name} must stay Java 8`);
    assert.doesNotMatch(src, /\.isBlank\(\)/, `${name} must stay Java 8`);
  }
});
