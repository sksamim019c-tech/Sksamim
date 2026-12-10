package com.myraa.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Authorized WhatsApp notification listener for intelligent AI Max Text Auto-Reply.
 * Never reads or processes notifications unless the user explicitly enables
 * AI Max / WhatsApp Auto-Reply and grants Android Notification Access.
 */
public final class WhatsAppAutoReplyService extends NotificationListenerService {
  public static final String ACTION_AUTO_REPLY_EVENT = AutoReplyBrain.ACTION_AUTO_REPLY_EVENT;
  public static final String ACTION_SCAN_BACKLOG = "com.myraa.mobile.SCAN_WHATSAPP_BACKLOG";
  public static final String ACTION_APPROVE_DRAFT = "com.myraa.mobile.APPROVE_WA_DRAFT";
  public static final String ACTION_DAILY_DIGEST = "com.myraa.mobile.POST_WA_DAILY_DIGEST";
  private static final String PREFS_NAME = AutoReplyBrain.PREFS_NAME;
  private static final String CHANNEL_ID = "myraa_autoreply";
  private static final int DAILY_DIGEST_NOTIF_ID = 7401;

  private static final class IncomingPayload {
    final String text;
    final long timestamp;
    final boolean fromSelf;
    final List<String> contextRoles;
    final List<String> contextTexts;
    final String imageBase64;
    final String imageMimeType;
    IncomingPayload(
        String text,
        long timestamp,
        boolean fromSelf,
        List<String> contextRoles,
        List<String> contextTexts,
        String imageBase64,
        String imageMimeType) {
      this.text = text;
      this.timestamp = timestamp;
      this.fromSelf = fromSelf;
      this.contextRoles = contextRoles != null ? contextRoles : Collections.<String>emptyList();
      this.contextTexts = contextTexts != null ? contextTexts : Collections.<String>emptyList();
      this.imageBase64 = imageBase64;
      this.imageMimeType = imageMimeType;
    }
  }

  private static final class PendingDraftAction {
    final Notification.Action replyAction;
    final String sbnKey;
    final String pkg;
    final String sender;
    final String incomingText;
    final String replyText;
    PendingDraftAction(Notification.Action replyAction, String sbnKey, String pkg, String sender, String incomingText, String replyText) {
      this.replyAction = replyAction;
      this.sbnKey = sbnKey;
      this.pkg = pkg;
      this.sender = sender;
      this.incomingText = incomingText;
      this.replyText = replyText;
    }
  }

  public static volatile boolean listenerConnected;

  private static final Map<String, PendingDraftAction> PENDING_DRAFTS = new ConcurrentHashMap<>();
  private final ExecutorService executor = Executors.newFixedThreadPool(5);
  private final ScheduledExecutorService retryScheduler = Executors.newSingleThreadScheduledExecutor();

  private final BroadcastReceiver backlogScanReceiver = new BroadcastReceiver() {
    @Override
    public void onReceive(Context context, Intent intent) {
      if (intent == null) return;
      String act = intent.getAction();
      if (ACTION_SCAN_BACKLOG.equals(act)) {
        scanActiveNotificationsForBacklog(true);
        executor.execute(() -> drainRetryQueue());
      } else if (ACTION_APPROVE_DRAFT.equals(act)) {
        final String incomingId = intent.getStringExtra("incomingId");
        final String overrideReply = intent.getStringExtra("replyText");
        executor.execute(() -> approveAndSendDraft(incomingId, overrideReply));
      } else if (ACTION_DAILY_DIGEST.equals(act)) {
        postDailyDigestNotification(WhatsAppAutoReplyService.this, getSharedPreferences(PREFS_NAME, MODE_PRIVATE), true);
      }
    }
  };

  public static boolean isNotificationAccessEnabled(Context context) {
    if (context == null) return false;
    try {
      String flat = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
      if (flat == null || flat.isEmpty()) return false;
      ComponentName cn = new ComponentName(context, WhatsAppAutoReplyService.class);
      return flat.contains(cn.flattenToString())
        || flat.contains(cn.flattenToShortString())
        || flat.contains(context.getPackageName() + "/" + WhatsAppAutoReplyService.class.getName());
    } catch (Exception ignored) {
      return false;
    }
  }

  @Override
  public void onCreate() {
    super.onCreate();
    try {
      IntentFilter filter = new IntentFilter(ACTION_SCAN_BACKLOG);
      filter.addAction(ACTION_APPROVE_DRAFT);
      filter.addAction(ACTION_DAILY_DIGEST);
      if (Build.VERSION.SDK_INT >= 33) {
        registerReceiver(backlogScanReceiver, filter, RECEIVER_NOT_EXPORTED);
      } else {
        registerReceiver(backlogScanReceiver, filter);
      }
    } catch (Exception ignored) {}
    retryScheduler.scheduleWithFixedDelay(() -> {
      try {
        drainRetryQueue();
      } catch (Exception ignored) {}
    }, 5, 5, TimeUnit.SECONDS);
  }

  @Override
  public void onListenerConnected() {
    super.onListenerConnected();
    listenerConnected = true;
    try {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      boolean anyReply = prefs.getBoolean("whatsappAutoReplyEnabled", true);
      if (anyReply && AutoReplyBrain.isBackgroundServiceEnabled(prefs)) {
        Intent fgIntent = new Intent(this, AutoReplyForegroundService.class);
        if (Build.VERSION.SDK_INT >= 26) {
          startForegroundService(fgIntent);
        } else {
          startService(fgIntent);
        }
      }
      if (AutoReplyBrain.isCatchUpMissedEnabled(prefs)) {
        scanActiveNotificationsForBacklog(false);
      }
    } catch (Exception ignored) {}
    notifyStateChanged();
  }

