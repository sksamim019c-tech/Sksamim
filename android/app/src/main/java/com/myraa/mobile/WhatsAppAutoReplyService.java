package com.myraa.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Parcelable;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Authorized WhatsApp notification listener for intelligent AI replies.
 * Never reads or processes notifications unless the user explicitly enables
 * WhatsApp Auto-Reply and grants Android Notification Access.
 */
public final class WhatsAppAutoReplyService extends NotificationListenerService {
  public static final String ACTION_AUTO_REPLY_EVENT = "com.myraa.mobile.WHATSAPP_AUTO_REPLY";
  private static final String PREFS_NAME = "myraa.mobile.v1";
  private static final String CHANNEL_ID = "myraa_autoreply";
  private static final long SENDER_COOLDOWN_MS = 2500L;

  private final ExecutorService executor = Executors.newFixedThreadPool(2);
  private final GeminiAccess gemini = new GeminiAccess();
  private final Map<String, Long> recentSenders = new ConcurrentHashMap<>();
  private final Map<String, Long> seenFingerprints = new ConcurrentHashMap<>();
  private final Map<String, List<JSONObject>> senderContext = new ConcurrentHashMap<>();

  public static boolean isNotificationAccessEnabled(Context context) {
    if (context == null) return false;
    try {
      String flat = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
      if (flat == null || flat.isEmpty()) return false;
      String component = new ComponentName(context, WhatsAppAutoReplyService.class).flattenToString();
      return flat.contains(component) || flat.contains(context.getPackageName() + "/" + WhatsAppAutoReplyService.class.getName());
    } catch (Exception ignored) {
      return false;
    }
  }

  @Override
  public void onNotificationPosted(StatusBarNotification sbn) {
    if (sbn == null) return;
    final String pkg = sbn.getPackageName();
    if (!"com.whatsapp".equals(pkg) && !"com.whatsapp.w4b".equals(pkg)) return;

    final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    // Strict authorization guard: never access private notifications unless explicitly enabled.
    if (!prefs.getBoolean("whatsappAutoReplyEnabled", false)) return;

    final Notification notification = sbn.getNotification();
    if (notification == null) return;
    if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
    if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

    final Bundle extras = notification.extras;
    if (extras == null) return;

    final boolean isGroup = extras.getBoolean("android.isGroupConversation", false);
    final boolean allowGroups = prefs.getBoolean("whatsappAutoReplyGroups", false);
    if (isGroup && !allowGroups) return;

    final String senderRaw = readCharSeq(extras.getCharSequence(Notification.EXTRA_TITLE));
    final String textRaw = extractIncomingText(extras);
    if (senderRaw.isEmpty() || textRaw.isEmpty()) return;
    if (isSystemStatusMessage(senderRaw, textRaw)) return;

    final String fingerprint = sbn.getKey() + "|" + senderRaw + "|" + textRaw;
    final long now = System.currentTimeMillis();
    final Long lastSeen = seenFingerprints.get(fingerprint);
    if (lastSeen != null && (now - lastSeen) < 60000L) return;
    pruneOldEntries(seenFingerprints, now, 60000L);
    seenFingerprints.put(fingerprint, now);

    final String senderKey = senderRaw.toLowerCase(Locale.ROOT).trim();
    final Long lastReplyTime = recentSenders.get(senderKey);
    if (lastReplyTime != null && (now - lastReplyTime) < SENDER_COOLDOWN_MS) return;
    pruneOldEntries(recentSenders, now, 300000L);
    recentSenders.put(senderKey, now);

    final Notification.Action replyAction = findReplyAction(notification);
    final boolean autoSend = prefs.getBoolean("whatsappAutoSend", true);
    final String sbnKey = sbn.getKey();

    executor.execute(() -> processIncomingMessage(prefs, pkg, sbnKey, senderRaw, textRaw, isGroup, replyAction, autoSend));
  }

