package com.myraa.mobile;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.os.PowerManager;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Authorized WhatsApp notification listener for intelligent AI replies.
 * Never reads or processes notifications unless the user explicitly enables
 * WhatsApp Auto-Reply and grants Android Notification Access.
 */
public final class WhatsAppAutoReplyService extends NotificationListenerService {
  public static final String ACTION_AUTO_REPLY_EVENT = AutoReplyBrain.ACTION_AUTO_REPLY_EVENT;
  private static final String PREFS_NAME = AutoReplyBrain.PREFS_NAME;
  private static final String CHANNEL_ID = "myraa_autoreply";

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

  public static volatile boolean listenerConnected;

  private final ExecutorService executor = Executors.newFixedThreadPool(3);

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
  public void onListenerConnected() {
    super.onListenerConnected();
    listenerConnected = true;
    try {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      boolean anyReply = prefs.getBoolean("whatsappAutoReplyEnabled", true) || AutoReplyBrain.isVoiceAutoReplyEnabled(prefs);
      if (anyReply && AutoReplyBrain.isBackgroundServiceEnabled(prefs)) {
        Intent fgIntent = new Intent(this, AutoReplyForegroundService.class);
        if (Build.VERSION.SDK_INT >= 26) {
          startForegroundService(fgIntent);
        } else {
          startService(fgIntent);
        }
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

  @Override
  public void onNotificationPosted(StatusBarNotification sbn) {
    if (sbn == null) return;
    final String pkg = sbn.getPackageName();
    if (!"com.whatsapp".equals(pkg) && !"com.whatsapp.w4b".equals(pkg)) return;

    final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    final boolean paused = AutoReplyBrain.isAutoReplyPaused(prefs);
    final boolean autoDetect = AutoReplyBrain.isAutoDetectEnabled(prefs);
    final boolean textActive = prefs.getBoolean("whatsappAutoReplyEnabled", true)
      && AutoReplyBrain.isNotificationReplyEnabled(prefs)
      && autoDetect
      && !paused;
    final boolean voiceActive = AutoReplyBrain.isVoiceAutoReplyEnabled(prefs)
      && autoDetect
      && !paused;
    final boolean captureActive = AutoReplyBrain.isIncomingCaptureEnabled(prefs);

    if (!textActive && !voiceActive && !captureActive) {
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
    if (isGroup && !allowGroups && !captureActive) return;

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

    final boolean allowedByFilter = AutoReplyBrain.isConversationAllowed(prefs, senderDisplay, conversationTitle);
    final boolean textEligibleForChat = textActive && (!isGroup || allowGroups) && allowedByFilter;
    final boolean voiceEligibleForChat = voiceActive && (!isGroup || allowGroups) && allowedByFilter;
    if (!textEligibleForChat && !voiceEligibleForChat && !captureActive) return;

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

    final AutoReplyBrain.ChatState state = AutoReplyBrain.acquireIncomingSlot(prefs, tagKey, senderKey, effectiveIncoming, payload.timestamp, false);
    if (state == null) return;

    final String sbnKey = sbn.getKey();

    try {
      executor.execute(() -> processIncomingMessage(
        prefs, state, pkg, sbnKey, senderDisplay, effectiveIncoming,
        payload.contextRoles, payload.contextTexts, payload.imageBase64, payload.imageMimeType,
        isGroup, hasImage, replyAction, autoSend, textEligibleForChat, voiceEligibleForChat));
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
      List<String> contextRoles,
      List<String> contextTexts,
      String imageBase64,
      String imageMimeType,
      boolean isGroup,
      boolean hasImage,
      Notification.Action replyAction,
      boolean autoSend,
      boolean textEligible,
      boolean voiceEligible) {
    boolean completed = false;
    try {
      if (contextRoles != null && !contextRoles.isEmpty()) {
        AutoReplyBrain.syncExternalContextTurns(prefs, sender, isGroup, contextRoles, contextTexts);
      }

      String incomingId = AutoReplyBrain.upsertIncomingMessage(
        this,
        prefs,
        null,
        pkg,
        sender,
        isGroup,
        incomingText,
        hasImage,
        textEligible ? "pending" : "none",
        voiceEligible ? "pending" : "none",
        null,
        null,
        null,
        null,
        0L,
        null
      );

      boolean textNow = textEligible
        && prefs.getBoolean("whatsappAutoReplyEnabled", true)
        && AutoReplyBrain.isNotificationReplyEnabled(prefs)
        && !AutoReplyBrain.isAutoReplyPaused(prefs);
      boolean voiceNow = voiceEligible
        && AutoReplyBrain.isVoiceAutoReplyEnabled(prefs)
        && !AutoReplyBrain.isAutoReplyPaused(prefs);

      if (!textNow && !voiceNow) {
        completed = true;
        return;
      }

      String sharedReplyText = null;

      // 1. Existing Text Auto-Reply flow — completely preserved
      if (textNow) {
        try {
          sharedReplyText = AutoReplyBrain.generateSmartReply(this, prefs, state, sender, incomingText, isGroup, imageBase64, imageMimeType);
          if (autoSend && replyAction != null && replyAction.getRemoteInputs() != null && replyAction.actionIntent != null) {
            try {
              Intent intent = new Intent();
              Bundle results = new Bundle();
              RemoteInput[] inputs = replyAction.getRemoteInputs();
              for (int i = 0; i < inputs.length; i++) {
                results.putCharSequence(inputs[i].getResultKey(), sharedReplyText);
              }
              RemoteInput.addResultsToIntent(inputs, intent, results);
              if (Build.VERSION.SDK_INT >= 28) {
                RemoteInput.setResultsSource(intent, RemoteInput.SOURCE_FREE_FORM_INPUT);
              }
              replyAction.actionIntent.send(this, 0, intent);
              try {
                cancelNotification(sbnKey);
              } catch (Exception ignored) {}
              AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, sharedReplyText, "sent", "Auto-sent via WhatsApp notification reply.");
              AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "sent", sharedReplyText, "Auto-sent text via WhatsApp notification.");
            } catch (PendingIntent.CanceledException sendError) {
              AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, sharedReplyText, "prepared", "WhatsApp inline reply expired; reply prepared for manual review.");
              AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", sharedReplyText, "Inline reply expired; text prepared.");
              if (!voiceNow) postPreparedNotification(sender, sharedReplyText, pkg);
            }
          } else {
            String reason = autoSend
              ? "WhatsApp did not expose an inline reply action for this notification; reply prepared for review."
              : "Auto-send is off; intelligent reply prepared for review.";
            AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, sharedReplyText, "prepared", reason);
            AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "prepared", sharedReplyText, reason);
            if (!voiceNow) postPreparedNotification(sender, sharedReplyText, pkg);
          }
          completed = true;
        } catch (Exception textError) {
          String msg = textError.getMessage() == null ? "Could not generate WhatsApp auto-reply." : textError.getMessage();
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "", "failed", msg);
          AutoReplyBrain.updateIncomingTextResult(this, prefs, incomingId, "failed", "", msg);
          if (!voiceNow) return;
        }
      }

      // 2. Independent AI Voice Auto-Reply flow (uses DARK MASK AI Gemini neural voice)
      if (voiceNow) {
        String selectedVoice = AutoReplyBrain.resolveVoiceReplyName(prefs);
        try {
          String speechSource = sharedReplyText;
          String sanitized = WhatsAppVoiceSynthesizer.sanitizeForNaturalSpeech(speechSource);
          if (sanitized.isEmpty()) {
            speechSource = AutoReplyBrain.generateSmartReply(this, prefs, state, sender, incomingText, isGroup, imageBase64, imageMimeType);
          }
          WhatsAppVoiceSynthesizer.Result audioResult = WhatsAppVoiceSynthesizer.synthesizeVoiceReply(
            this, prefs, null, speechSource, selectedVoice
          );

          boolean voiceAutoSend = AutoReplyBrain.isVoiceAutoReplyAutoSend(prefs);
          PowerManager pm = getSystemService(PowerManager.class);
          KeyguardManager km = getSystemService(KeyguardManager.class);
          boolean screenInteractive = pm == null || pm.isInteractive();
          boolean screenUnlocked = km == null || !km.isKeyguardLocked();
          boolean canOverlayLaunch = Settings.canDrawOverlays(this);

          if (voiceAutoSend && screenInteractive && screenUnlocked && canOverlayLaunch) {
            AutoReplyBrain.setPendingVoiceDispatch(new AutoReplyBrain.PendingVoiceDispatch(
              incomingId,
              sender,
              pkg,
              audioResult.fileName,
              audioResult.voiceName,
              audioResult.spokenText,
              System.currentTimeMillis() + 18000L
            ));
            try {
              Intent shareIntent = AutoReplyBrain.buildVoiceShareIntent(this, pkg, audioResult);
              startActivity(shareIntent);
              boolean accessibilityActive = WhatsAppDirectReplyService.serviceConnected
                || WhatsAppDirectReplyService.isAccessibilityEnabled(this);
              String engineTag = audioResult.fallbackUsed
                ? "Synthesized via local Android speech fallback (Gemini TTS quota busy)"
                : ("Real " + audioResult.voiceName + " AI voice");
              String statusNote = accessibilityActive
                ? engineTag + " opened in WhatsApp — Accessibility Send assist active."
                : engineTag + " opened in WhatsApp share sheet; select contact & tap Send.";
              AutoReplyBrain.updateIncomingVoiceResult(
                this, prefs, incomingId, "prepared", audioResult.spokenText, audioResult.voiceName,
                audioResult.fileName, audioResult.durationMs, statusNote
              );
              AutoReplyBrain.recordEvent(
                this, prefs, sender, incomingText,
                "[Voice · " + audioResult.voiceName + "] " + audioResult.spokenText,
                "prepared", statusNote
              );
              if (!accessibilityActive) {
                postVoicePreparedNotification(sender, audioResult.spokenText, pkg, audioResult);
              }
            } catch (Exception launchErr) {
              AutoReplyBrain.clearPendingVoiceDispatch();
              String fallbackNote = "AI voice audio ready (" + audioResult.voiceName + "). Android blocked auto-launch; tap Send AI Voice notification.";
              AutoReplyBrain.updateIncomingVoiceResult(
                this, prefs, incomingId, "prepared", audioResult.spokenText, audioResult.voiceName,
                audioResult.fileName, audioResult.durationMs, fallbackNote
              );
              AutoReplyBrain.recordEvent(
                this, prefs, sender, incomingText,
                "[Voice · " + audioResult.voiceName + "] " + audioResult.spokenText,
                "prepared", fallbackNote
              );
              postVoicePreparedNotification(sender, audioResult.spokenText, pkg, audioResult);
            }
          } else {
            String reason;
            if (!voiceAutoSend) {
              reason = "Voice Auto-Send is off — real " + audioResult.voiceName + " voice clip ready in notification & DARK MASK AI.";
            } else if (!screenInteractive || !screenUnlocked) {
              reason = "Screen is locked — WhatsApp prevents silent background audio sending; tap Send AI Voice notification or dispatch from DARK MASK AI.";
            } else {
              reason = "Enable Overlay permission for auto-launch while unlocked, or tap Send AI Voice notification to send real " + audioResult.voiceName + " audio.";
            }
            AutoReplyBrain.updateIncomingVoiceResult(
              this, prefs, incomingId, "prepared", audioResult.spokenText, audioResult.voiceName,
              audioResult.fileName, audioResult.durationMs, reason
            );
            AutoReplyBrain.recordEvent(
              this, prefs, sender, incomingText,
              "[Voice · " + audioResult.voiceName + "] " + audioResult.spokenText,
              "prepared", reason
            );
            postVoicePreparedNotification(sender, audioResult.spokenText, pkg, audioResult);
          }
          completed = true;
        } catch (Exception voiceError) {
          String msg = voiceError.getMessage() == null ? "Could not generate AI voice reply." : voiceError.getMessage();
          AutoReplyBrain.updateIncomingVoiceResult(this, prefs, incomingId, "failed", "", selectedVoice, "", 0L, msg);
          AutoReplyBrain.recordEvent(this, prefs, sender, incomingText, "[Voice · " + selectedVoice + " Failed]", "failed", msg);
        }
      }
    } finally {
      if (completed) {
        AutoReplyBrain.releaseInFlight(state);
      } else {
        AutoReplyBrain.rollbackAndReleaseInFlight(state);
      }
    }
  }

  private void postPreparedNotification(String sender, String reply, String whatsappPkg) {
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

      Notification notification = new Notification.Builder(this, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_email)
        .setContentTitle("DARK MASK AI reply ready for " + sender)
        .setContentText(reply)
        .setStyle(new Notification.BigTextStyle().bigText(reply))
        .setContentIntent(contentIntent)
        .setAutoCancel(true)
        .addAction(new Notification.Action.Builder(null, "Open WhatsApp", waIntent).build())
        .build();
      manager.notify((int) (System.currentTimeMillis() % 100000L) + 1000, notification);
    } catch (Exception ignored) {}
  }

  private void postVoicePreparedNotification(String sender, String spokenText, String whatsappPkg, WhatsAppVoiceSynthesizer.Result audioResult) {
    try {
      NotificationManager manager = getSystemService(NotificationManager.class);
      if (manager == null) return;
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "DARK MASK AI WhatsApp Replies", NotificationManager.IMPORTANCE_DEFAULT));

      Intent openApp = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      PendingIntent contentIntent = PendingIntent.getActivity(this, (int) ((System.currentTimeMillis() + 2) & 0x7fffffff), openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Intent shareIntent = AutoReplyBrain.buildVoiceShareIntent(this, whatsappPkg, audioResult);
      PendingIntent sendVoiceIntent = PendingIntent.getActivity(this, (int) ((System.currentTimeMillis() + 3) & 0x7fffffff), shareIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Intent openWa = getPackageManager().getLaunchIntentForPackage(whatsappPkg);
      if (openWa == null) openWa = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/"));
      openWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      PendingIntent waIntent = PendingIntent.getActivity(this, (int) ((System.currentTimeMillis() + 4) & 0x7fffffff), openWa, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      String title = "AI Voice Ready (" + audioResult.voiceName + ") · " + sender;
      Notification notification = new Notification.Builder(this, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_btn_speak_now)
        .setContentTitle(title)
        .setContentText(spokenText)
        .setStyle(new Notification.BigTextStyle().bigText(spokenText))
        .setContentIntent(contentIntent)
        .setAutoCancel(true)
        .addAction(new Notification.Action.Builder(null, "Send AI Voice", sendVoiceIntent).build())
        .addAction(new Notification.Action.Builder(null, "Open WhatsApp", waIntent).build())
        .build();
      manager.notify((int) ((System.currentTimeMillis() % 100000L) + 2000), notification);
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
      int firstIndex = Math.max(0, messages.length - 4);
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
        for (int i = startIndex; i < messages.length && collected < 4; i++) {
          Parcelable item = messages[i];
          if (!(item instanceof Bundle)) continue;
          Bundle msgBundle = (Bundle) item;
          if (isMessageFromSelf(msgBundle, selfName)) continue;

          if (imageBase64 == null) {
            String dataUriType = readCharSeq(msgBundle.getCharSequence("type")).toLowerCase(Locale.ROOT);
            Object uriObj = msgBundle.get("uri");
            Uri mediaUri = null;
            if (uriObj instanceof Uri) mediaUri = (Uri) uriObj;
            else if (uriObj instanceof String && !((String) uriObj).isEmpty()) mediaUri = Uri.parse((String) uriObj);
            if (mediaUri != null && (dataUriType.isEmpty() || dataUriType.startsWith("image/"))) {
              String b64 = decodeBitmapUriToBase64(context, mediaUri);
              if (b64 != null) {
                imageBase64 = b64;
                if (dataUriType.startsWith("image/")) imageMimeType = "image/jpeg";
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
        if (merged.length() > 0 || imageBase64 != null) {
          String finalText = merged.length() > 0 ? merged.toString() : "[Photo attached in chat]";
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
    String bigText = readCharSeq(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    if (!bigText.isEmpty() || imageBase64 != null) {
      String textVal = !bigText.isEmpty() ? bigText : "[Photo attached in chat]";
      return new IncomingPayload(textVal, fallbackWhen, false, null, null, imageBase64, imageMimeType);
    }
    String plain = readCharSeq(extras.getCharSequence(Notification.EXTRA_TEXT));
    if (!plain.isEmpty()) return new IncomingPayload(plain, fallbackWhen, false, null, null, null, null);
    return null;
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
    try {
      if (w > maxDim || h > maxDim) {
        float scale = Math.min((float) maxDim / (float) w, (float) maxDim / (float) h);
        int nw = Math.max(1, Math.round(w * scale));
        int nh = Math.max(1, Math.round(h * scale));
        target = Bitmap.createScaledBitmap(bmp, nw, nh, true);
        createdScaled = target != bmp;
      }
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      target.compress(Bitmap.CompressFormat.JPEG, 80, baos);
      byte[] bytes = baos.toByteArray();
      if (bytes.length == 0 || bytes.length > 420 * 1024) return null;
      return Base64.encodeToString(bytes, Base64.NO_WRAP);
    } catch (Exception ignored) {
      return null;
    } finally {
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
    notifyStateChanged();
    executor.shutdownNow();
    super.onDestroy();
  }
}