  @Override
  public void onListenerDisconnected() {
    listenerConnected = false;
    notifyStateChanged();
    if (Build.VERSION.SDK_INT >= 24 && isNotificationAccessEnabled(this)) {
      try {
        requestRebind(new ComponentName(this, WhatsAppAutoReplyService.class));
      } catch (Exception ignored) {}
    }
    super.onListenerDisconnected();
  }

  private void notifyStateChanged() {
    try {
      sendBroadcast(new Intent(AutoReplyForegroundService.ACTION_STATE_CHANGED).setPackage(getPackageName()));
    } catch (Exception ignored) {}
  }

  public void scanActiveNotificationsForBacklog(boolean forceRequested) {
    if (!listenerConnected) return;
    try {
      final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      if (!forceRequested && !AutoReplyBrain.isCatchUpMissedEnabled(prefs)) return;
      StatusBarNotification[] active = getActiveNotifications();
      if (active == null || active.length == 0) return;
      Arrays.sort(active, new Comparator<StatusBarNotification>() {
        @Override
        public int compare(StatusBarNotification a, StatusBarNotification b) {
          return Long.compare(a == null ? 0L : a.getPostTime(), b == null ? 0L : b.getPostTime());
        }
      });
      for (int i = 0; i < active.length; i++) {
        handleStatusBarNotification(active[i], true);
      }
    } catch (Exception ignored) {}
  }

  private StatusBarNotification findActiveNotificationByKeyOrSender(String sbnKey, String sender) {
    if (!listenerConnected) return null;
    try {
      StatusBarNotification[] active = getActiveNotifications();
      if (active == null) return null;
      String normSender = AutoReplyBrain.normalizeForDedup(sender);
      for (int i = 0; i < active.length; i++) {
        StatusBarNotification sbn = active[i];
        if (sbn == null) continue;
        if (sbnKey != null && !sbnKey.isEmpty() && sbnKey.equals(sbn.getKey())) return sbn;
        Notification n = sbn.getNotification();
        if (n != null && n.extras != null) {
          String title = canonicalSenderName(readCharSeq(n.extras.getCharSequence(Notification.EXTRA_TITLE)));
          if (!normSender.isEmpty() && normSender.equals(AutoReplyBrain.normalizeForDedup(title))) {
            return sbn;
          }
        }
      }
    } catch (Exception ignored) {}
    return null;
  }