  private void processIncomingMessage(
      SharedPreferences prefs,
      String pkg,
      String sbnKey,
      String sender,
      String incomingText,
      boolean isGroup,
      Notification.Action replyAction,
      boolean autoSend) {
    try {
      // Re-verify authorization right before network call.
      if (!prefs.getBoolean("whatsappAutoReplyEnabled", false)) return;
      String key = KeyVault.readKey(prefs);
      if (key.isEmpty()) {
        recordEvent(prefs, sender, incomingText, "", "failed", "Add a Gemini API key in MYRAA Settings for WhatsApp auto-reply.");
        return;
      }

      String preferredLanguage = prefs.getString("language", "hi-IN");
      String speakingStyle = prefs.getString("speakingStyle", "anime");
      String proactivity = prefs.getString("proactivity", "balanced");
      String bgModel = prefs.getString("backgroundModel", "auto");
      String primaryModel = "auto".equals(bgModel) ? prefs.getString("model", "gemini-3.5-flash-lite") : bgModel;
      boolean fallbackAllowed = prefs.getBoolean("fallbackAllowed", true);
      List<String> candidates = GeminiAccess.buildCandidateModels(primaryModel, fallbackAllowed, true);
      String detectedLang = GeminiAccess.detectIncomingLanguage(incomingText, preferredLanguage);
      String strictTurnLanguageRule;
      if ("bn".equals(detectedLang)) {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (BENGALI): Reply ONLY in Bengali written using English letters (Bengali transliteration, e.g. 'Ami ekhon busy achi, pore kotha bolchi'). NEVER reply in Hindi!";
      } else if ("en".equals(detectedLang)) {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ENGLISH): Reply ONLY in clear, natural English.";
      } else {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINDI / HINGLISH): Reply ONLY in natural Hindi written using English letters (Hinglish).";
      }

