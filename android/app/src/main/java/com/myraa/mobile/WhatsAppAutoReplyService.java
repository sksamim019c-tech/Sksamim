package com.myraa.mobile;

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
import android.net.Uri;
import android.os.Build;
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
  private static final long SENDER_COOLDOWN_MS = 3500L;
  private static final long DUPLICATE_TEXT_WINDOW_MS = 45000L;
  private static final long ECHO_WINDOW_MS = 90000L;

  private static final class ChatState {
    boolean inFlight;
    long lastMsgTimestamp;
    long lastHandledAt;
    long lastRepliedAt;
    String lastIncomingNormalized = "";
    String lastSentReplyNormalized = "";
    String lastDetectedLang = "";
    final List<String> recentReplies = new ArrayList<>();
  }

  private static final class IncomingPayload {
    final String text;
    final long timestamp;
    final boolean fromSelf;
    IncomingPayload(String text, long timestamp, boolean fromSelf) {
      this.text = text;
      this.timestamp = timestamp;
      this.fromSelf = fromSelf;
    }
  }

  // Serialized single executor + synchronized dedup lock prevents multi-reply races per message.
  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final GeminiAccess gemini = new GeminiAccess();
  private final Object dedupLock = new Object();
  private final Map<String, ChatState> chatStates = new ConcurrentHashMap<>();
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

    final Notification.Action replyAction = findReplyAction(notification);
    // Bundled summary notifications without an inline reply action should never spawn duplicate replies.
    if (replyAction == null && extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT) != null) return;

    final String rawTitle = readCharSeq(extras.getCharSequence(Notification.EXTRA_TITLE));
    final String conversationTitle = readCharSeq(extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));
    final String senderDisplay = canonicalSenderName(isGroup && !conversationTitle.isEmpty() ? conversationTitle : rawTitle);
    if (senderDisplay.isEmpty()) return;

    final IncomingPayload payload = extractIncomingPayload(extras, notification.when);
    if (payload == null || payload.fromSelf || payload.text.isEmpty()) return;
    if (isSystemStatusMessage(senderDisplay, payload.text)) return;

    final String senderKey = senderDisplay.toLowerCase(Locale.ROOT);
    final String tagKey = (sbn.getTag() != null && !sbn.getTag().trim().isEmpty())
      ? pkg + "|" + sbn.getTag().trim().toLowerCase(Locale.ROOT)
      : pkg + "|" + senderKey;
    final String normalizedIncoming = normalizeForDedup(payload.text);
    final long now = System.currentTimeMillis();

    final ChatState state;
    synchronized (dedupLock) {
      state = resolveSharedChatState(tagKey, pkg + "|" + senderKey);
      if (state.inFlight) return;
      // Ignore our own reply if WhatsApp reflects it back in MessagingStyle updates.
      if (!state.lastSentReplyNormalized.isEmpty()
          && normalizedIncoming.equals(state.lastSentReplyNormalized)
          && (now - state.lastRepliedAt) < ECHO_WINDOW_MS) {
        return;
      }
      // Ignore Android notification re-posts/updates carrying the same or older message timestamp.
      if (payload.timestamp > 0 && state.lastMsgTimestamp > 0 && payload.timestamp <= state.lastMsgTimestamp) {
        return;
      }
      // Ignore identical incoming text posted within 45 seconds across tag/title changes.
      if (normalizedIncoming.equals(state.lastIncomingNormalized)
          && (now - state.lastHandledAt) < DUPLICATE_TEXT_WINDOW_MS) {
        return;
      }
      if ((now - state.lastRepliedAt) < SENDER_COOLDOWN_MS) return;

      state.inFlight = true;
      if (payload.timestamp > 0) state.lastMsgTimestamp = payload.timestamp;
      state.lastIncomingNormalized = normalizedIncoming;
      state.lastHandledAt = now;
    }

    final boolean autoSend = prefs.getBoolean("whatsappAutoSend", true);
    final String sbnKey = sbn.getKey();

    executor.execute(() -> processIncomingMessage(prefs, state, pkg, sbnKey, senderDisplay, payload.text, isGroup, replyAction, autoSend));
  }

  private ChatState resolveSharedChatState(String tagKey, String senderKey) {
    ChatState byTag = chatStates.get(tagKey);
    ChatState bySender = chatStates.get(senderKey);
    ChatState resolved = byTag != null ? byTag : (bySender != null ? bySender : new ChatState());
    chatStates.put(tagKey, resolved);
    chatStates.put(senderKey, resolved);
    if (chatStates.size() > 160) chatStates.clear();
    return resolved;
  }

  private void processIncomingMessage(
      SharedPreferences prefs,
      ChatState state,
      String pkg,
      String sbnKey,
      String sender,
      String incomingText,
      boolean isGroup,
      Notification.Action replyAction,
      boolean autoSend) {
    try {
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

      String detectedLang;
      if (GeminiAccess.hasClearLanguageSignal(incomingText)) {
        detectedLang = GeminiAccess.detectIncomingLanguage(incomingText, preferredLanguage);
      } else if (!state.lastDetectedLang.isEmpty()) {
        detectedLang = state.lastDetectedLang;
      } else {
        detectedLang = GeminiAccess.detectIncomingLanguage(incomingText, preferredLanguage);
      }
      state.lastDetectedLang = detectedLang;

      String strictTurnLanguageRule;
      if ("bn".equals(detectedLang)) {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (BENGALI): Reply ONLY in natural Bengali written using English letters (Romanized Bengali transliteration, e.g. 'Ami bhalo achi, tumi?'). NEVER reply in Hindi!";
      } else if ("hi_script".equals(detectedLang)) {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINDI): Reply ONLY in natural Hindi using Devanagari script (हिन्दी).";
      } else if ("en".equals(detectedLang)) {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ENGLISH): Reply ONLY in clear, natural English.";
      } else {
        strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINGLISH): Reply ONLY in natural Hinglish (Hindi written in English letters). NEVER switch to Bengali or Devanagari.";
      }

      int incomingWords = GeminiAccess.countWords(incomingText);
      String lengthRule;
      if (incomingWords <= 3) {
        lengthRule = "STRICT LENGTH: Incoming message has only " + incomingWords + " word(s). Reply in 1 very short natural line of 1 to 6 words MAX. Do NOT write multiple sentences or ask extra filler questions.";
      } else if (incomingWords <= 10) {
        lengthRule = "STRICT LENGTH: Incoming message is short (" + incomingWords + " words). Reply in 1 short, direct sentence (max ~14 words).";
      } else {
        lengthRule = "STRICT LENGTH: Reply naturally and concisely in 1 to 2 short sentences answering only what is relevant.";
      }

      StringBuilder recentAvoid = new StringBuilder();
      synchronized (state) {
        if (!state.recentReplies.isEmpty()) {
          recentAvoid.append("\nDO NOT REPEAT these recent phrases/questions you already sent: ");
          for (int i = 0; i < state.recentReplies.size(); i++) {
            if (i > 0) recentAvoid.append(" | ");
            recentAvoid.append('"').append(state.recentReplies.get(i)).append('"');
          }
        }
      }

      String systemInstruction = "You are Sefa AI replying naturally on WhatsApp."
        + GeminiAccess.buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity)
        + "\n" + strictTurnLanguageRule
        + "\n" + lengthRule
        + recentAvoid.toString()
        + "\nWHATSAPP AUTO-REPLY RULES:"
        + "\n- Read the incoming message carefully (including slang, jokes, teasing, typos, or 1-word pings) and reply naturally to THAT exact message."
        + "\n- NEVER invent excuses like 'thoda busy tha', and NEVER repeat filler like 'Batao kya chal raha hai?' or 'Sob thikthak?'."
        + "\n- Whenever someone asks who you are / who is replying, reply naturally: \"Main Sefa AI hoon.\" (matching the active language)."
        + "\n- Output ONLY the final reply text: no quotes, no 'MYRAA:' or 'Sefa AI:' prefix, no markdown."
        + "\n- Do not invent meetings, promises, payments, or facts you do not know.";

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

      int maxTokens = incomingWords <= 3 ? 96 : 192;
      String reply = cleanOutgoingReply(gemini.generateReply(key, candidates, systemInstruction, contents, maxTokens, null));

      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", incomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
        while (history.size() > 8) history.remove(0);
      }

      synchronized (dedupLock) {
        state.lastSentReplyNormalized = normalizeForDedup(reply);
        state.lastRepliedAt = System.currentTimeMillis();
      }
      synchronized (state) {
        state.recentReplies.add(reply);
        while (state.recentReplies.size() > 4) state.recentReplies.remove(0);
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
    } finally {
      synchronized (dedupLock) {
        state.inFlight = false;
      }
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

  private static IncomingPayload extractIncomingPayload(Bundle extras, long fallbackWhen) {
    String selfName = readCharSeq(extras.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME)).toLowerCase(Locale.ROOT);
    Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
    if (messages != null && messages.length > 0) {
      Parcelable last = messages[messages.length - 1];
      if (last instanceof Bundle) {
        Bundle msgBundle = (Bundle) last;
        String text = readCharSeq(msgBundle.getCharSequence("text"));
        long time = msgBundle.getLong("time", fallbackWhen);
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
        boolean fromSelf = !msgSender.isEmpty() && (
          msgSender.equals("you")
          || msgSender.equals("me")
          || (!selfName.isEmpty() && msgSender.equals(selfName))
        );
        if (!text.isEmpty()) {
          return new IncomingPayload(text, time > 0 ? time : fallbackWhen, fromSelf);
        }
      }
    }
    String bigText = readCharSeq(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    if (!bigText.isEmpty()) return new IncomingPayload(bigText, fallbackWhen, false);
    String plain = readCharSeq(extras.getCharSequence(Notification.EXTRA_TEXT));
    if (!plain.isEmpty()) return new IncomingPayload(plain, fallbackWhen, false);
    return null;
  }

  private static String canonicalSenderName(String raw) {
    if (raw == null) return "";
    String clean = raw.trim();
    // Strip WhatsApp notification unread counters appended in title like "Sk Samim (2 messages)"
    clean = clean.replaceFirst("\\s*\\(\\d+\\s+(?:new\\s+)?messages?\\)$", "").trim();
    return clean;
  }

  private static String normalizeForDedup(String text) {
    return text == null ? "" : text.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
  }

  private static String cleanOutgoingReply(String raw) {
    if (raw == null) return "";
    String out = raw.trim();
    out = out.replaceFirst("^(?:MYRAA|Sefa AI|Reply)\\s*:\\s*", "");
    if (out.length() >= 2 && ((out.startsWith("\"") && out.endsWith("\"")) || (out.startsWith("'") && out.endsWith("'")))) {
      out = out.substring(1, out.length() - 1).trim();
    }
    return out;
  }

  private static boolean isSystemStatusMessage(String sender, String text) {
    String lowerSender = sender.toLowerCase(Locale.ROOT);
    String lowerText = text.toLowerCase(Locale.ROOT);
    if (lowerSender.equals("whatsapp") || lowerSender.equals("whatsapp business")) return true;
    if (lowerSender.matches("^\\d+\\s+(?:new\\s+)?messages?.*")) return true;
    if (lowerText.contains("checking for new messages") || lowerText.matches(".*\\d+\\s+new\\s+messages.*")) return true;
    if (lowerText.contains("waiting for this message") || lowerText.contains("this message was deleted")) return true;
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

  @Override
  public void onDestroy() {
    executor.shutdownNow();
    super.onDestroy();
  }
}