  private void drainRetryQueue() {
    final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    if (AutoReplyBrain.isCcDraftModeEnabled(prefs)
        || !prefs.getBoolean("whatsappAutoReplyEnabled", true)
        || !AutoReplyBrain.isNotificationReplyEnabled(prefs)
        || AutoReplyBrain.isAutoReplyPaused(prefs)) {
      return;
    }
    List<org.json.JSONObject> due = AutoReplyBrain.popDueRetryItems(prefs);
    if (due.isEmpty()) return;
    for (int i = 0; i < due.size(); i++) {
      final org.json.JSONObject item = due.get(i);
      final String pkg = item.optString("pkg", "com.whatsapp");
      final String sbnKey = item.optString("sbnKey", "");
      final String sender = item.optString("sender", "");
      final String incomingText = item.optString("incoming", "");
      final long msgTimestamp = item.optLong("msgTimestamp", 0L);
      final boolean isGroup = item.optBoolean("isGroup", false);
      final String incomingId = item.optString("incomingId", "");
      final int attempts = item.optInt("attempts", 1);
      if (sender.isEmpty() || incomingText.isEmpty()) continue;

      if (AutoReplyBrain.wasMessageAlreadyReplied(prefs, pkg + "|" + sender.toLowerCase(Locale.ROOT), incomingText, msgTimestamp)) {
        continue;
      }

      StatusBarNotification activeSbn = findActiveNotificationByKeyOrSender(sbnKey, sender);
      Notification.Action replyAction = activeSbn != null && activeSbn.getNotification() != null
        ? findReplyAction(activeSbn.getNotification())
        : null;
      boolean autoSend = prefs.getBoolean("whatsappAutoSend", true) && !AutoReplyBrain.isChatDraftOnly(this, prefs, sender);

      String senderKey = pkg + "|" + sender.toLowerCase(Locale.ROOT);
      AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(prefs, senderKey, senderKey, incomingText, msgTimestamp, false);
      if (state == null) continue;

      try {
        String replyText = AutoReplyBrain.generateSmartReply(this, prefs, state, sender, incomingText, isGroup, null, null);
        if (autoSend && sendInlineReply(replyAction, activeSbn != null ? activeSbn.getKey() : sbnKey, replyText)) {
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, replyText, "sent", "Auto-sent on retry attempt #" + attempts + ".");
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "sent", replyText, "Auto-sent on retry #" + attempts + ".");
        } else {
          storePendingDraftAndNotify(prefs, incomingId, replyAction, sbnKey, pkg, sender, incomingText, replyText,
            "Prepared on retry #" + attempts + " — tap Approve & Send.");
        }
        AutoReplyBrain.releaseInFlight(state);
      } catch (Exception err) {
        AutoReplyBrain.rollbackAndReleaseInFlight(state);
        String msg = err.getMessage() == null ? "Retry generation failed." : err.getMessage();
        if (attempts < 3) {
          AutoReplyBrain.enqueueRetryItem(prefs, pkg, sbnKey, sender, incomingText, msgTimestamp, isGroup, incomingId, msg);
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "", "failed", "Attempt #" + attempts + " failed (" + msg + "); queued for retry.");
        } else {
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "", "failed", "Permanent failure after 3 retries: " + msg);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", "", "Failed after 3 attempts: " + msg);
        }
      }
    }
  }

  private void approveAndSendDraft(String incomingId, String overrideReply) {
    if (incomingId == null || incomingId.trim().isEmpty()) return;
    final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    PendingDraftAction draft = PENDING_DRAFTS.remove(incomingId.trim());
    if (draft == null) {
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", overrideReply,
        "Notification reply session expired — open WhatsApp chat to send.");
      return;
    }
    String finalText = (overrideReply != null && !overrideReply.trim().isEmpty()) ? overrideReply.trim() : draft.replyText;
    if (sendInlineReply(draft.replyAction, draft.sbnKey, finalText)) {
      AutoReplyBrain.recordEvent(this, prefs, draft.sender, draft.incomingText, finalText, "sent", "Approved & sent via 1-tap Draft Mode.");
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "sent", finalText, "Approved & sent to WhatsApp.");
      AutoReplyBrain.removeFromRetryQueue(prefs, draft.sender, draft.incomingText);
    } else {
      AutoReplyBrain.recordEvent(this, prefs, draft.sender, draft.incomingText, finalText, "failed", "WhatsApp inline reply expired; open chat to send.");
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", finalText, "Inline reply expired; tap Open in WhatsApp.");
    }
  }

  private boolean sendInlineReply(Notification.Action replyAction, String sbnKey, String replyText) {
    if (replyAction == null || replyAction.getRemoteInputs() == null || replyAction.actionIntent == null) return false;
    try {
      Intent intent = new Intent();
      Bundle results = new Bundle();
      RemoteInput[] inputs = replyAction.getRemoteInputs();
      for (int i = 0; i < inputs.length; i++) {
        results.putCharSequence(inputs[i].getResultKey(), replyText);
      }
      RemoteInput.addResultsToIntent(inputs, intent, results);
      if (Build.VERSION.SDK_INT >= 28) {
        RemoteInput.setResultsSource(intent, RemoteInput.SOURCE_FREE_FORM_INPUT);
      }
      replyAction.actionIntent.send(this, 0, intent);
      if (sbnKey != null && !sbnKey.isEmpty()) {
        try { cancelNotification(sbnKey); } catch (Exception ignored) {}
      }
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  @Override
  public void onNotificationPosted(StatusBarNotification sbn) {
    handleStatusBarNotification(sbn, false);
  }

  private void handleStatusBarNotification(StatusBarNotification sbn, boolean fromBacklog) {
    if (sbn == null) return;
    final String pkg = sbn.getPackageName();
    if (!"com.whatsapp".equals(pkg) && !"com.whatsapp.w4b".equals(pkg)) return;

    final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    final boolean ccMode = AutoReplyBrain.isCcDraftModeEnabled(prefs);
    final boolean paused = AutoReplyBrain.isAutoReplyPaused(prefs);
    final boolean autoDetect = AutoReplyBrain.isAutoDetectEnabled(prefs);
    final boolean textActive = !ccMode
      && prefs.getBoolean("whatsappAutoReplyEnabled", true)
      && AutoReplyBrain.isNotificationReplyEnabled(prefs)
      && autoDetect
      && !paused;
    final boolean captureActive = AutoReplyBrain.isIncomingCaptureEnabled(prefs);

    if (!ccMode && !textActive && (!captureActive || fromBacklog)) {
      return;
    }

    final Notification notification = sbn.getNotification();
    if (notification == null) return;
    if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
    if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

    final Bundle extras = notification.extras;
    if (extras == null) return;

    final boolean isGroup = extras.getBoolean("android.isGroupConversation", false);
    final boolean allowGroups = prefs.getBoolean("whatsappAutoReplyGroups", false);
    final Notification.Action replyAction = findReplyAction(notification);
    final boolean autoSend = prefs.getBoolean("whatsappAutoSend", true);
    if (replyAction == null
        && extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT) != null
        && !extras.containsKey(Notification.EXTRA_MESSAGES)) {
      return;
    }

    final String rawTitle = readCharSeq(extras.getCharSequence(Notification.EXTRA_TITLE));
    final String conversationTitle = readCharSeq(extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));
    final String senderDisplay = canonicalSenderName(isGroup && !conversationTitle.isEmpty() ? conversationTitle : rawTitle);
    if (senderDisplay.isEmpty()) return;

    final IncomingPayload payload = extractIncomingPayload(this, extras, notification.when, senderDisplay);
    if (payload == null) return;
    if (payload.fromSelf) {
      if (!payload.contextRoles.isEmpty()) {
        AutoReplyBrain.syncExternalContextTurns(prefs, senderDisplay, isGroup, payload.contextRoles, payload.contextTexts);
      }
      return;
    }
    final boolean hasImage = payload.imageBase64 != null && !payload.imageBase64.isEmpty();
    final String effectiveIncoming = !payload.text.isEmpty()
      ? payload.text
      : (hasImage ? "[Photo attached in chat]" : "");
    if (effectiveIncoming.isEmpty()) return;
    if (AutoReplyBrain.isSystemStatusMessage(senderDisplay, effectiveIncoming)) return;

    final String senderKey = pkg + "|" + senderDisplay.toLowerCase(Locale.ROOT);
    final String tagKey = (sbn.getTag() != null && !sbn.getTag().trim().isEmpty())
      ? pkg + "|" + sbn.getTag().trim().toLowerCase(Locale.ROOT)
      : senderKey;

    if (ccMode) {
      if ((isGroup && !allowGroups)
          || AutoReplyBrain.isChatManuallyPaused(prefs, senderDisplay)
          || !AutoReplyBrain.isConversationAllowed(prefs, senderDisplay, conversationTitle)) {
        return;
      }
      if (AutoReplyBrain.wasMessageAlreadyReplied(prefs, tagKey, effectiveIncoming, payload.timestamp)
          || AutoReplyBrain.hasPendingCcDraftForIncoming(prefs, senderKey, senderDisplay, effectiveIncoming)) {
        return;
      }
      if (!payload.contextRoles.isEmpty()) {
        AutoReplyBrain.syncExternalContextTurns(prefs, senderDisplay, isGroup, payload.contextRoles, payload.contextTexts);
      }
      final String pendingId = captureActive
        ? AutoReplyBrain.upsertIncomingMessage(
            this,
            prefs,
            null,
            pkg,
            senderDisplay,
            isGroup,
            effectiveIncoming,
            hasImage,
            "pending",
            null,
            "CC Draft Mode active — open chat in WhatsApp to draft into compose box."
          )
        : AutoReplyBrain.upsertIncomingMessage(
            this,
            prefs,
            null,
            pkg,
            senderDisplay,
            isGroup,
            effectiveIncoming,
            hasImage,
            "pending",
            null,
            "CC Draft Mode active — preparing draft for WhatsApp compose box."
          );
      final AutoReplyBrain.ChatState ccState = AutoReplyBrain.acquireIncomingSlot(
        prefs, tagKey, senderKey, effectiveIncoming, payload.timestamp, false);
      if (ccState == null) return;
      final long ccMsgTimestamp = payload.timestamp;
      try {
        executor.execute(() -> processCcDraftInBackground(
          prefs, ccState, pendingId, pkg, senderKey, senderDisplay, effectiveIncoming,
          ccMsgTimestamp, payload.imageBase64, payload.imageMimeType, isGroup));
      } catch (Throwable submitError) {
        AutoReplyBrain.rollbackAndReleaseInFlight(ccState);
      }
      return;
    }

    if (fromBacklog && AutoReplyBrain.wasMessageAlreadyReplied(prefs, tagKey, effectiveIncoming, payload.timestamp)) {
      return;
    }

    String skipReason = "";
    if (!textActive && captureActive) {
      skipReason = paused ? "AI Max is currently paused globally." : "AI Max text auto-reply is turned off.";
    } else if (isGroup && !allowGroups) {
      skipReason = "Skipped group chat (Reply in groups is off).";
    } else if (AutoReplyBrain.isChatManuallyPaused(prefs, senderDisplay)) {
      skipReason = "AI Max manually paused for " + senderDisplay + ".";
    } else if (!AutoReplyBrain.isConversationAllowed(prefs, senderDisplay, conversationTitle)) {
      skipReason = "Skipped by conversation filter rules.";
    } else if (AutoReplyBrain.isUnknownContactBlocked(this, prefs, senderDisplay)) {
      skipReason = "Skipped unknown number by contact rule.";
    } else if (AutoReplyBrain.isOtpOrBankMessage(effectiveIncoming)) {
      skipReason = "Skipped OTP / bank transaction alert.";
    } else {
      String scheduleSkip = AutoReplyBrain.getActiveScheduleSkipReason(prefs);
      if (!scheduleSkip.isEmpty()) {
        skipReason = scheduleSkip;
      } else if (AutoReplyBrain.isUnknownSpamFlood(this, prefs, senderDisplay, effectiveIncoming)) {
        skipReason = "Unknown-number repeated spam flood throttled.";
      }
    }

    final boolean textEligibleForChat = textActive && skipReason.isEmpty();
    if (!textEligibleForChat && (!captureActive || fromBacklog)) {
      if (!skipReason.isEmpty() && !fromBacklog) {
        AutoReplyBrain.recordSkipEvent(this, prefs, senderDisplay, effectiveIncoming, skipReason);
      }
      return;
    }

    final AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(prefs, tagKey, senderKey, effectiveIncoming, payload.timestamp, false);
    if (state == null) return;

    final String sbnKey = sbn.getKey();
    final String finalSkipReason = skipReason;
    final long msgTimestamp = payload.timestamp;

    try {
      executor.execute(() -> processIncomingMessage(
        prefs, state, pkg, sbnKey, senderDisplay, effectiveIncoming, msgTimestamp,
        payload.contextRoles, payload.contextTexts, payload.imageBase64, payload.imageMimeType,
        isGroup, hasImage, replyAction, autoSend, textEligibleForChat, finalSkipReason));
    } catch (Throwable submitError) {
      AutoReplyBrain.rollbackAndReleaseInFlight(state);
    }
  }

  private void processIncomingMessage(
      SharedPreferences prefs,
      AutoReplyBrain.ChatState state,
      String pkg,
      String sbnKey,
      String sender,
      String incomingText,
      long msgTimestamp,
      List<String> contextRoles,
      List<String> contextTexts,
      String imageBase64,
      String imageMimeType,
      boolean isGroup,
      boolean hasImage,
      Notification.Action replyAction,
      boolean autoSend,
      boolean textEligible,
      String skipReason) {
    boolean completed = false;
    try {
      if (contextRoles != null && !contextRoles.isEmpty()) {
        AutoReplyBrain.syncExternalContextTurns(prefs, sender, isGroup, contextRoles, contextTexts);
      }

      String initialStatus = textEligible ? "pending" : (skipReason != null && !skipReason.isEmpty() ? "skipped" : "none");
      String incomingId = AutoReplyBrain.upsertIncomingMessage(
        this,
        prefs,
        null,
        pkg,
        sender,
        isGroup,
        incomingText,
        hasImage,
        initialStatus,
        null,
        skipReason != null && !skipReason.isEmpty() ? skipReason : null
      );

      boolean textNow = textEligible
        && prefs.getBoolean("whatsappAutoReplyEnabled", true)
        && AutoReplyBrain.isNotificationReplyEnabled(prefs)
        && !AutoReplyBrain.isAutoReplyPaused(prefs);

      if (!textNow) {
        if (skipReason != null && !skipReason.isEmpty()) {
          AutoReplyBrain.recordSkipEvent(this, prefs, sender, incomingText, skipReason);
        }
        completed = true;
        return;
      }

      boolean draftOnlyForContact = AutoReplyBrain.isChatDraftOnly(this, prefs, sender);
      boolean shouldAutoSend = autoSend && !draftOnlyForContact;

      try {
        String replyText = AutoReplyBrain.generateSmartReply(this, prefs, state, sender, incomingText, isGroup, imageBase64, imageMimeType);
        AutoReplyBrain.removeFromRetryQueue(prefs, sender, incomingText);
        if (shouldAutoSend && replyAction != null && replyAction.getRemoteInputs() != null && replyAction.actionIntent != null) {
          long typingDelay = AutoReplyBrain.computeTypingDelayMs(replyText);
          try { Thread.sleep(typingDelay); } catch (InterruptedException ignored) {}
          if (sendInlineReply(replyAction, sbnKey, replyText)) {
            AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, replyText, "sent", "Auto-sent via WhatsApp notification reply.");
            AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "sent", replyText, "Auto-sent text via WhatsApp notification.");
          } else {
            storePendingDraftAndNotify(prefs, incomingId, replyAction, sbnKey, pkg, sender, incomingText, replyText,
              "WhatsApp inline reply expired; tap Approve & Send or open chat.");
          }
        } else {
          String reason = draftOnlyForContact
            ? "Draft Mode enabled for this contact — tap Approve & Send."
            : (autoSend
              ? "WhatsApp did not expose an inline reply action; reply prepared for review."
              : "Auto-send is off; draft prepared for 1-tap approval.");
          storePendingDraftAndNotify(prefs, incomingId, replyAction, sbnKey, pkg, sender, incomingText, replyText, reason);
        }
        if (AutoReplyBrain.isDailyDigestEnabled(prefs)) {
          maybePostDailyDigestNotification(prefs);
        }
        completed = true;
      } catch (Exception textError) {
        String msg = textError.getMessage() == null ? "Could not generate WhatsApp auto-reply." : textError.getMessage();
        AutoReplyBrain.enqueueRetryItem(prefs, pkg, sbnKey, sender, incomingText, msgTimestamp, isGroup, incomingId, msg);
        AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "", "failed", msg + " (queued for automatic retry)");
        AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", "", msg + " — retrying automatically");
      }
    } finally {
      if (completed) {
        AutoReplyBrain.releaseInFlight(state);
      } else {
        AutoReplyBrain.rollbackAndReleaseInFlight(state);
      }
    }
  }

  private void processCcDraftInBackground(
      SharedPreferences prefs,
      AutoReplyBrain.ChatState state,
      String incomingId,
      String pkg,
      String senderKey,
      String sender,
      String incomingText,
      long msgTimestamp,
      String imageBase64,
      String imageMimeType,
      boolean isGroup) {
    boolean completed = false;
    try {
      if (!AutoReplyBrain.isCcDraftModeEnabled(prefs)) {
        return;
      }
      String replyText = AutoReplyBrain.generateSmartReply(
        this, prefs, state, sender, incomingText, isGroup, imageBase64, imageMimeType);
      if (!AutoReplyBrain.isCcDraftModeEnabled(prefs)) {
        return;
      }
      // CC NEVER auto-sends in background; save draft so opening the chat fills the WhatsApp box immediately.
      AutoReplyBrain.savePendingCcDraft(this, prefs, senderKey, sender, incomingText, replyText, incomingId);
      String note = "CC Draft saved — open chat in WhatsApp to auto-fill compose box.";
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, replyText, "prepared", note);
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", replyText, note);
      completed = true;
    } catch (Exception ccError) {
      String msg = ccError.getMessage() == null ? "Could not prepare CC draft." : ccError.getMessage();
      AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "", "failed", "CC draft generation failed: " + msg);
      AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", "", "CC draft failed: " + msg);
    } finally {
      if (completed) {
        AutoReplyBrain.releaseInFlight(state);
      } else {
        AutoReplyBrain.rollbackAndReleaseInFlight(state);
      }
    }
  }

  private void storePendingDraftAndNotify(
      SharedPreferences prefs,
      String incomingId,
      Notification.Action replyAction,
      String sbnKey,
      String pkg,
      String sender,
      String incomingText,
      String replyText,
      String reason) {
    if (incomingId != null && !incomingId.isEmpty() && replyAction != null) {
      if (PENDING_DRAFTS.size() > 40) PENDING_DRAFTS.clear();
      PENDING_DRAFTS.put(incomingId, new PendingDraftAction(replyAction, sbnKey, pkg, sender, incomingText, replyText));
    }
    AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, replyText, "prepared", reason);
    AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", replyText, reason);
    postPreparedNotification(incomingId, sender, replyText, pkg, replyAction != null);
  }

  private void postPreparedNotification(String incomingId, String sender, String reply, String whatsappPkg, boolean canApproveSend) {
    try {
      NotificationManager manager = getSystemService(NotificationManager.class);
      if (manager == null) return;
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "DARK MASK AI WhatsApp Replies", NotificationManager.IMPORTANCE_DEFAULT));
      Intent openApp = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      PendingIntent contentIntent = PendingIntent.getActivity(this, (int) (System.currentTimeMillis() & 0x7fffffff), openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Intent openWa = getPackageManager().getLaunchIntentForPackage(whatsappPkg);
      if (openWa == null) openWa = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/"));
      openWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      PendingIntent waIntent = PendingIntent.getActivity(this, (int) ((System.currentTimeMillis() + 1) & 0x7fffffff), openWa, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_email)
        .setContentTitle("AI Max draft ready for " + sender)
        .setContentText(reply)
        .setStyle(new Notification.BigTextStyle().bigText(reply))
        .setContentIntent(contentIntent)
        .setAutoCancel(true);

      if (canApproveSend && incomingId != null && !incomingId.isEmpty()) {
        Intent approveIntent = new Intent(ACTION_APPROVE_DRAFT).setPackage(getPackageName());
        approveIntent.putExtra("incomingId", incomingId);
        PendingIntent approvePi = PendingIntent.getBroadcast(
          this, (int) ((System.currentTimeMillis() + 2) & 0x7fffffff), approveIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        builder.addAction(new Notification.Action.Builder(null, "Approve & Send", approvePi).build());
      }
      builder.addAction(new Notification.Action.Builder(null, "Open WhatsApp", waIntent).build());
      manager.notify((int) (System.currentTimeMillis() % 100000L) + 1000, builder.build());
    } catch (Exception ignored) {}
  }

  private void maybePostDailyDigestNotification(SharedPreferences prefs) {
    if (prefs == null) return;
    java.util.Calendar cal = java.util.Calendar.getInstance();
    if (cal.get(java.util.Calendar.HOUR_OF_DAY) < 20) return;
    String today = new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new java.util.Date());
    if (today.equals(prefs.getString(AutoReplyBrain.KEY_LAST_DIGEST_DATE, ""))) return;
    prefs.edit().putString(AutoReplyBrain.KEY_LAST_DIGEST_DATE, today).apply();
    postDailyDigestNotification(this, prefs, false);
  }

  public static void postDailyDigestNotification(Context context, SharedPreferences prefs, boolean manualTrigger) {
    if (context == null || prefs == null) return;
    try {
      NotificationManager manager = context.getSystemService(NotificationManager.class);
      if (manager == null) return;
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "DARK MASK AI WhatsApp Replies", NotificationManager.IMPORTANCE_DEFAULT));
      String summary = AutoReplyBrain.buildDailyDigestText(prefs);
      Intent openApp = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      PendingIntent contentIntent = PendingIntent.getActivity(context, DAILY_DIGEST_NOTIF_ID, openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      Notification notification = new Notification.Builder(context, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle(manualTrigger ? "AI Max Daily Summary" : "DARK MASK AI Daily Digest")
        .setContentText(summary)
        .setStyle(new Notification.BigTextStyle().bigText(summary))
        .setContentIntent(contentIntent)
        .setAutoCancel(true)
        .build();
      manager.notify(DAILY_DIGEST_NOTIF_ID, notification);
    } catch (Exception ignored) {}
  }

  private static Notification.Action findReplyAction(Notification notification) {
    Notification.Action fallback = null;
    if (notification.actions != null) {
      for (int i = 0; i < notification.actions.length; i++) {
        Notification.Action action = notification.actions[i];
        if (isReplyCapableAction(action)) {
          if (looksLikeReplyTitle(action.title)) return action;
          if (fallback == null) fallback = action;
        }
      }
    }
    List<Notification.Action> wearableActions = new Notification.WearableExtender(notification).getActions();
    if (wearableActions != null) {
      for (int i = 0; i < wearableActions.size(); i++) {
        Notification.Action action = wearableActions.get(i);
        if (isReplyCapableAction(action)) {
          if (looksLikeReplyTitle(action.title)) return action;
          if (fallback == null) fallback = action;
        }
      }
    }
    return fallback;
  }

  private static boolean isReplyCapableAction(Notification.Action action) {
    return action != null && action.getRemoteInputs() != null && action.getRemoteInputs().length > 0 && action.actionIntent != null;
  }

  private static boolean looksLikeReplyTitle(CharSequence title) {
    if (title == null) return false;
    String lower = title.toString().trim().toLowerCase(Locale.ROOT);
    return lower.contains("reply") || lower.contains("उत्तर") || lower.contains("জবাব") || lower.contains("উত্তর");
  }

  private static IncomingPayload extractIncomingPayload(Context context, Bundle extras, long fallbackWhen, String senderDisplay) {
    String selfName = readCharSeq(extras.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME)).toLowerCase(Locale.ROOT);
    String imageBase64 = null;
    String imageMimeType = "image/jpeg";

    Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
    if (messages != null && messages.length > 0) {
      StringBuilder merged = new StringBuilder();
      long latestTime = fallbackWhen;
      boolean lastFromSelf = false;
      int collected = 0;
      int firstIndex = Math.max(0, messages.length - 8);
      int startIndex = firstIndex;
      for (int i = messages.length - 1; i >= firstIndex; i--) {
        Parcelable item = messages[i];
        if (!(item instanceof Bundle)) continue;
        Bundle msgBundle = (Bundle) item;
        boolean itemSelf = isMessageFromSelf(msgBundle, selfName);
        if (i == messages.length - 1) {
          lastFromSelf = itemSelf;
          long t = msgBundle.getLong("time", fallbackWhen);
          if (t > 0) latestTime = t;
          if (itemSelf) break;
          startIndex = i;
        } else if (itemSelf) {
          break;
        } else {
          startIndex = i;
        }
      }

      List<String> contextRoles = new ArrayList<>();
      List<String> contextTexts = new ArrayList<>();
      int contextEndExclusive = lastFromSelf ? messages.length : startIndex;
      int contextStart = Math.max(0, contextEndExclusive - 8);
      for (int i = contextStart; i < contextEndExclusive; i++) {
        Parcelable item = messages[i];
        if (!(item instanceof Bundle)) continue;
        Bundle msgBundle = (Bundle) item;
        String partText = readCharSeq(msgBundle.getCharSequence("text"));
        if (partText.isEmpty() || AutoReplyBrain.isSystemStatusMessage(senderDisplay, partText)) continue;
        boolean itemSelf = isMessageFromSelf(msgBundle, selfName);
        contextRoles.add(itemSelf ? "model" : "user");
        contextTexts.add(partText);
      }

      if (!lastFromSelf) {
        String detectedMediaFallback = "";
        for (int i = startIndex; i < messages.length && collected < 6; i++) {
          Parcelable item = messages[i];
          if (!(item instanceof Bundle)) continue;
          Bundle msgBundle = (Bundle) item;
          if (isMessageFromSelf(msgBundle, selfName)) continue;

          String dataUriType = readCharSeq(msgBundle.getCharSequence("type")).toLowerCase(Locale.ROOT);
          Object uriObj = msgBundle.get("uri");
          Uri mediaUri = null;
          if (uriObj instanceof Uri) mediaUri = (Uri) uriObj;
          else if (uriObj instanceof String && !((String) uriObj).isEmpty()) mediaUri = Uri.parse((String) uriObj);
          if (dataUriType.isEmpty() && mediaUri != null && context != null) {
            try {
              String resolved = context.getContentResolver().getType(mediaUri);
              if (resolved != null) dataUriType = resolved.trim().toLowerCase(Locale.ROOT);
            } catch (Exception ignored) {}
          }

          if (dataUriType.contains("webp") && detectedMediaFallback.isEmpty()) {
            detectedMediaFallback = "💟 Sticker";
          } else if (dataUriType.contains("gif") && detectedMediaFallback.isEmpty()) {
            detectedMediaFallback = "🎞️ GIF";
          } else if (dataUriType.startsWith("audio/") && detectedMediaFallback.isEmpty()) {
            detectedMediaFallback = "🎤 Voice message";
          } else if (dataUriType.startsWith("video/") && detectedMediaFallback.isEmpty()) {
            detectedMediaFallback = "🎥 Video";
          } else if (dataUriType.startsWith("image/") && detectedMediaFallback.isEmpty()) {
            detectedMediaFallback = "[Photo attached in chat]";
          }

          if (imageBase64 == null && mediaUri != null) {
            if (dataUriType.startsWith("audio/")) {
              String b64 = encodeStreamUriToBase64(context, mediaUri, 4 * 1024 * 1024);
              if (b64 != null) {
                imageBase64 = b64;
                imageMimeType = normalizeAudioMimeType(dataUriType);
              }
            } else if (dataUriType.startsWith("video/")) {
              String b64 = encodeStreamUriToBase64(context, mediaUri, 2 * 1024 * 1024);
              if (b64 != null) {
                imageBase64 = b64;
                imageMimeType = normalizeVideoMimeType(dataUriType);
              } else {
                String frameB64 = extractVideoFrameBase64(context, mediaUri);
                if (frameB64 != null) {
                  imageBase64 = frameB64;
                  imageMimeType = "image/jpeg";
                }
              }
            } else if (dataUriType.isEmpty() || dataUriType.startsWith("image/")) {
              String b64 = decodeBitmapUriToBase64(context, mediaUri);
              if (b64 != null) {
                imageBase64 = b64;
                imageMimeType = "image/jpeg";
              } else if (dataUriType.equals("image/webp") || dataUriType.equals("image/png") || dataUriType.equals("image/jpeg")) {
                String rawImgB64 = encodeStreamUriToBase64(context, mediaUri, 420 * 1024);
                if (rawImgB64 != null) {
                  imageBase64 = rawImgB64;
                  imageMimeType = dataUriType;
                }
              }
            }
          }

          String partText = readCharSeq(msgBundle.getCharSequence("text"));
          if (!partText.isEmpty() && !AutoReplyBrain.isSystemStatusMessage(senderDisplay, partText)) {
            if (merged.length() > 0) merged.append("\n");
            merged.append(partText);
            collected++;
          }
          long t = msgBundle.getLong("time", 0L);
          if (t > 0) latestTime = t;
        }
        if (imageBase64 == null) {
          imageBase64 = extractBitmapExtraBase64(extras);
        }
        if (imageBase64 == null && extras != null && context != null) {
          String[] audioFallback = extractAudioExtraBase64(context, extras);
          if (audioFallback != null) {
            imageBase64 = audioFallback[0];
            imageMimeType = audioFallback[1];
          }
        }
        if (merged.length() > 0 || imageBase64 != null || !detectedMediaFallback.isEmpty()) {
          String finalText = merged.length() > 0
            ? merged.toString()
            : (!detectedMediaFallback.isEmpty() ? detectedMediaFallback : (imageMimeType.startsWith("audio/") ? "🎤 Voice message" : "[Photo attached in chat]"));
          return new IncomingPayload(finalText, latestTime > 0 ? latestTime : fallbackWhen, false, contextRoles, contextTexts, imageBase64, imageMimeType);
        }
      } else {
        Parcelable last = messages[messages.length - 1];
        if (last instanceof Bundle) {
          String text = readCharSeq(((Bundle) last).getCharSequence("text"));
          if (!text.isEmpty()) {
            return new IncomingPayload(text, latestTime > 0 ? latestTime : fallbackWhen, true, contextRoles, contextTexts, null, null);
          }
        }
      }
    }
    imageBase64 = extractBitmapExtraBase64(extras);
    if (imageBase64 == null && extras != null && context != null) {
      String[] audioFallback = extractAudioExtraBase64(context, extras);
      if (audioFallback != null) {
        imageBase64 = audioFallback[0];
        imageMimeType = audioFallback[1];
      }
    }
    String bigText = readCharSeq(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    if (!bigText.isEmpty() || imageBase64 != null) {
      String defaultMediaText = imageMimeType.startsWith("audio/") ? "🎤 Voice message" : "[Photo attached in chat]";
      String textVal = !bigText.isEmpty() ? bigText : defaultMediaText;
      return new IncomingPayload(textVal, fallbackWhen, false, null, null, imageBase64, imageMimeType);
    }
    String plain = readCharSeq(extras.getCharSequence(Notification.EXTRA_TEXT));
    if (!plain.isEmpty()) return new IncomingPayload(plain, fallbackWhen, false, null, null, null, null);
    return null;
  }

  private static String[] extractAudioExtraBase64(Context context, Bundle extras) {
    if (context == null || extras == null) return null;
    try {
      Parcelable audioUriObj = extras.getParcelable(Notification.EXTRA_AUDIO_CONTENTS_URI);
      if (audioUriObj instanceof Uri) {
        String b64 = encodeStreamUriToBase64(context, (Uri) audioUriObj, 4 * 1024 * 1024);
        if (b64 != null) {
          String audioType = context.getContentResolver().getType((Uri) audioUriObj);
          return new String[] { b64, normalizeAudioMimeType(audioType) };
        }
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static String normalizeAudioMimeType(String raw) {
    if (raw == null || raw.trim().isEmpty()) return "audio/ogg";
    String clean = raw.trim().toLowerCase(Locale.ROOT);
    int semi = clean.indexOf(';');
    if (semi > 0) clean = clean.substring(0, semi).trim();
    if ("audio/opus".equals(clean)) return "audio/ogg";
    return clean.startsWith("audio/") ? clean : "audio/ogg";
  }

  private static String normalizeVideoMimeType(String raw) {
    if (raw == null || raw.trim().isEmpty()) return "video/mp4";
    String clean = raw.trim().toLowerCase(Locale.ROOT);
    int semi = clean.indexOf(';');
    if (semi > 0) clean = clean.substring(0, semi).trim();
    return clean.startsWith("video/") ? clean : "video/mp4";
  }

  private static String encodeStreamUriToBase64(Context context, Uri uri, int maxBytes) {
    if (context == null || uri == null || maxBytes <= 0) return null;
    try (InputStream is = context.getContentResolver().openInputStream(uri)) {
      if (is == null) return null;
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int total = 0;
      int n;
      while ((n = is.read(buf)) != -1) {
        total += n;
        if (total > maxBytes) return null;
        baos.write(buf, 0, n);
      }
      byte[] bytes = baos.toByteArray();
      if (bytes.length == 0) return null;
      return Base64.encodeToString(bytes, Base64.NO_WRAP);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static String extractVideoFrameBase64(Context context, Uri uri) {
    if (context == null || uri == null) return null;
    MediaMetadataRetriever retriever = new MediaMetadataRetriever();
    try {
      retriever.setDataSource(context, uri);
      Bitmap frame = retriever.getFrameAtTime(0L);
      return encodeScaledBitmapToBase64(frame);
    } catch (Exception ignored) {
      return null;
    } finally {
      try { retriever.release(); } catch (Exception ignored) {}
    }
  }

  private static String extractBitmapExtraBase64(Bundle extras) {
    if (extras == null) return null;
    try {
      Parcelable pic = extras.getParcelable(Notification.EXTRA_PICTURE);
      if (pic instanceof Bitmap) {
        return encodeScaledBitmapToBase64((Bitmap) pic);
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static String decodeBitmapUriToBase64(Context context, Uri uri) {
    if (context == null || uri == null) return null;
    try (InputStream is = context.getContentResolver().openInputStream(uri)) {
      if (is == null) return null;
      Bitmap bmp = BitmapFactory.decodeStream(is);
      return encodeScaledBitmapToBase64(bmp);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static String encodeScaledBitmapToBase64(Bitmap bmp) {
    if (bmp == null || bmp.isRecycled()) return null;
    int w = bmp.getWidth();
    int h = bmp.getHeight();
    if (w <= 0 || h <= 0) return null;
    final int maxDim = 768;
    Bitmap target = bmp;
    boolean createdScaled = false;
    Bitmap flattened = null;
    try {
      if (w > maxDim || h > maxDim) {
        float scale = Math.min((float) maxDim / (float) w, (float) maxDim / (float) h);
        int nw = Math.max(1, Math.round(w * scale));
        int nh = Math.max(1, Math.round(h * scale));
        target = Bitmap.createScaledBitmap(bmp, nw, nh, true);
        createdScaled = target != bmp;
      }
      Bitmap toCompress = target;
      if (target.hasAlpha()) {
        flattened = Bitmap.createBitmap(target.getWidth(), target.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(flattened);
        canvas.drawColor(Color.WHITE);
        canvas.drawBitmap(target, 0f, 0f, null);
        toCompress = flattened;
      }
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      toCompress.compress(Bitmap.CompressFormat.JPEG, 82, baos);
      byte[] bytes = baos.toByteArray();
      if (bytes.length == 0 || bytes.length > 420 * 1024) return null;
      return Base64.encodeToString(bytes, Base64.NO_WRAP);
    } catch (Exception ignored) {
      return null;
    } finally {
      if (flattened != null && !flattened.isRecycled()) {
        flattened.recycle();
      }
      if (createdScaled && target != null && !target.isRecycled()) {
        target.recycle();
      }
    }
  }

  private static boolean isMessageFromSelf(Bundle msgBundle, String selfName) {
    String msgSender = "";
    if (Build.VERSION.SDK_INT >= 28) {
      Parcelable personObj = msgBundle.getParcelable("sender_person");
      if (personObj instanceof Person) {
        CharSequence pName = ((Person) personObj).getName();
        if (pName != null) msgSender = pName.toString().trim().toLowerCase(Locale.ROOT);
      }
    }
    if (msgSender.isEmpty()) {
      msgSender = readCharSeq(msgBundle.getCharSequence("sender")).toLowerCase(Locale.ROOT);
    }
    return !msgSender.isEmpty() && (
      msgSender.equals("you")
      || msgSender.equals("me")
      || msgSender.equals("আপনি")
      || msgSender.equals("তুমি")
      || msgSender.equals("আমি")
      || msgSender.equals("आप")
      || msgSender.equals("मैं")
      || (!selfName.isEmpty() && msgSender.equals(selfName))
    );
  }

  public static String canonicalSenderName(String raw) {
    if (raw == null) return "";
    String clean = raw.trim();
    clean = clean.replaceFirst("\\s*\\(\\d+\\s+(?:new\\s+)?messages?\\)$", "").trim();
    return clean;
  }

  private static String readCharSeq(CharSequence cs) {
    return cs == null ? "" : cs.toString().trim();
  }

  @Override
  public void onDestroy() {
    listenerConnected = false;
    try {
      unregisterReceiver(backlogScanReceiver);
    } catch (Exception ignored) {}
    notifyStateChanged();
    retryScheduler.shutdownNow();
    executor.shutdownNow();
    super.onDestroy();
  }
}
