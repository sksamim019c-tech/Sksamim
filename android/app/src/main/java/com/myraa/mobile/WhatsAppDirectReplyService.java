package com.myraa.mobile;

import android.accessibilityservice.AccessibilityService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Safe foreground WhatsApp AccessibilityService for direct in-chat AI Max auto-reply
 * and CC Draft Mode compose-box auto-fill.
 */
public final class WhatsAppDirectReplyService extends AccessibilityService {
  private static final String WHATSAPP_PKG = "com.whatsapp";
  private static final String WHATSAPP_BIZ_PKG = "com.whatsapp.w4b";
  private static final String OUTGOING_BASELINE_MARKER = "__OUTGOING_BOTTOM__";

  private static final class PendingVideoSend {
    final String pkg;
    final String sender;
    final File videoFile;
    final String caption;
    final String incomingText;
    final String incomingId;
    final String logNote;
    final long armedAtMs;
    volatile int retries;
    PendingVideoSend(
        String pkg,
        String sender,
        File videoFile,
        String caption,
        String incomingText,
        String incomingId,
        String logNote) {
      this.pkg = pkg == null ? WHATSAPP_PKG : pkg;
      this.sender = sender == null ? "" : sender;
      this.videoFile = videoFile;
      this.caption = caption == null ? "" : caption;
      this.incomingText = incomingText == null ? "" : incomingText;
      this.incomingId = incomingId == null ? "" : incomingId;
      this.logNote = logNote == null ? "" : logNote;
      this.armedAtMs = System.currentTimeMillis();
      this.retries = 0;
    }
  }

  public static volatile boolean serviceConnected;
  private static volatile PendingVideoSend PENDING_VIDEO_SEND = null;

  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final Map<String, String> baselineByChat = new ConcurrentHashMap<>();
  private final Map<String, List<String>> seenTurnSignaturesByChat = new ConcurrentHashMap<>();
  private final Map<String, String> lastCcDraftByChat = new ConcurrentHashMap<>();
  private final Map<String, String> lastCcDraftSourceByChat = new ConcurrentHashMap<>();
  private final Map<String, String> skippedTypingByChat = new ConcurrentHashMap<>();
  private final Runnable trailingScanRunnable = this::inspectActiveWindow;
  private volatile String activeChatKey = "";
  private volatile long lastEventCheckAt = 0L;

  public static void armPendingVideoAutoSend(
      Context context,
      SharedPreferences prefs,
      String pkg,
      String sender,
      File videoFile,
      String caption,
      String incomingText,
      String incomingId,
      String logNote) {
    if (context == null || prefs == null || videoFile == null || !videoFile.exists()) return;
    if (AutoReplyBrain.isCcDraftModeEnabled(prefs) || AutoReplyBrain.isChatDraftOnly(context, prefs, sender)) {
      return;
    }
    PENDING_VIDEO_SEND = new PendingVideoSend(pkg, sender, videoFile, caption, incomingText, incomingId, logNote);
  }