      String systemInstruction = "You are Sefa AI replying concisely and naturally on behalf of the user to an incoming WhatsApp message."
        + GeminiAccess.buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity)
        + "\n" + strictTurnLanguageRule
        + "\nWHATSAPP AUTO-REPLY RULES:"
        + "\n- Read the incoming message carefully (even with typos, slang, or short fragments) and write ONE natural, human-like, ready-to-send reply."
        + "\n- Match the message's length: casual greeting -> 1 short natural sentence; specific question -> direct 1-2 sentence answer."
        + "\n- If someone asks who you are / who is replying, answer naturally: \"Main Sefa AI hoon. Aapki personal AI assistant.\" (or the equivalent in their active language)."
        + "\n- Do not include quotation marks, prefixes like 'MYRAA:' or 'Sefa AI:', or markdown formatting."
        + "\n- Do not invent personal promises, meetings, payments, or unknown facts; if confirmation is needed, politely say the user will reply shortly.";

      String senderKey = sender.toLowerCase(Locale.ROOT).trim();
      List<JSONObject> history = senderContext.get(senderKey);
      if (history == null) {
        history = new ArrayList<>();
        senderContext.put(senderKey, history);
      }

      JSONArray contents = new JSONArray();
      synchronized (history) {
        for (int i = Math.max(0, history.size() - 6); i < history.size(); i++) {
          contents.put(history.get(i));
        }
      }
      String promptText = (isGroup ? "[WhatsApp Group: " : "[WhatsApp Contact: ") + sender + "]\nMessage: " + incomingText;
      contents.put(new JSONObject()
        .put("role", "user")
        .put("parts", new JSONArray().put(new JSONObject().put("text", promptText))));

      String reply = gemini.generateReply(key, candidates, systemInstruction, contents, 256, null);

      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", incomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
        while (history.size() > 8) history.remove(0);
      }

      if (autoSend && replyAction != null && replyAction.getRemoteInputs() != null && replyAction.actionIntent != null) {
        try {
          Intent intent = new Intent();
          Bundle results = new Bundle();
          RemoteInput[] inputs = replyAction.getRemoteInputs();
          for (int i = 0; i < inputs.length; i++) {
            results.putCharSequence(inputs[i].getResultKey(), reply);
          }
          RemoteInput.addResultsToIntent(inputs, intent, results);
          replyAction.actionIntent.send(this, 0, intent);
          try {
            cancelNotification(sbnKey);
          } catch (Exception ignored) {}
          recordEvent(prefs, sender, incomingText, reply, "sent", "Auto-sent via WhatsApp notification reply.");
          return;
        } catch (PendingIntent.CanceledException sendError) {
          recordEvent(prefs, sender, incomingText, reply, "prepared", "WhatsApp inline reply expired; reply prepared for manual review.");
          postPreparedNotification(sender, reply, pkg);
          return;
        }
      }

      String reason = autoSend
        ? "WhatsApp did not expose an inline reply action for this notification; reply prepared for review."
        : "Auto-send is off; intelligent reply prepared for review.";
      recordEvent(prefs, sender, incomingText, reply, "prepared", reason);
      postPreparedNotification(sender, reply, pkg);
    } catch (Exception error) {
      String msg = error.getMessage() == null ? "Could not generate WhatsApp auto-reply." : error.getMessage();
      recordEvent(prefs, sender, incomingText, "", "failed", msg);
    }
  }

  private void postPreparedNotification(String sender, String reply, String whatsappPkg) {
    try {
      NotificationManager manager = getSystemService(NotificationManager.class);
      if (manager == null) return;
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "MYRAA WhatsApp Replies", NotificationManager.IMPORTANCE_DEFAULT));
      Intent openApp = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      PendingIntent contentIntent = PendingIntent.getActivity(this, (int) (System.currentTimeMillis() & 0x7fffffff), openApp, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Intent openWa = getPackageManager().getLaunchIntentForPackage(whatsappPkg);
      if (openWa == null) openWa = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/"));
      openWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      PendingIntent waIntent = PendingIntent.getActivity(this, (int) ((System.currentTimeMillis() + 1) & 0x7fffffff), openWa, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

      Notification notification = new Notification.Builder(this, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_email)
        .setContentTitle("MYRAA reply ready for " + sender)
        .setContentText(reply)
        .setStyle(new Notification.BigTextStyle().bigText(reply))
        .setContentIntent(contentIntent)
        .setAutoCancel(true)
        .addAction(new Notification.Action.Builder(null, "Open WhatsApp", waIntent).build())
        .build();
      manager.notify((int) (System.currentTimeMillis() % 100000L) + 1000, notification);
    } catch (Exception ignored) {}
  }

  private void recordEvent(SharedPreferences prefs, String sender, String incoming, String reply, String status, String note) {
    try {
      JSONArray current = new JSONArray(prefs.getString("whatsapp_autoreply_log", "[]"));
      JSONArray next = new JSONArray();
      JSONObject entry = new JSONObject()
        .put("id", String.valueOf(System.currentTimeMillis()))
        .put("at", System.currentTimeMillis())
        .put("sender", sender)
        .put("incoming", truncate(incoming, 140))
        .put("reply", truncate(reply, 240))
        .put("status", status)
        .put("note", note);
      next.put(entry);
      for (int i = 0; i < Math.min(current.length(), 19); i++) {
        next.put(current.getJSONObject(i));
      }
      prefs.edit().putString("whatsapp_autoreply_log", next.toString()).apply();

      Intent eventIntent = new Intent(ACTION_AUTO_REPLY_EVENT).setPackage(getPackageName());
      eventIntent.putExtra("entry", entry.toString());
      sendBroadcast(eventIntent);
    } catch (Exception ignored) {}
  }

  private static Notification.Action findReplyAction(Notification notification) {
    if (notification.actions != null) {
      for (int i = 0; i < notification.actions.length; i++) {
        Notification.Action action = notification.actions[i];
        if (action != null && action.getRemoteInputs() != null && action.getRemoteInputs().length > 0 && action.actionIntent != null) {
          return action;
        }
      }
    }
    List<Notification.Action> wearableActions = new Notification.WearableExtender(notification).getActions();
    if (wearableActions != null) {
      for (int i = 0; i < wearableActions.size(); i++) {
        Notification.Action action = wearableActions.get(i);
        if (action != null && action.getRemoteInputs() != null && action.getRemoteInputs().length > 0 && action.actionIntent != null) {
          return action;
        }
      }
    }
    return null;
  }

  private static String extractIncomingText(Bundle extras) {
    Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
    if (messages != null && messages.length > 0) {
      Parcelable last = messages[messages.length - 1];
      if (last instanceof Bundle) {
        String text = readCharSeq(((Bundle) last).getCharSequence("text"));
        if (!text.isEmpty()) return text;
      }
    }
    String bigText = readCharSeq(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    if (!bigText.isEmpty()) return bigText;
    return readCharSeq(extras.getCharSequence(Notification.EXTRA_TEXT));
  }

  private static boolean isSystemStatusMessage(String sender, String text) {
    String lowerSender = sender.toLowerCase(Locale.ROOT);
    String lowerText = text.toLowerCase(Locale.ROOT);
    if (lowerSender.equals("whatsapp") || lowerSender.equals("whatsapp business")) return true;
    if (lowerText.contains("checking for new messages") || lowerText.contains("new messages") && lowerText.matches(".*\\d+\\s+new\\s+messages.*")) return true;
    if (lowerText.contains("whatsapp web") || lowerText.contains("backup in progress") || lowerText.contains("missed voice call") || lowerText.contains("missed video call") || lowerText.contains("incoming voice call") || lowerText.contains("incoming video call")) return true;
    return false;
  }

  private static String readCharSeq(CharSequence cs) {
    return cs == null ? "" : cs.toString().trim();
  }

  private static String truncate(String s, int max) {
    if (s == null) return "";
    return s.length() <= max ? s : s.substring(0, max - 1) + "…";
  }

  private static void pruneOldEntries(Map<String, Long> map, long now, long ttlMs) {
    if (map.size() < 64) return;
    for (Map.Entry<String, Long> entry : map.entrySet()) {
      if ((now - entry.getValue()) > ttlMs) map.remove(entry.getKey());
    }
  }

  @Override
  public void onDestroy() {
    executor.shutdownNow();
    super.onDestroy();
  }
}