  public static boolean launchWhatsAppVideoShareIntent(
      Context context,
      String pkg,
      String sender,
      File videoFile,
      String caption) {
    if (context == null || videoFile == null || !videoFile.exists()) return false;
    try {
      android.net.Uri contentUri = MediaShareProvider.buildContentUri(videoFile);
      MediaShareProvider.grantReadPermissionToWhatsApp(context, contentUri);
      String targetPkg = (pkg == null || pkg.trim().isEmpty()) ? WHATSAPP_PKG : pkg.trim();
      Intent share = new Intent(Intent.ACTION_SEND);
      share.setType("video/mp4");
      share.setPackage(targetPkg);
      share.putExtra(Intent.EXTRA_STREAM, contentUri);
      if (caption != null && !caption.trim().isEmpty()) {
        share.putExtra(Intent.EXTRA_TEXT, caption.trim());
      }
      String phoneDigits = AutoReplyBrain.resolveSenderPhoneDigits(context, sender);
      if (phoneDigits != null && phoneDigits.length() >= 10) {
        share.putExtra("jid", phoneDigits + "@s.whatsapp.net");
      }
      share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
      context.startActivity(share);
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  private final BroadcastReceiver ccDraftReadyReceiver = new BroadcastReceiver() {
    @Override
    public void onReceive(Context context, Intent intent) {
      if (intent != null && AutoReplyBrain.ACTION_CC_DRAFT_READY.equals(intent.getAction())) {
        mainHandler.post(trailingScanRunnable);
      }
    }
  };

  public static boolean isAccessibilityEnabled(Context context) {
    if (context == null) return false;
    try {
      int enabled = Settings.Secure.getInt(context.getContentResolver(), Settings.Secure.ACCESSIBILITY_ENABLED, 0);
      if (enabled != 1) return false;
      String flat = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
      if (flat == null || flat.isEmpty()) return false;
      ComponentName cn = new ComponentName(context, WhatsAppDirectReplyService.class);
      return flat.contains(cn.flattenToString())
        || flat.contains(cn.flattenToShortString())
        || flat.contains(context.getPackageName() + "/" + WhatsAppDirectReplyService.class.getName());
    } catch (Exception ignored) {
      return false;
    }
  }

  @Override
  protected void onServiceConnected() {
    super.onServiceConnected();
    serviceConnected = true;
    try {
      IntentFilter filter = new IntentFilter(AutoReplyBrain.ACTION_CC_DRAFT_READY);
      if (Build.VERSION.SDK_INT >= 33) {
        registerReceiver(ccDraftReadyReceiver, filter, RECEIVER_NOT_EXPORTED);
      } else {
        registerReceiver(ccDraftReadyReceiver, filter);
      }
    } catch (Exception ignored) {}
    notifyStateChanged();
  }

  @Override
  public boolean onUnbind(Intent intent) {
    serviceConnected = false;
    notifyStateChanged();
    return super.onUnbind(intent);
  }

  private void notifyStateChanged() {
    try {
      sendBroadcast(new Intent(AutoReplyForegroundService.ACTION_STATE_CHANGED).setPackage(getPackageName()));
    } catch (Exception ignored) {}
  }

  @Override
  public void onAccessibilityEvent(AccessibilityEvent event) {
    if (event == null) return;
    CharSequence pkgCs = event.getPackageName();
    String pkg = pkgCs == null ? "" : pkgCs.toString();
    if (!WHATSAPP_PKG.equals(pkg) && !WHATSAPP_BIZ_PKG.equals(pkg)) {
      activeChatKey = "";
      return;
    }

    long now = System.currentTimeMillis();
    if ((now - lastEventCheckAt) < 35L && event.getEventType() == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
      mainHandler.removeCallbacks(trailingScanRunnable);
      mainHandler.postDelayed(trailingScanRunnable, 40L);
      return;
    }
    mainHandler.removeCallbacks(trailingScanRunnable);
    lastEventCheckAt = now;
    inspectActiveWindow();
  }

  private void inspectActiveWindow() {
    final SharedPreferences prefs = getSharedPreferences(AutoReplyBrain.PREFS_NAME, MODE_PRIVATE);

    AccessibilityNodeInfo root = getRootInActiveWindow();
    if (root == null) return;

    CharSequence rootPkgCs = root.getPackageName();
    String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
    if (!WHATSAPP_PKG.equals(rootPkg) && !WHATSAPP_BIZ_PKG.equals(rootPkg)) {
      activeChatKey = "";
      return;
    }

    final boolean ccMode = AutoReplyBrain.isCcDraftModeEnabled(prefs);
    final boolean aiMaxDirectActive = !ccMode
        && prefs.getBoolean("whatsappAutoReplyEnabled", true)
        && AutoReplyBrain.isAiMaxEnabled(prefs)
        && prefs.getBoolean("whatsappDirectReplyEnabled", true)
        && AutoReplyBrain.isAutoDetectEnabled(prefs)
        && !AutoReplyBrain.isAutoReplyPaused(prefs);
    if (!ccMode && !aiMaxDirectActive) {
      return;
    }

    PendingVideoSend pendingVid = PENDING_VIDEO_SEND;
    if (pendingVid != null) {
      if (ccMode || (System.currentTimeMillis() - pendingVid.armedAtMs) > 22000L) {
        scheduleTempVideoDelete(pendingVid.videoFile, 500L);
        PENDING_VIDEO_SEND = null;
      } else if (handlePendingVideoPreviewSend(prefs, root, rootPkg, pendingVid)) {
        return;
      }
    }

    AccessibilityNodeInfo entryNode = findEntryField(root, rootPkg);
    if (entryNode == null || !entryNode.isVisibleToUser()) {
      activeChatKey = "";
      return;
    }

    String chatTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(root, rootPkg));
    if (chatTitle.isEmpty()) return;

    boolean isGroup = detectGroupConversation(root, rootPkg);
    if (isGroup && !prefs.getBoolean("whatsappAutoReplyGroups", false)) return;

    final String chatKey = rootPkg + "|" + chatTitle.toLowerCase(Locale.ROOT);
    Rect entryBounds = new Rect();
    entryNode.getBoundsInScreen(entryBounds);
    Rect rootBounds = new Rect();
    root.getBoundsInScreen(rootBounds);
    int screenWidth = Math.max(rootBounds.width(), getResources().getDisplayMetrics().widthPixels);
    AccessibilityNodeInfo listNode = findMessageList(root, rootPkg, entryBounds.top);

    // When CC is ON and a draft was prepared while the chat was closed, fill it into the compose box immediately on open.
    if (ccMode) {
      AutoReplyBrain.PendingCcDraft pendingDraft = AutoReplyBrain.getPendingCcDraft(prefs, chatKey, chatTitle);
      if (pendingDraft != null && pendingDraft.replyText != null && !pendingDraft.replyText.isEmpty()) {
        if (isUserOwnedDraftInEntry(entryNode, chatKey)) {
          String pendingNorm = AutoReplyBrain.normalizeForDedup(pendingDraft.incomingText);
          if (!pendingNorm.equals(skippedTypingByChat.get(chatKey))) {
            skippedTypingByChat.put(chatKey, pendingNorm);
            String skipNote = "Skipped CC auto-fill — you already started typing in the compose box.";
            AutoReplyBrain.recordSkipEvent(this, prefs, chatTitle, pendingDraft.incomingText, skipNote);
            AutoReplyBrain.updateIncomingTextResult(this, prefs, pendingDraft.incomingId, "skipped", null, skipNote);
          }
          AutoReplyBrain.clearPendingCcDraft(prefs, chatKey, chatTitle);
          return;
        }
        if (setEntryTextWithRetry(rootPkg, entryNode, pendingDraft.replyText)) {
          String pendingNormIn = AutoReplyBrain.normalizeForDedup(pendingDraft.incomingText);
          baselineByChat.put(chatKey, pendingNormIn);
          lastCcDraftSourceByChat.put(chatKey, pendingNormIn);
          lastCcDraftByChat.put(chatKey, AutoReplyBrain.normalizeForDedup(pendingDraft.replyText));
          if (listNode != null && listNode.getChildCount() > 0) {
            activeChatKey = chatKey;
            int idx = findBottomIncomingMessageIndex(listNode, rootPkg, entryBounds.top, screenWidth);
            if (idx >= 0) {
              AccessibilityNodeInfo row = listNode.getChild(idx);
              String rowTxt = row == null ? "" : extractRowMessageText(row, rootPkg);
              if (!rowTxt.isEmpty()) {
                String sig = buildIncomingTurnSignature(listNode, rootPkg, idx, AutoReplyBrain.normalizeForDedup(rowTxt), row);
                markTurnSignatureSeen(chatKey, sig);
              }
            }
          }
          AutoReplyBrain.clearPendingCcDraft(prefs, chatKey, chatTitle);
          String note = "CC Draft typed into WhatsApp compose box — review & tap Send.";
          AutoReplyBrain.recordEvent(this, prefs, chatTitle, pendingDraft.incomingText, pendingDraft.replyText, "prepared", note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, pendingDraft.incomingId, "prepared", pendingDraft.replyText, note);
          return;
        }
      }
    }

    if (listNode == null || listNode.getChildCount() == 0) return;

    int bottomIncomingIdx = findBottomIncomingMessageIndex(listNode, rootPkg, entryBounds.top, screenWidth);
    if (bottomIncomingIdx < 0) {
      // Important: record activeChatKey even when bottom-most message is outgoing so the very next incoming message while watching is never misclassified as historical chat open.
      activeChatKey = chatKey;
      baselineByChat.put(chatKey, OUTGOING_BASELINE_MARKER);
      return;
    }
    AccessibilityNodeInfo bottomRow = listNode.getChild(bottomIncomingIdx);
    String incomingText = bottomRow == null ? "" : extractRowMessageText(bottomRow, rootPkg);
    if (incomingText == null || incomingText.isEmpty()) return;
    if (AutoReplyBrain.isDeletedMessagePlaceholder(incomingText)) {
      String normDel = AutoReplyBrain.normalizeForDedup(incomingText);
      String delSig = buildIncomingTurnSignature(listNode, rootPkg, bottomIncomingIdx, normDel, bottomRow);
      if (!hasSeenTurnSignature(chatKey, delSig)) {
        markTurnSignatureSeen(chatKey, delSig);
        baselineByChat.put(chatKey, normDel);
        AutoReplyBrain.recordSkipEvent(this, prefs, chatTitle, incomingText, "message deleted");
      }
      return;
    }
    if (AutoReplyBrain.isSystemStatusMessage(chatTitle, incomingText)) return;

    String normIncoming = AutoReplyBrain.normalizeForDedup(incomingText);
    if (normIncoming.isEmpty()) return;
    final String turnSignature = buildIncomingTurnSignature(listNode, rootPkg, bottomIncomingIdx, normIncoming, bottomRow);

    // CC-ONLY guard: Never overwrite or interfere if the user already started typing manually in the compose box.
    // Note: when CC is OFF, open-chat AI Max auto-reply is never blocked by draft text checks.
    if (ccMode && isUserOwnedDraftInEntry(entryNode, chatKey)) {
      if (!normIncoming.equals(skippedTypingByChat.get(chatKey))) {
        skippedTypingByChat.put(chatKey, normIncoming);
        baselineByChat.put(chatKey, normIncoming);
        markTurnSignatureSeen(chatKey, turnSignature);
        lastCcDraftSourceByChat.put(chatKey, normIncoming);
        String skipNote = "Skipped CC auto-fill — you already started typing in the compose box.";
        AutoReplyBrain.recordSkipEvent(this, prefs, chatTitle, incomingText, skipNote);
        AutoReplyBrain.upsertIncomingMessage(this, prefs, null, rootPkg, chatTitle, isGroup, incomingText, false, "skipped", null, skipNote);
      }
      return;
    }

    // If our own reply just landed as a bubble, skip immediately.
    if (AutoReplyBrain.hasRecentSentEcho(prefs, chatKey, incomingText)) {
      baselineByChat.put(chatKey, normIncoming);
      markTurnSignatureSeen(chatKey, turnSignature);
      return;
    }

    // Establish baseline when switching to or first opening a chat unless catch-up detects an unread/missed incoming message.
    boolean catchingUpOnOpen = false;
    if (!chatKey.equals(activeChatKey)) {
      activeChatKey = chatKey;
      boolean hasUnreadDivider = hasUnreadDividerAbove(listNode, rootPkg, bottomIncomingIdx);
      boolean catchUpNeeded = AutoReplyBrain.shouldCatchUpOpenChat(prefs, chatKey, chatTitle, incomingText, hasUnreadDivider);
      baselineByChat.put(chatKey, normIncoming);
      if (baselineByChat.size() > 80) baselineByChat.clear();
      if (!catchUpNeeded) {
        markTurnSignatureSeen(chatKey, turnSignature);
        return;
      }
      catchingUpOnOpen = true;
    }

    boolean seenTurn = hasSeenTurnSignature(chatKey, turnSignature);
    String previousBaseline = baselineByChat.get(chatKey);
    if (!catchingUpOnOpen && seenTurn) {
      return;
    }
    if (ccMode && seenTurn && normIncoming.equals(lastCcDraftSourceByChat.get(chatKey))) {
      return;
    }
    baselineByChat.put(chatKey, normIncoming);
    markTurnSignatureSeen(chatKey, turnSignature);

    String skipReason = "";
    if (AutoReplyBrain.isChatManuallyPaused(this, prefs, chatTitle)) {
      skipReason = (ccMode ? "CC Draft Mode" : "AI Max") + " manually paused for " + chatTitle + ".";
    } else if (!AutoReplyBrain.isConversationAllowed(this, prefs, chatTitle, "")) {
      skipReason = "Skipped by conversation filter rules.";
    } else if (!ccMode && AutoReplyBrain.isUnknownContactBlocked(this, prefs, chatTitle)) {
      skipReason = "Skipped unknown number by contact rule.";
    } else if (!ccMode && AutoReplyBrain.isOtpOrBankMessage(incomingText)) {
      skipReason = "Skipped OTP / bank transaction alert.";
    } else if (!ccMode) {
      String scheduleSkip = AutoReplyBrain.getActiveScheduleSkipReason(prefs);
      if (!scheduleSkip.isEmpty()) {
        skipReason = scheduleSkip;
      } else if (AutoReplyBrain.isUnknownSpamFlood(this, prefs, chatTitle, incomingText)) {
        skipReason = "Unknown-number repeated spam flood throttled.";
      }
    }
    if (!skipReason.isEmpty()) {
      AutoReplyBrain.recordSkipEvent(this, prefs, chatTitle, incomingText, skipReason);
      AutoReplyBrain.upsertIncomingMessage(this, prefs, null, rootPkg, chatTitle, isGroup, incomingText, false, "skipped", null, skipReason);
      return;
    }

    final List<String> contextRoles = new ArrayList<>();
    final List<String> contextTexts = new ArrayList<>();
    collectRecentContextTurns(listNode, rootPkg, entryBounds.top, screenWidth, chatTitle, bottomIncomingIdx, contextRoles, contextTexts);

    final boolean confirmedNewTurn = previousBaseline != null || catchingUpOnOpen;
    final String finalPkg = rootPkg;
    final String finalChatKey = chatKey;
    final String finalSender = chatTitle;
    final String finalIncoming = incomingText;
    final boolean finalGroup = isGroup;
    final boolean draftOnly = ccMode || AutoReplyBrain.isChatDraftOnly(this, prefs, chatTitle);
    final boolean autoSend = !ccMode && prefs.getBoolean("whatsappAutoSend", true) && !draftOnly;
    final String finalIncomingId = AutoReplyBrain.upsertIncomingMessage(
      this, prefs, null, rootPkg, chatTitle, isGroup, incomingText, false, "pending", null, null);

    AutoReplyBrain.submitChatTask(finalChatKey, () -> {
      final AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(prefs, finalChatKey, finalChatKey, finalIncoming, 0L, confirmedNewTurn, "");
      if (state == null) return;
      boolean completed = false;
      final boolean[] holdSent = new boolean[] { false };
      try {
        boolean stillCc = AutoReplyBrain.isCcDraftModeEnabled(prefs);
        boolean stillAiMax = !stillCc
            && prefs.getBoolean("whatsappAutoReplyEnabled", true)
            && AutoReplyBrain.isAiMaxEnabled(prefs)
            && prefs.getBoolean("whatsappDirectReplyEnabled", true)
            && !AutoReplyBrain.isAutoReplyPaused(prefs);
        if (!stillCc && !stillAiMax) {
          unmarkTurnSignatureSeen(finalChatKey, turnSignature);
          return;
        }
        if (!contextRoles.isEmpty()) {
          AutoReplyBrain.syncExternalContextTurns(prefs, finalSender, finalGroup, contextRoles, contextTexts);
        }
        AutoReplyBrain.HoldReplyCallback holdCallback = (autoSend && !draftOnly && !stillCc)
          ? new AutoReplyBrain.HoldReplyCallback() {
              @Override
              public void onHold(String holdText) {
                if (!holdSent[0] && holdText != null && !holdText.trim().isEmpty()) {
                  holdSent[0] = true;
                  mainHandler.post(() -> dispatchDirectReply(prefs, "", finalPkg, finalChatKey, finalSender, finalIncoming, holdText.trim(), true, false, false, true));
                }
              }
            }
          : null;
        final String reply = AutoReplyBrain.generateSmartReply(
          this, prefs, state, finalSender, finalIncoming, finalGroup, null, null, null, holdCallback);
        final String extraStateNote = AutoReplyBrain.appendStateLogNotes("", state);
        AutoReplyBrain.removeFromRetryQueue(prefs, finalSender, finalIncoming);
        final File videoFile = state.lastVideoFile;
        if (videoFile != null && videoFile.exists() && autoSend && !draftOnly && !stillCc) {
          armPendingVideoAutoSend(
            this, prefs, finalPkg, finalSender, videoFile, reply, finalIncoming, finalIncomingId, extraStateNote);
          if (launchWhatsAppVideoShareIntent(this, finalPkg, finalSender, videoFile, reply)) {
            mainHandler.postDelayed(trailingScanRunnable, 450L);
            completed = true;
            return;
          }
          PENDING_VIDEO_SEND = null;
          scheduleTempVideoDelete(videoFile, 300L);
        } else if (videoFile != null && videoFile.exists()) {
          scheduleTempVideoDelete(videoFile, 300L);
        }
        String finalTextOut = reply;
        if (state.lastVideoFallbackUrl != null && !state.lastVideoFallbackUrl.isEmpty()
            && !finalTextOut.contains("http")) {
          finalTextOut = finalTextOut + " " + state.lastVideoFallbackUrl;
        }
        final String dispatchReplyText = finalTextOut;
        if (autoSend && !draftOnly && !stillCc && !holdSent[0]) {
          long typingDelay = AutoReplyBrain.computeTypingDelayMs(dispatchReplyText);
          try { Thread.sleep(typingDelay); } catch (InterruptedException ignored) {}
        }
        mainHandler.post(() -> dispatchDirectReply(prefs, finalIncomingId, finalPkg, finalChatKey, finalSender, finalIncoming, dispatchReplyText, autoSend, draftOnly, stillCc, false, extraStateNote));
        completed = true;
      } catch (Exception error) {
        unmarkTurnSignatureSeen(finalChatKey, turnSignature);
        String msg = formatDirectFailureReason(error);
        if (!ccMode) {
          AutoReplyBrain.enqueueRetryItem(prefs, finalPkg, "", finalSender, finalIncoming, 0L, finalGroup, finalIncomingId, msg);
        }
        AutoReplyBrain.recordEvent(this, prefs, finalSender, finalIncoming, "", "failed", ccMode ? ("CC mode draft failed: " + msg) : (msg + " (queued for automatic retry)"));
        AutoReplyBrain.updateIncomingTextResult(this, prefs, finalIncomingId, "failed", "", msg);
      } finally {
        if (completed) {
          AutoReplyBrain.releaseInFlight(state);
        } else {
          AutoReplyBrain.rollbackAndReleaseInFlight(state);
        }
      }
    });
  }

  private static String formatDirectFailureReason(Exception err) {
    if (err instanceof GeminiAccess.Failure) {
      GeminiAccess.Failure f = (GeminiAccess.Failure) err;
      String raw = f.getMessage() == null ? "" : f.getMessage();
      if ("TRANSCRIPTION_FAILED".equals(f.code)) return "transcription failed" + (raw.isEmpty() ? "" : ": " + raw);
      if ("TIMEOUT".equals(f.code) || f.code.contains("TIMEOUT")) return "timeout" + (raw.isEmpty() ? "" : ": " + raw);
      if ("KEY_MISSING".equals(f.code)) return raw.toLowerCase(Locale.ROOT).contains("key missing") ? raw : "key missing: gemini";
      return raw.isEmpty() ? f.code : raw;
    }
    String raw = err == null || err.getMessage() == null ? "Could not generate direct WhatsApp reply." : err.getMessage();
    String lower = raw.toLowerCase(Locale.ROOT);
    if (lower.contains("timed out") || lower.contains("timeout")) return "timeout: " + raw;
    return raw;
  }

  private void dispatchDirectReply(
      SharedPreferences prefs,
      String incomingId,
      String expectedPkg,
      String expectedChatKey,
      String sender,
      String incomingText,
      String reply,
      boolean autoSend,
      boolean draftOnly,
      boolean ccMode,
      boolean isHoldLine) {
    dispatchDirectReply(prefs, incomingId, expectedPkg, expectedChatKey, sender, incomingText, reply, autoSend, draftOnly, ccMode, isHoldLine, "");
  }

  private void dispatchDirectReply(
      SharedPreferences prefs,
      String incomingId,
      String expectedPkg,
      String expectedChatKey,
      String sender,
      String incomingText,
      String reply,
      boolean autoSend,
      boolean draftOnly,
      boolean ccMode,
      boolean isHoldLine,
      String extraStateNote) {
    try {
      boolean liveCc = ccMode || AutoReplyBrain.isCcDraftModeEnabled(prefs);
      boolean effectivelyAutoSend = autoSend && !draftOnly && !liveCc;
      AccessibilityNodeInfo root = getRootInActiveWindow();
      if (root == null) {
        if (isHoldLine) return;
        if (liveCc) {
          AutoReplyBrain.savePendingCcDraft(this, prefs, expectedChatKey, sender, incomingText, reply, incomingId);
        }
        String note = liveCc
          ? "CC mode: Left WhatsApp chat — draft saved for when you reopen it."
          : "Left WhatsApp chat before reply could be typed.";
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
        return;
      }
      CharSequence rootPkgCs = root.getPackageName();
      String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
      if (!expectedPkg.equals(rootPkg)) {
        if (isHoldLine) return;
        if (liveCc) {
          AutoReplyBrain.savePendingCcDraft(this, prefs, expectedChatKey, sender, incomingText, reply, incomingId);
        }
        String note = liveCc
          ? "CC mode: WhatsApp left foreground — draft saved for when you reopen this chat."
          : "WhatsApp is no longer in foreground; reply prepared.";
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
        return;
      }
      String currentTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(root, rootPkg));
      String currentKey = rootPkg + "|" + currentTitle.toLowerCase(Locale.ROOT);
      if (!expectedChatKey.equals(currentKey)) {
        if (isHoldLine) return;
        if (liveCc) {
          AutoReplyBrain.savePendingCcDraft(this, prefs, expectedChatKey, sender, incomingText, reply, incomingId);
        }
        String note = liveCc
          ? "CC mode: Switched chat — draft saved for when you open " + sender + "."
          : "Active WhatsApp chat changed before sending; reply prepared.";
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
        return;
      }

      AccessibilityNodeInfo entry = findEntryField(root, rootPkg);
      if (!isHoldLine) {
        Rect entryBoundsCheck = new Rect();
        if (entry != null) entry.getBoundsInScreen(entryBoundsCheck);
        Rect rootBoundsCheck = new Rect();
        root.getBoundsInScreen(rootBoundsCheck);
        int swCheck = Math.max(rootBoundsCheck.width(), getResources().getDisplayMetrics().widthPixels);
        AccessibilityNodeInfo listCheck = findMessageList(root, rootPkg, entryBoundsCheck.top);
        if (listCheck != null && listCheck.getChildCount() > 0) {
          int bi = findBottomIncomingMessageIndex(listCheck, rootPkg, entryBoundsCheck.top, swCheck);
          if (bi >= 0) {
            AccessibilityNodeInfo bRow = listCheck.getChild(bi);
            String latestTxt = bRow == null ? "" : extractRowMessageText(bRow, rootPkg);
            if (AutoReplyBrain.isDeletedMessagePlaceholder(latestTxt)) {
              AutoReplyBrain.recordSkipEvent(this, prefs, sender, incomingText, "message deleted");
              AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "skipped", "", "message deleted");
              return;
            }
          }
        }
      }

      boolean blockedByUserDraft = (liveCc || draftOnly) && isUserOwnedDraftInEntry(entry, expectedChatKey);
      if (entry == null || !entry.isVisibleToUser() || blockedByUserDraft) {
        if (isHoldLine) return;
        String note = liveCc
          ? "CC mode: Skipped CC auto-fill — compose box already contains your typed text."
          : "Message input unavailable; reply prepared.";
        if (liveCc && blockedByUserDraft) {
          AutoReplyBrain.recordSkipEvent(this, prefs, sender, incomingText, note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "skipped", reply, note);
        } else {
          if (liveCc) {
            AutoReplyBrain.savePendingCcDraft(this, prefs, expectedChatKey, sender, incomingText, reply, incomingId);
          }
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
        }
        return;
      }

      String normIncoming = AutoReplyBrain.normalizeForDedup(incomingText);
      if (effectivelyAutoSend) {
        if (!isHoldLine) {
          baselineByChat.put(expectedChatKey, AutoReplyBrain.normalizeForDedup(reply));
        }
      } else {
        baselineByChat.put(expectedChatKey, normIncoming);
        lastCcDraftSourceByChat.put(expectedChatKey, normIncoming);
        lastCcDraftByChat.put(expectedChatKey, AutoReplyBrain.normalizeForDedup(reply));
        AutoReplyBrain.clearPendingCcDraft(prefs, expectedChatKey, sender);
      }
      boolean setOk = setEntryTextWithRetry(rootPkg, entry, reply);
      if (!setOk) {
        if (isHoldLine) return;
        if (liveCc) {
          AutoReplyBrain.savePendingCcDraft(this, prefs, expectedChatKey, sender, incomingText, reply, incomingId);
        }
        String note = "Could not fill WhatsApp message box.";
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "failed", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", reply, note);
        return;
      }

      if (!effectivelyAutoSend) {
        String note = liveCc
          ? "CC mode draft typed into WhatsApp compose box — review & tap Send."
          : (draftOnly
            ? "Draft Mode active for this contact — reply typed into WhatsApp box for review."
            : "Auto-send is off; typed direct reply into open WhatsApp chat.");
        if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
        return;
      }

      attemptClickSendWithRetry(prefs, incomingId, expectedPkg, expectedChatKey, sender, incomingText, reply, 0, isHoldLine, extraStateNote);
    } catch (Exception e) {
      if (isHoldLine) return;
      String note = "Direct chat send error.";
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "failed", note);
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", reply, note);
    }
  }

  private void attemptClickSendWithRetry(
      SharedPreferences prefs,
      String incomingId,
      String expectedPkg,
      String expectedChatKey,
      String sender,
      String incomingText,
      String reply,
      int attempt,
      boolean isHoldLine,
      String extraStateNote) {
    final long[] delaysMs = new long[] { 25L, 70L, 140L, 240L, 400L };
    if (attempt >= delaysMs.length) {
      if (isHoldLine) return;
      String note = "Typed into WhatsApp chat; Send button unavailable.";
      if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
      return;
    }
    mainHandler.postDelayed(() -> {
      try {
        AccessibilityNodeInfo postRoot = getRootInActiveWindow();
        if (postRoot == null) {
          if (isHoldLine) return;
          String note = "Typed into WhatsApp chat; tap Send manually.";
          if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
          return;
        }
        CharSequence rootPkgCs = postRoot.getPackageName();
        String rootPkg = rootPkgCs == null ? "" : rootPkgCs.toString();
        if (!expectedPkg.equals(rootPkg)) {
          if (isHoldLine) return;
          String note = "Left WhatsApp chat before Send completed.";
          if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
          return;
        }
        String currentTitle = WhatsAppAutoReplyService.canonicalSenderName(extractChatTitle(postRoot, rootPkg));
        if (!expectedChatKey.equals(rootPkg + "|" + currentTitle.toLowerCase(Locale.ROOT))) {
          if (isHoldLine) return;
          String note = "Switched WhatsApp chat before Send completed.";
          if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
          return;
        }
        AccessibilityNodeInfo sendBtn = findSendButton(postRoot, expectedPkg);
        AccessibilityNodeInfo target = findClickableSelfOrParent(sendBtn);
        if (target != null && target.isEnabled()) {
          boolean clicked = target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
          if (clicked) {
            if (!isHoldLine) {
              String note = "Auto-sent directly inside open WhatsApp chat.";
              if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
              AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "sent", note);
              AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "sent", reply, note);
            }
            return;
          }
        }
        attemptClickSendWithRetry(prefs, incomingId, expectedPkg, expectedChatKey, sender, incomingText, reply, attempt + 1, isHoldLine, extraStateNote);
      } catch (Exception ignored) {
        if (isHoldLine) return;
        String note = "Typed into WhatsApp chat; tap Send manually.";
        if (extraStateNote != null && !extraStateNote.isEmpty()) note = note + " · " + extraStateNote;
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, reply, "prepared", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", reply, note);
      }
    }, delaysMs[attempt]);
  }

  private static AccessibilityNodeInfo findClickableSelfOrParent(AccessibilityNodeInfo node) {
    AccessibilityNodeInfo cur = node;
    for (int depth = 0; depth < 3 && cur != null; depth++) {
      if (cur.isClickable() && cur.isVisibleToUser() && cur.isEnabled()) return cur;
      cur = cur.getParent();
    }
    return null;
  }

  private static AccessibilityNodeInfo findFirstByIds(AccessibilityNodeInfo root, String pkg, String idName) {
    AccessibilityNodeInfo primary = findFirstById(root, pkg + ":id/" + idName);
    if (primary != null) return primary;
    if (!WHATSAPP_PKG.equals(pkg)) {
      return findFirstById(root, WHATSAPP_PKG + ":id/" + idName);
    }
    return null;
  }

  private static List<AccessibilityNodeInfo> findNodesByIds(AccessibilityNodeInfo root, String pkg, String idName) {
    if (root == null) return null;
    try {
      List<AccessibilityNodeInfo> primary = root.findAccessibilityNodeInfosByViewId(pkg + ":id/" + idName);
      if (primary != null && !primary.isEmpty()) return primary;
      if (!WHATSAPP_PKG.equals(pkg)) {
        List<AccessibilityNodeInfo> fallback = root.findAccessibilityNodeInfosByViewId(WHATSAPP_PKG + ":id/" + idName);
        if (fallback != null && !fallback.isEmpty()) return fallback;
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static AccessibilityNodeInfo findFirstById(AccessibilityNodeInfo root, String viewId) {
    if (root == null || viewId == null) return null;
    try {
      List<AccessibilityNodeInfo> list = root.findAccessibilityNodeInfosByViewId(viewId);
      if (list != null) {
        for (int i = 0; i < list.size(); i++) {
          AccessibilityNodeInfo node = list.get(i);
          if (node != null && node.isVisibleToUser()) return node;
        }
      }
    } catch (Exception ignored) {}
    return null;
  }

  private boolean setEntryTextWithRetry(String rootPkg, AccessibilityNodeInfo entry, String text) {
    if (entry == null || text == null) return false;
    Bundle args = new Bundle();
    args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
    entry.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
    if (entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
      return true;
    }
    entry.performAction(AccessibilityNodeInfo.ACTION_CLICK);
    entry.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
    if (entry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
      return true;
    }
    AccessibilityNodeInfo freshRoot = getRootInActiveWindow();
    AccessibilityNodeInfo freshEntry = freshRoot == null ? null : findEntryField(freshRoot, rootPkg);
    if (freshEntry != null && freshEntry.isVisibleToUser()) {
      freshEntry.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
      return freshEntry.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
    }
    return false;
  }

  private AccessibilityNodeInfo findEntryField(AccessibilityNodeInfo root, String pkg) {
    String[] candidateIds = new String[] { "entry", "input_box", "entry_box" };
    for (int i = 0; i < candidateIds.length; i++) {
      AccessibilityNodeInfo byId = findFirstByIds(root, pkg, candidateIds[i]);
      if (byId != null) {
        if (byId.isEditable()) return byId;
        AccessibilityNodeInfo editableChild = findFirstEditableChild(byId);
        if (editableChild != null) return editableChild;
      }
    }
    List<AccessibilityNodeInfo> edits = new ArrayList<>();
    collectNodesByClass(root, "android.widget.EditText", edits);
    int screenHeight = getResources().getDisplayMetrics().heightPixels;
    AccessibilityNodeInfo best = null;
    int bestBottom = -1;
    for (int i = 0; i < edits.size(); i++) {
      AccessibilityNodeInfo ed = edits.get(i);
      if (!ed.isVisibleToUser() || !ed.isEditable()) continue;
      Rect r = new Rect();
      ed.getBoundsInScreen(r);
      if (r.top > screenHeight * 0.40f && r.bottom > bestBottom) {
        best = ed;
        bestBottom = r.bottom;
      }
    }
    return best;
  }

  private static AccessibilityNodeInfo findFirstEditableChild(AccessibilityNodeInfo parent) {
    if (parent == null) return null;
    if (parent.isEditable() && parent.isVisibleToUser()) return parent;
    for (int i = 0; i < parent.getChildCount(); i++) {
      AccessibilityNodeInfo found = findFirstEditableChild(parent.getChild(i));
      if (found != null) return found;
    }
    return null;
  }

  private boolean isUserOwnedDraftInEntry(AccessibilityNodeInfo entry, String chatKey) {
    if (!hasUserTypedText(entry)) return false;
    CharSequence raw = entry.getText();
    if (raw == null) return false;
    String entryNorm = AutoReplyBrain.normalizeForDedup(stripZeroWidthChars(raw.toString()));
    if (entryNorm.isEmpty()) return false;
    String ccOwnDraft = lastCcDraftByChat.get(chatKey);
    return ccOwnDraft == null || !entryNorm.equals(ccOwnDraft);
  }

  private static String stripZeroWidthChars(String s) {
    return s == null ? "" : s.replaceAll("[\\u200B-\\u200D\\uFEFF]+", "").trim();
  }

  private static boolean hasUserTypedText(AccessibilityNodeInfo entry) {
    if (entry == null) return false;
    if (Build.VERSION.SDK_INT >= 26 && entry.isShowingHintText()) return false;
    CharSequence text = entry.getText();
    if (text == null) return false;
    String s = stripZeroWidthChars(text.toString());
    if (s.isEmpty()) return false;
    if (Build.VERSION.SDK_INT >= 26 && entry.getHintText() != null) {
      String hint = stripZeroWidthChars(entry.getHintText().toString());
      if (!hint.isEmpty() && s.equalsIgnoreCase(hint)) return false;
    }
    String lower = s.toLowerCase(Locale.ROOT);
    return !lower.equals("message")
      && !lower.equals("type a message")
      && !lower.equals("संदेश")
      && !lower.equals("मैसेज लिखें")
      && !lower.equals("মেসেজ")
      && !lower.equals("মেসেজ লিখুন")
      && !lower.equals("اكتب رسالة")
      && !lower.equals("رسالة");
  }

  private String extractChatTitle(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo titleNode = findFirstByIds(root, pkg, "conversation_contact_name");
    if (titleNode != null && titleNode.getText() != null) {
      String direct = titleNode.getText().toString().trim();
      if (!direct.isEmpty()) return direct;
    }
    List<AccessibilityNodeInfo> texts = new ArrayList<>();
    collectNodesByClass(root, "android.widget.TextView", texts);
    int maxHeaderY = Math.round(getResources().getDisplayMetrics().heightPixels * 0.14f);
    for (int i = 0; i < texts.size(); i++) {
      AccessibilityNodeInfo tv = texts.get(i);
      if (!tv.isVisibleToUser() || tv.getText() == null) continue;
      Rect r = new Rect();
      tv.getBoundsInScreen(r);
      if (r.top >= 0 && r.bottom <= maxHeaderY) {
        String candidate = tv.getText().toString().trim();
        if (!candidate.isEmpty() && !candidate.matches("^\\d+$") && !looksLikeTimeOrStatus(candidate)) {
          return candidate;
        }
      }
    }
    return "";
  }

  private static boolean detectGroupConversation(AccessibilityNodeInfo root, String pkg) {
    AccessibilityNodeInfo statusNode = findFirstByIds(root, pkg, "conversation_contact_status");
    if (statusNode != null && statusNode.getText() != null) {
      String lower = statusNode.getText().toString().trim().toLowerCase(Locale.ROOT);
      if (lower.contains("group info") || lower.contains("participants") || lower.contains(",")) {
        return true;
      }
    }
    List<AccessibilityNodeInfo> groupNames = findNodesByIds(root, pkg, "name_in_group_tv");
    return groupNames != null && !groupNames.isEmpty();
  }

  private static AccessibilityNodeInfo findMessageList(AccessibilityNodeInfo root, String pkg, int entryTop) {
    AccessibilityNodeInfo list = findFirstByIds(root, pkg, "list");
    if (list != null && list.isVisibleToUser() && list.getChildCount() > 0) return list;
    AccessibilityNodeInfo androidList = findFirstById(root, "android:id/list");
    if (androidList != null && androidList.isVisibleToUser() && androidList.getChildCount() > 0) return androidList;

    List<AccessibilityNodeInfo> candidates = new ArrayList<>();
    collectNodesByClass(root, "androidx.recyclerview.widget.RecyclerView", candidates);
    collectNodesByClass(root, "android.widget.ListView", candidates);

    AccessibilityNodeInfo best = null;
    int bestHeight = -1;
    for (int i = 0; i < candidates.size(); i++) {
      AccessibilityNodeInfo node = candidates.get(i);
      if (node == null || !node.isVisibleToUser()) continue;
      Rect r = new Rect();
      node.getBoundsInScreen(r);
      int h = r.height();
      if (r.top >= entryTop || h < 120) continue;
      int score = h + (node.getChildCount() > 0 ? 5000 : 0);
      if (score > bestHeight) {
        best = node;
        bestHeight = score;
      }
    }
    if (best != null) return best;
    return list != null ? list : androidList;
  }

  private static AccessibilityNodeInfo findSendButton(AccessibilityNodeInfo root, String pkg) {
    String[] directIds = new String[] { "send", "send_btn", "send_container" };
    for (int i = 0; i < directIds.length; i++) {
      AccessibilityNodeInfo node = findFirstByIds(root, pkg, directIds[i]);
      if (node != null) return node;
    }
    AccessibilityNodeInfo actionBtn = findFirstByIds(root, pkg, "conversation_entry_action_button");
    if (actionBtn != null && hasSendContentDescription(actionBtn)) {
      return actionBtn;
    }
    List<AccessibilityNodeInfo> candidates = new ArrayList<>();
    collectClickableNodes(root, candidates);
    for (int i = 0; i < candidates.size(); i++) {
      AccessibilityNodeInfo node = candidates.get(i);
      if (hasSendContentDescription(node)) {
        return node;
      }
    }
    return null;
  }

  private boolean handlePendingVideoPreviewSend(
      SharedPreferences prefs,
      AccessibilityNodeInfo root,
      String rootPkg,
      PendingVideoSend pending) {
    if (root == null || pending == null) return false;
    if (AutoReplyBrain.isCcDraftModeEnabled(prefs)) {
      PENDING_VIDEO_SEND = null;
      scheduleTempVideoDelete(pending.videoFile, 400L);
      return false;
    }
    // Never mistake an empty chat compose screen for the WhatsApp media preview/share screen.
    AccessibilityNodeInfo existingChatList = findFirstByIds(root, rootPkg, "list");
    AccessibilityNodeInfo captionBox = findFirstByIds(root, rootPkg, "caption");
    AccessibilityNodeInfo sendBtn = findSendButton(root, rootPkg);
    boolean looksLikeMediaPreview = captionBox != null || existingChatList == null || !existingChatList.isVisibleToUser();
    if (!looksLikeMediaPreview) {
      // Check if we are on the share picker where the recipient name appears clickable.
      if (!pending.sender.isEmpty()) {
        try {
          List<AccessibilityNodeInfo> matches = root.findAccessibilityNodeInfosByText(pending.sender);
          if (matches != null && !matches.isEmpty()) {
            AccessibilityNodeInfo rowTarget = findClickableSelfOrParent(matches.get(0));
            if (rowTarget != null && rowTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
              mainHandler.postDelayed(trailingScanRunnable, 450L);
              return true;
            }
          }
        } catch (Exception ignored) {}
      }
      if (sendBtn != null && sendBtn.isVisibleToUser()) {
        AccessibilityNodeInfo target = findClickableSelfOrParent(sendBtn);
        if (target != null && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
          mainHandler.postDelayed(trailingScanRunnable, 450L);
          return true;
        }
      }
      return false;
    }

    if (sendBtn != null) {
      AccessibilityNodeInfo target = findClickableSelfOrParent(sendBtn);
      if (target != null && target.isEnabled() && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
        PENDING_VIDEO_SEND = null;
        scheduleTempVideoDelete(pending.videoFile, 4500L);
        String note = "Auto-sent MP4 clip to WhatsApp";
        if (pending.logNote != null && !pending.logNote.isEmpty()) note = pending.logNote;
        AutoReplyBrain.recordEvent(this, prefs, pending.sender, pending.incomingText, pending.caption, "sent", note);
        AutoReplyBrain.updateIncomingTextResult(this, prefs, pending.incomingId, "sent", pending.caption, note);
        return true;
      }
    }
    if (pending.retries < 2) {
      pending.retries++;
      mainHandler.postDelayed(trailingScanRunnable, 450L);
      return true;
    }
    PENDING_VIDEO_SEND = null;
    scheduleTempVideoDelete(pending.videoFile, 1200L);
    String note = (pending.logNote == null || pending.logNote.isEmpty())
      ? "Prepared video share screen — tap Send manually."
      : (pending.logNote + " — tap Send manually.");
    AutoReplyBrain.recordEvent(this, prefs, pending.sender, pending.incomingText, pending.caption, "prepared", note);
    AutoReplyBrain.updateIncomingTextResult(this, prefs, pending.incomingId, "prepared", pending.caption, note);
    return true;
  }

  private void scheduleTempVideoDelete(final File file, long delayMs) {
    if (file == null) return;
    mainHandler.postDelayed(() -> {
      try {
        if (file.exists()) file.delete();
      } catch (Exception ignored) {}
    }, Math.max(100L, delayMs));
  }

  private static boolean hasSendContentDescription(AccessibilityNodeInfo node) {
    if (node == null) return false;
    CharSequence desc = node.getContentDescription();
    if (desc != null) {
      String lower = desc.toString().trim().toLowerCase(Locale.ROOT);
      if (lower.equals("send") || lower.equals("send message") || lower.equals("भेजें") || lower.equals("পাঠান") || lower.equals("إرسال")) {
        return true;
      }
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasSendContentDescription(node.getChild(i))) return true;
    }
    return false;
  }

  private int findBottomIncomingMessageIndex(AccessibilityNodeInfo listNode, String pkg, int entryTop, int screenWidth) {
    int count = listNode.getChildCount();
    for (int i = count - 1; i >= 0; i--) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null || !row.isVisibleToUser()) continue;
      Rect rowBounds = new Rect();
      row.getBoundsInScreen(rowBounds);
      if (rowBounds.top >= entryTop) continue;

      if (isOutgoingMessageRow(row, pkg, screenWidth)) {
        return -1;
      }

      String msgText = extractRowMessageText(row, pkg);
      if (msgText.isEmpty()) continue;
      if (looksLikeDateOrDivider(msgText)) continue;
      return i;
    }
    return -1;
  }

  private boolean hasUnreadDividerAbove(AccessibilityNodeInfo listNode, String pkg, int bottomIncomingIdx) {
    if (listNode == null || bottomIncomingIdx <= 0) return false;
    int start = Math.max(0, bottomIncomingIdx - 6);
    for (int i = bottomIncomingIdx - 1; i >= start; i--) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null) continue;
      String txt = extractRowMessageText(row, pkg);
      if (!txt.isEmpty() && looksLikeUnreadDivider(txt)) {
        return true;
      }
      List<AccessibilityNodeInfo> tvs = new ArrayList<>();
      collectNodesByClass(row, "android.widget.TextView", tvs);
      for (int k = 0; k < tvs.size(); k++) {
        CharSequence cs = tvs.get(k).getText();
        if (cs != null && looksLikeUnreadDivider(cs.toString())) {
          return true;
        }
      }
    }
    return false;
  }

  private static boolean looksLikeUnreadDivider(String raw) {
    if (raw == null) return false;
    String lower = raw.trim().toLowerCase(Locale.ROOT);
    return lower.matches("^\\d+\\s+unread\\s+messages?$")
      || lower.matches("^\\d+\\s+(?:अपठित\\s+संदेश|অপঠিত\\s+মেসেজ|رسائل\\s+غير\\s+مقروءة|رسالة\\s+غير\\s+مقروءة)$");
  }

  private String buildIncomingTurnSignature(
      AccessibilityNodeInfo listNode,
      String pkg,
      int bottomIncomingIdx,
      String normIncoming,
      AccessibilityNodeInfo bottomRow) {
    String rowTime = extractRowDateText(bottomRow, pkg);
    StringBuilder ctx = new StringBuilder();
    int added = 0;
    for (int i = bottomIncomingIdx - 1; i >= 0 && added < 2; i--) {
      AccessibilityNodeInfo prev = listNode.getChild(i);
      if (prev == null || !prev.isVisibleToUser()) continue;
      String txt = extractRowMessageText(prev, pkg);
      if (txt.isEmpty() || looksLikeDateOrDivider(txt)) continue;
      ctx.append('|').append(AutoReplyBrain.normalizeForDedup(txt));
      added++;
    }
    return normIncoming + "@" + rowTime + ctx.toString();
  }

  private boolean hasSeenTurnSignature(String chatKey, String sig) {
    if (chatKey == null || sig == null) return false;
    List<String> list = seenTurnSignaturesByChat.get(chatKey);
    if (list == null) return false;
    synchronized (list) {
      return list.contains(sig);
    }
  }

  private void markTurnSignatureSeen(String chatKey, String sig) {
    if (chatKey == null || sig == null) return;
    if (seenTurnSignaturesByChat.size() > 80) seenTurnSignaturesByChat.clear();
    List<String> list = seenTurnSignaturesByChat.get(chatKey);
    if (list == null) {
      list = new ArrayList<>();
      seenTurnSignaturesByChat.put(chatKey, list);
    }
    synchronized (list) {
      if (!list.contains(sig)) {
        list.add(sig);
        while (list.size() > 16) list.remove(0);
      }
    }
  }

  private void unmarkTurnSignatureSeen(String chatKey, String sig) {
    if (chatKey == null || sig == null) return;
    List<String> list = seenTurnSignaturesByChat.get(chatKey);
    if (list == null) return;
    synchronized (list) {
      list.remove(sig);
    }
  }

  private static String extractRowDateText(AccessibilityNodeInfo row, String pkg) {
    if (row == null) return "";
    AccessibilityNodeInfo dateNode = findFirstByIds(row, pkg, "date");
    if (dateNode != null && dateNode.getText() != null) {
      return dateNode.getText().toString().trim().toLowerCase(Locale.ROOT);
    }
    return "";
  }

  private void collectRecentContextTurns(
      AccessibilityNodeInfo listNode,
      String pkg,
      int entryTop,
      int screenWidth,
      String chatTitle,
      int beforeChildIndex,
      List<String> rolesOut,
      List<String> textsOut) {
    if (listNode == null || beforeChildIndex <= 0) return;
    int start = Math.max(0, beforeChildIndex - 8);
    for (int i = start; i < beforeChildIndex; i++) {
      AccessibilityNodeInfo row = listNode.getChild(i);
      if (row == null || !row.isVisibleToUser()) continue;
      Rect rowBounds = new Rect();
      row.getBoundsInScreen(rowBounds);
      if (rowBounds.top >= entryTop) continue;
      String msgText = extractRowMessageText(row, pkg);
      if (msgText.isEmpty() || looksLikeDateOrDivider(msgText)) continue;
      if (AutoReplyBrain.isSystemStatusMessage(chatTitle, msgText)) continue;
      boolean outgoing = isOutgoingMessageRow(row, pkg, screenWidth);
      rolesOut.add(outgoing ? "model" : "user");
      textsOut.add(msgText);
    }
  }

  private static boolean isOutgoingMessageRow(AccessibilityNodeInfo row, String pkg, int screenWidth) {
    List<AccessibilityNodeInfo> ticks = findNodesByIds(row, pkg, "status");
    if (ticks != null) {
      for (int i = 0; i < ticks.size(); i++) {
        AccessibilityNodeInfo t = ticks.get(i);
        if (t != null && t.isVisibleToUser()) return true;
      }
    }
    List<AccessibilityNodeInfo> tickAlt = findNodesByIds(row, pkg, "status_icon");
    if (tickAlt != null) {
      for (int i = 0; i < tickAlt.size(); i++) {
        AccessibilityNodeInfo t = tickAlt.get(i);
        if (t != null && t.isVisibleToUser()) return true;
      }
    }

    if (hasOutgoingContentDesc(row)) return true;

    if (screenWidth > 0) {
      Rect textRect = findMessageBubbleBounds(row, pkg);
      if (textRect != null) {
        float centerX = (textRect.left + textRect.right) * 0.5f;
        if ((textRect.right > screenWidth * 0.80f && textRect.left > screenWidth * 0.20f)
            || (centerX > screenWidth * 0.58f && textRect.left > screenWidth * 0.24f)) {
          return true;
        }
      }
    }
    return false;
  }

  private static boolean hasOutgoingContentDesc(AccessibilityNodeInfo node) {
    if (node == null) return false;
    String viewId = node.getViewIdResourceName();
    boolean isStatusView = viewId != null && (
      viewId.endsWith(":id/status")
      || viewId.endsWith(":id/status_icon")
      || viewId.endsWith(":id/date_wrapper")
    );
    String cls = node.getClassName() == null ? "" : node.getClassName().toString();
    boolean isImageStatus = "android.widget.ImageView".equals(cls);
    CharSequence desc = node.getContentDescription();
    if (desc != null && (isStatusView || isImageStatus)) {
      String lower = desc.toString().trim().toLowerCase(Locale.ROOT);
      if (!lower.contains("read more") && !lower.contains("unread")) {
        if (lower.equals("sent")
            || lower.equals("delivered")
            || lower.equals("read")
            || lower.equals("seen")
            || lower.equals("pending")
            || lower.equals("sending")
            || lower.equals("waiting")
            || lower.startsWith("message sent")
            || lower.startsWith("message delivered")
            || lower.startsWith("message read")
            || lower.startsWith("delivered to")
            || lower.startsWith("read by")) {
          return true;
        }
      }
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasOutgoingContentDesc(node.getChild(i))) return true;
    }
    return false;
  }

  private static Rect findMessageBubbleBounds(AccessibilityNodeInfo row, String pkg) {
    String[] bubbleIds = new String[] {
      "message_text", "caption", "image_holder", "sticker_holder", "sticker_view",
      "sticker", "audio_holder", "gif_holder", "media_container"
    };
    for (int i = 0; i < bubbleIds.length; i++) {
      AccessibilityNodeInfo bubbleNode = findFirstByIds(row, pkg, bubbleIds[i]);
      if (bubbleNode != null) {
        Rect r = new Rect();
        bubbleNode.getBoundsInScreen(r);
        return r;
      }
    }
    for (int i = 0; i < row.getChildCount(); i++) {
      AccessibilityNodeInfo child = row.getChild(i);
      if (child == null || !child.isVisibleToUser()) continue;
      Rect r = new Rect();
      child.getBoundsInScreen(r);
      if (r.width() > 30 && r.height() > 20) return r;
    }
    return null;
  }

  private static boolean hasNodeWithDescContaining(AccessibilityNodeInfo node, String tokenLower) {
    if (node == null) return false;
    CharSequence desc = node.getContentDescription();
    if (desc != null && desc.toString().toLowerCase(Locale.ROOT).contains(tokenLower)) {
      return true;
    }
    for (int i = 0; i < node.getChildCount(); i++) {
      if (hasNodeWithDescContaining(node.getChild(i), tokenLower)) return true;
    }
    return false;
  }

  private static String extractRowMessageText(AccessibilityNodeInfo row, String pkg) {
    AccessibilityNodeInfo direct = findFirstByIds(row, pkg, "message_text");
    if (direct != null && direct.getText() != null) {
      String directStr = direct.getText().toString().trim();
      if (!directStr.isEmpty()) return directStr;
    }
    AccessibilityNodeInfo caption = findFirstByIds(row, pkg, "caption");
    if (caption != null && caption.getText() != null) {
      String capStr = caption.getText().toString().trim();
      if (!capStr.isEmpty()) return capStr;
    }
    List<AccessibilityNodeInfo> tvs = new ArrayList<>();
    collectNodesByClass(row, "android.widget.TextView", tvs);
    String best = "";
    for (int i = 0; i < tvs.size(); i++) {
      AccessibilityNodeInfo tv = tvs.get(i);
      if (!tv.isVisibleToUser() || tv.getText() == null) continue;
      String viewId = tv.getViewIdResourceName();
      if (viewId != null && (viewId.endsWith(":id/date")
          || viewId.endsWith(":id/name_in_group_tv")
          || viewId.endsWith(":id/quoted_title")
          || viewId.endsWith(":id/quoted_text")
          || viewId.endsWith(":id/quoted_name"))) {
        continue;
      }
      String txt = tv.getText().toString().trim();
      if (txt.isEmpty() || looksLikeTimeOrStatus(txt)) continue;
      if (txt.length() > best.length()) best = txt;
    }
    if (!best.isEmpty()) return best;

    // Recognize visible sticker/GIF/voice/photo/video/document bubbles inside chat rows cleanly.
    if (findFirstByIds(row, pkg, "sticker") != null
        || findFirstByIds(row, pkg, "sticker_view") != null
        || findFirstByIds(row, pkg, "sticker_holder") != null
        || findFirstByIds(row, pkg, "sticker_bubble") != null
        || findFirstByIds(row, pkg, "sticker_image") != null
        || hasNodeWithDescContaining(row, "sticker")) {
      return "💟 Sticker";
    }
    if (findFirstByIds(row, pkg, "gif") != null
        || findFirstByIds(row, pkg, "gif_holder") != null
        || findFirstByIds(row, pkg, "media_gif") != null) {
      return "🎞️ GIF";
    }
    if (findFirstByIds(row, pkg, "voice_note_view") != null
        || findFirstByIds(row, pkg, "audio_duration") != null
        || findFirstByIds(row, pkg, "ptt_duration") != null
        || findFirstByIds(row, pkg, "conversation_row_audio") != null) {
      return "🎤 Voice message";
    }
    if (findFirstByIds(row, pkg, "image") != null || findFirstByIds(row, pkg, "image_holder") != null) {
      return "📷 Photo";
    }
    if (findFirstByIds(row, pkg, "video_holder") != null || findFirstByIds(row, pkg, "video") != null) {
      return "🎥 Video";
    }
    if (findFirstByIds(row, pkg, "document_holder") != null || findFirstByIds(row, pkg, "document_title") != null) {
      return "📄 Document";
    }
    return "";
  }

  private static boolean looksLikeTimeOrStatus(String text) {
    String lower = text.trim().toLowerCase(Locale.ROOT);
    if (lower.matches("^\\d{1,2}:\\d{2}(\\s*(am|pm))?$")) return true;
    if (lower.equals("online") || lower.equals("typing…") || lower.equals("typing...")
        || lower.startsWith("recording audio") || lower.startsWith("last seen")) return true;
    return false;
  }

  private static boolean looksLikeDateOrDivider(String text) {
    String lower = text.trim().toLowerCase(Locale.ROOT);
    if (lower.equals("today") || lower.equals("yesterday")) return true;
    if (looksLikeUnreadDivider(lower)) return true;
    if (lower.contains("end-to-end encrypted") || lower.contains("security code changed")) return true;
    return false;
  }

  private static void collectNodesByClass(AccessibilityNodeInfo root, String className, List<AccessibilityNodeInfo> out) {
    if (root == null) return;
    if (className.equals(String.valueOf(root.getClassName()))) out.add(root);
    for (int i = 0; i < root.getChildCount(); i++) {
      collectNodesByClass(root.getChild(i), className, out);
    }
  }

  private static void collectClickableNodes(AccessibilityNodeInfo root, List<AccessibilityNodeInfo> out) {
    if (root == null) return;
    if (root.isClickable() && root.isVisibleToUser()) out.add(root);
    for (int i = 0; i < root.getChildCount(); i++) {
      collectClickableNodes(root.getChild(i), out);
    }
  }

  @Override
  public void onInterrupt() {}

  @Override
  public void onDestroy() {
    serviceConnected = false;
    try {
      unregisterReceiver(ccDraftReadyReceiver);
    } catch (Exception ignored) {}
    notifyStateChanged();
    mainHandler.removeCallbacksAndMessages(null);
    executor.shutdownNow();
    super.onDestroy();
  }
}
