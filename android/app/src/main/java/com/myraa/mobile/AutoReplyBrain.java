package com.myraa.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/**
 * Unified AI conversation brain, deduplication store, and verified media/search resolver
 * shared across both NotificationListenerService and WhatsAppDirectReplyService.
 */
public final class AutoReplyBrain {
  public static final String PREFS_NAME = "myraa.mobile.v1";
  public static final String ACTION_AUTO_REPLY_EVENT = "com.myraa.mobile.WHATSAPP_AUTO_REPLY";
  public static final String KEY_PAUSED_UNTIL = "whatsappAutoReplyPausedUntil";
  public static final String KEY_RULE_MODE = "whatsappAutoReplyRuleMode";
  public static final String KEY_SELECTED_CONTACTS = "whatsappAutoReplyContacts";
  public static final String KEY_NOTIFICATION_REPLY_ENABLED = "whatsappNotificationReplyEnabled";
  public static final String KEY_AUTO_DETECT_ENABLED = "whatsappAutoDetectEnabled";
  public static final String KEY_DUPLICATE_PROTECTION_ENABLED = "whatsappDuplicateProtectionEnabled";
  public static final String KEY_BACKGROUND_SERVICE_ENABLED = "whatsappBackgroundServiceEnabled";

  private static final long SENDER_COOLDOWN_MS = 3200L;
  private static final long RELAXED_COOLDOWN_MS = 1200L;
  private static final long DUPLICATE_TEXT_WINDOW_MS = 45000L;
  private static final long ECHO_WINDOW_MS = 90000L;

  public static final class ChatState {
    boolean inFlight;
    long lastMsgTimestamp;
    long lastHandledAt;
    long lastRepliedAt;
    String lastIncomingNormalized = "";
    String lastSentReplyNormalized = "";
    String lastDetectedLang = "";
    long prevMsgTimestamp;
    long prevHandledAt;
    String prevIncomingNormalized = "";
    String prevDetectedLang = "";
    final List<String> recentReplies = new ArrayList<>();
  }

  private static final GeminiAccess GEMINI = new GeminiAccess();
  private static final Object DEDUP_LOCK = new Object();
  private static final Map<String, ChatState> CHAT_STATES = new ConcurrentHashMap<>();
  private static final Map<String, List<JSONObject>> SENDER_CONTEXT = new ConcurrentHashMap<>();
  private static final Pattern YT_VIDEO_ID_PATTERN = Pattern.compile("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"");

  private AutoReplyBrain() {}

  public static boolean isNotificationReplyEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_NOTIFICATION_REPLY_ENABLED, true);
  }

  public static boolean isAutoDetectEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_AUTO_DETECT_ENABLED, true);
  }

  public static boolean isDuplicateProtectionEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_DUPLICATE_PROTECTION_ENABLED, true);
  }

  public static boolean isBackgroundServiceEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_BACKGROUND_SERVICE_ENABLED, true);
  }

  public static long getPausedUntil(SharedPreferences prefs) {
    if (prefs == null) return 0L;
    long pausedUntil = prefs.getLong(KEY_PAUSED_UNTIL, 0L);
    if (pausedUntil > 0L && System.currentTimeMillis() >= pausedUntil) {
      prefs.edit().putLong(KEY_PAUSED_UNTIL, 0L).apply();
      return 0L;
    }
    return pausedUntil;
  }

  public static boolean isAutoReplyPaused(SharedPreferences prefs) {
    return getPausedUntil(prefs) != 0L;
  }

  public static String getConversationRuleMode(SharedPreferences prefs) {
    if (prefs == null) return "all";
    String mode = prefs.getString(KEY_RULE_MODE, "all");
    if ("only_selected".equals(mode) || "except_selected".equals(mode)) {
      return mode;
    }
    return "all";
  }

  public static List<String> parseSelectedContacts(SharedPreferences prefs) {
    List<String> list = new ArrayList<>();
    if (prefs == null) return list;
    String raw = prefs.getString(KEY_SELECTED_CONTACTS, "[]");
    if (raw == null || raw.trim().isEmpty()) return list;
    try {
      JSONArray arr = new JSONArray(raw);
      for (int i = 0; i < arr.length(); i++) {
        String item = normalizeForDedup(arr.optString(i, ""));
        if (!item.isEmpty() && !list.contains(item)) list.add(item);
      }
      return list;
    } catch (Exception ignored) {
      String[] parts = raw.split("[,\\n]+");
      for (String part : parts) {
        String item = normalizeForDedup(part);
        if (!item.isEmpty() && !list.contains(item)) list.add(item);
      }
      return list;
    }
  }

  public static boolean isConversationAllowed(SharedPreferences prefs, String primaryName, String secondaryName) {
    String mode = getConversationRuleMode(prefs);
    if ("all".equals(mode)) return true;
    List<String> selected = parseSelectedContacts(prefs);
    if ("only_selected".equals(mode) && selected.isEmpty()) return false;
    if ("except_selected".equals(mode) && selected.isEmpty()) return true;

    String pNorm = normalizeForDedup(primaryName);
    String sNorm = normalizeForDedup(secondaryName);
    boolean matched = false;
    for (int i = 0; i < selected.size(); i++) {
      String rule = selected.get(i);
      if (rule.isEmpty()) continue;
      if (!pNorm.isEmpty() && (pNorm.equals(rule) || (rule.length() >= 2 && (pNorm.contains(rule) || rule.contains(pNorm))))) {
        matched = true;
        break;
      }
      if (!sNorm.isEmpty() && (sNorm.equals(rule) || (rule.length() >= 2 && (sNorm.contains(rule) || rule.contains(sNorm))))) {
        matched = true;
        break;
      }
    }
    return "only_selected".equals(mode) ? matched : !matched;
  }

  public static ChatState acquireIncomingSlot(
      String primaryKey,
      String secondaryKey,
      String incomingText,
      long msgTimestamp) {
    return acquireIncomingSlot(null, primaryKey, secondaryKey, incomingText, msgTimestamp, false);
  }

  public static ChatState acquireIncomingSlot(
      String primaryKey,
      String secondaryKey,
      String incomingText,
      long msgTimestamp,
      boolean confirmedNewTurn) {
    return acquireIncomingSlot(null, primaryKey, secondaryKey, incomingText, msgTimestamp, confirmedNewTurn);
  }

  public static ChatState acquireIncomingSlot(
      SharedPreferences prefs,
      String primaryKey,
      String secondaryKey,
      String incomingText,
      long msgTimestamp,
      boolean confirmedNewTurn) {
    String norm = normalizeForDedup(incomingText);
    if (norm.isEmpty()) return null;
    boolean duplicateProtection = isDuplicateProtectionEnabled(prefs);
    long now = System.currentTimeMillis();
    synchronized (DEDUP_LOCK) {
      ChatState state = resolveSharedChatState(primaryKey, secondaryKey);
      if (state.inFlight) return null;
      // Always block self-reply echo loops for safety.
      if (!state.lastSentReplyNormalized.isEmpty()
          && norm.equals(state.lastSentReplyNormalized)
          && (now - state.lastRepliedAt) < ECHO_WINDOW_MS) {
        return null;
      }
      if (duplicateProtection) {
        if (msgTimestamp > 0 && state.lastMsgTimestamp > 0 && msgTimestamp <= state.lastMsgTimestamp) {
          return null;
        }
        boolean isTimestampedNewer = msgTimestamp > 0 && (state.lastMsgTimestamp == 0 || msgTimestamp > state.lastMsgTimestamp);
        boolean alreadyRepliedSinceLast = state.lastRepliedAt > state.lastHandledAt;
        boolean allowRepeatAfterReply = (isTimestampedNewer || confirmedNewTurn) && alreadyRepliedSinceLast;
        if (!allowRepeatAfterReply
            && norm.equals(state.lastIncomingNormalized)
            && (now - state.lastHandledAt) < DUPLICATE_TEXT_WINDOW_MS) {
          return null;
        }
        if ((now - state.lastRepliedAt) < SENDER_COOLDOWN_MS) {
          return null;
        }
      } else {
        if ((now - state.lastRepliedAt) < RELAXED_COOLDOWN_MS) {
          return null;
        }
      }
      state.prevMsgTimestamp = state.lastMsgTimestamp;
      state.prevHandledAt = state.lastHandledAt;
      state.prevIncomingNormalized = state.lastIncomingNormalized;
      state.prevDetectedLang = state.lastDetectedLang;

      state.inFlight = true;
      if (msgTimestamp > 0) state.lastMsgTimestamp = msgTimestamp;
      state.lastIncomingNormalized = norm;
      state.lastHandledAt = now;
      return state;
    }
  }

  public static void releaseInFlight(ChatState state) {
    if (state == null) return;
    synchronized (DEDUP_LOCK) {
      state.inFlight = false;
    }
  }

  public static void rollbackAndReleaseInFlight(ChatState state) {
    if (state == null) return;
    synchronized (DEDUP_LOCK) {
      state.lastMsgTimestamp = state.prevMsgTimestamp;
      state.lastHandledAt = state.prevHandledAt;
      state.lastIncomingNormalized = state.prevIncomingNormalized;
      state.lastDetectedLang = state.prevDetectedLang;
      state.inFlight = false;
    }
  }

  public static void markReplySent(ChatState state, String reply) {
    if (state == null || reply == null) return;
    synchronized (DEDUP_LOCK) {
      state.lastSentReplyNormalized = normalizeForDedup(reply);
      state.lastRepliedAt = System.currentTimeMillis();
    }
    synchronized (state) {
      state.recentReplies.add(reply);
      while (state.recentReplies.size() > 4) state.recentReplies.remove(0);
    }
  }

  public static boolean hasRecentSentEcho(String senderKey, String messageText) {
    if (senderKey == null || messageText == null) return false;
    String norm = normalizeForDedup(messageText);
    if (norm.isEmpty()) return false;
    long now = System.currentTimeMillis();
    synchronized (DEDUP_LOCK) {
      ChatState state = CHAT_STATES.get(senderKey);
      if (state == null || state.lastSentReplyNormalized.isEmpty()) return false;
      if ((now - state.lastRepliedAt) >= ECHO_WINDOW_MS) return false;
      return norm.equals(state.lastSentReplyNormalized)
        || (norm.length() > 12 && state.lastSentReplyNormalized.startsWith(norm));
    }
  }

  private static ChatState resolveSharedChatState(String primaryKey, String secondaryKey) {
    ChatState byPrimary = primaryKey != null ? CHAT_STATES.get(primaryKey) : null;
    ChatState bySecondary = secondaryKey != null ? CHAT_STATES.get(secondaryKey) : null;
    ChatState resolved = byPrimary != null ? byPrimary : (bySecondary != null ? bySecondary : new ChatState());
    if (primaryKey != null) CHAT_STATES.put(primaryKey, resolved);
    if (secondaryKey != null) CHAT_STATES.put(secondaryKey, resolved);
    if (CHAT_STATES.size() > 160) CHAT_STATES.clear();
    return resolved;
  }

  /**
   * Look up a verified YouTube video link for the query by reading YouTube search results,
   * falling back honestly to a clean YouTube search URL if no verified watch ID could be read.
   */
  public static String searchYouTubeLink(String rawQuery) {
    String query = (rawQuery == null || rawQuery.trim().isEmpty()) ? "trending hindi video" : rawQuery.trim();
    String encoded;
    try {
      encoded = URLEncoder.encode(query, "UTF-8");
    } catch (Exception e) {
      encoded = query.replace(" ", "+");
    }
    String searchFallbackUrl = "https://www.youtube.com/results?search_query=" + encoded;
    HttpsURLConnection conn = null;
    try {
      URL url = new URL(searchFallbackUrl);
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(3500);
      conn.setReadTimeout(4500);
      conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");
      conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
      int status = conn.getResponseCode();
      if (status >= 200 && status < 300) {
        String html = readUpTo(conn.getInputStream(), 262144);
        Matcher m = YT_VIDEO_ID_PATTERN.matcher(html);
        if (m.find()) {
          String videoId = m.group(1);
          if (videoId != null && videoId.length() == 11) {
            return "https://www.youtube.com/watch?v=" + videoId;
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return searchFallbackUrl;
  }

  /**
   * Fetch a concise public instant-answer web snippet (if available) to ground factual queries.
   */
  public static String searchWebSnippet(String rawQuery) {
    if (rawQuery == null || rawQuery.trim().isEmpty()) return "";
    HttpsURLConnection conn = null;
    try {
      String encoded = URLEncoder.encode(rawQuery.trim(), "UTF-8");
      URL url = new URL("https://api.duckduckgo.com/?q=" + encoded + "&format=json&no_html=1&skip_disambig=1");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(3000);
      conn.setRequestProperty("Accept", "application/json");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONObject obj = new JSONObject(readUpTo(conn.getInputStream(), 65536));
        String abs = obj.optString("AbstractText", "").trim();
        String urlRes = obj.optString("AbstractURL", "").trim();
        if (!abs.isEmpty()) {
          return abs + (urlRes.isEmpty() ? "" : " (" + urlRes + ")");
        }
        String answer = obj.optString("Answer", "").trim();
        if (!answer.isEmpty()) return answer;
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return "";
  }

  public static String generateSmartReply(
      Context context,
      SharedPreferences prefs,
      ChatState state,
      String sender,
      String incomingText,
      boolean isGroup) throws Exception {
    String key = KeyVault.readKey(prefs);
    if (key.isEmpty()) {
      throw new GeminiAccess.Failure("KEY_MISSING", 0, "Add a Gemini API key in DARK MASK AI Settings for WhatsApp auto-reply.");
    }

    if (GeminiAccess.isCreatorOrOwnerQuery(incomingText)) {
      String reply = GeminiAccess.CREATOR_OWNER_RESPONSE;
      String senderKey = sender.toLowerCase(Locale.ROOT).trim();
      List<JSONObject> history = SENDER_CONTEXT.get(senderKey);
      if (history == null) {
        history = new ArrayList<>();
        SENDER_CONTEXT.put(senderKey, history);
      }
      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", incomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
        while (history.size() > 8) history.remove(0);
      }
      markReplySent(state, reply);
      return reply;
    }

    String preferredLanguage = prefs.getString("language", "hi-IN");
    String speakingStyle = prefs.getString("speakingStyle", "anime");
    String proactivity = prefs.getString("proactivity", "balanced");
    String bgModel = prefs.getString("backgroundModel", "auto");
    String primaryModel = "auto".equals(bgModel) ? prefs.getString("model", "gemini-3.5-flash-lite") : bgModel;
    boolean fallbackAllowed = prefs.getBoolean("fallbackAllowed", true);
    List<String> candidates = GeminiAccess.buildCandidateModels(primaryModel, fallbackAllowed, true);

    String langOverride = GeminiAccess.detectRequestedLanguageOverride(incomingText);
    String smartIntent = GeminiAccess.detectSmartIntent(incomingText);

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
    if (langOverride != null) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (USER REQUESTED): Reply or translate ONLY in " + langOverride + ".";
    } else if ("bn_script".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (BENGALI SCRIPT): Reply ONLY in natural Bengali script (বাংলা লিপি, e.g. 'আমি ভালো আছি, তুমি?'). NEVER reply in Hindi!";
    } else if ("bn".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ROMAN BENGALI): Reply ONLY in natural Bengali written using English letters (Romanized Bengali transliteration, e.g. 'Ami bhalo achi, tumi?'). NEVER reply in Hindi!";
    } else if ("hi_script".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINDI): Reply ONLY in natural Hindi using Devanagari script (हिन्दी).";
    } else if ("en".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ENGLISH): Reply ONLY in clear, natural English.";
    } else {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINGLISH): Reply ONLY in natural Hinglish (Hindi written in English letters). NEVER switch to Bengali or Devanagari.";
    }

    String mediaContextNote = "";
    boolean useGoogleSearch = false;
    if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
      String query = GeminiAccess.extractMediaSearchQuery(incomingText, smartIntent);
      String verifiedYtUrl = searchYouTubeLink(query);
      mediaContextNote = "\nVERIFIED YOUTUBE LINK FOUND FOR \"" + query + "\": " + verifiedYtUrl
        + "\nShare this exact verified link naturally in your short reply. Never alter the URL or invent another video ID.";
    } else if ("search".equals(smartIntent)) {
      useGoogleSearch = true;
      String snippet = searchWebSnippet(GeminiAccess.extractMediaSearchQuery(incomingText, smartIntent));
      if (!snippet.isEmpty()) {
        mediaContextNote = "\nWEB SEARCH REFERENCE: " + snippet
          + "\nSummarize accurately and concisely in the active language. If uncertain about anything missing, be honest.";
      }
    }

    int incomingWords = GeminiAccess.countWords(incomingText);
    String lengthRule;
    if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
      lengthRule = "STRICT LENGTH: Keep your reply to 1 short friendly line + the verified YouTube URL.";
    } else if ("funny".equals(smartIntent)) {
      lengthRule = "STRICT LENGTH: Reply with a crisp, punchy, lighthearted joke or funny comeback in 1-2 short lines. NEVER insult anyone.";
    } else if ("search".equals(smartIntent)) {
      lengthRule = "STRICT LENGTH: Answer clearly in 1-2 short factual sentences. If the exact fact isn't available, state honestly that you couldn't verify it.";
    } else if (incomingWords <= 3) {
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

    String systemInstruction = "You are DARK MASK AI replying naturally on WhatsApp."
      + GeminiAccess.buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity)
      + "\n" + strictTurnLanguageRule
      + "\n" + lengthRule
      + mediaContextNote
      + recentAvoid.toString()
      + "\nWHATSAPP SMART AUTO-REPLY RULES:"
      + "\n- Read the sender's mood & intent (serious help vs playful joke vs media/info request vs casual ping) and reply naturally to THAT exact message."
      + "\n- Funny Mode: Add gentle wit or clean jokes when appropriate, NEVER insult, demean, or offend anyone."
      + "\n- NEVER invent excuses like 'thoda busy tha', and NEVER repeat filler like 'Batao kya chal raha hai?' or 'Sob thikthak?'."
      + "\n- Whenever someone asks who you are / who is replying, reply naturally: \"Main DARK MASK AI hoon.\" (matching the active language). Whenever asked who created you or who is your owner, answer: \"I was created by SK Sefa Official, and my owner is SK Sefa Official.\""
      + "\n- Output ONLY the final reply text: no quotes, no 'DARK MASK AI:', 'MYRAA:' or 'Sefa AI:' prefix, no markdown."
      + "\n- Do not invent meetings, promises, payments, fake links, or facts you do not know.";

    String senderKey = sender.toLowerCase(Locale.ROOT).trim();
    List<JSONObject> history = SENDER_CONTEXT.get(senderKey);
    if (history == null) {
      history = new ArrayList<>();
      SENDER_CONTEXT.put(senderKey, history);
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

    int maxTokens = ("search".equals(smartIntent) || "video".equals(smartIntent) || "song".equals(smartIntent))
      ? 360
      : (incomingWords <= 3 ? 256 : 320);

    String reply = cleanOutgoingReply(
      GEMINI.generateReply(key, candidates, systemInstruction, contents, maxTokens, useGoogleSearch, null)
    );
    if (reply.isEmpty()) {
      throw new GeminiAccess.Failure("EMPTY_REPLY", 200, "Gemini returned an empty reply.");
    }

    synchronized (history) {
      history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", incomingText))));
      history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
      while (history.size() > 8) history.remove(0);
    }
    markReplySent(state, reply);
    return reply;
  }

  public static void recordEvent(
      Context context,
      SharedPreferences prefs,
      String sender,
      String incoming,
      String reply,
      String status,
      String note) {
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

      if (context != null) {
        Intent eventIntent = new Intent(ACTION_AUTO_REPLY_EVENT).setPackage(context.getPackageName());
        eventIntent.putExtra("entry", entry.toString());
        context.sendBroadcast(eventIntent);
      }
    } catch (Exception ignored) {}
  }

  public static String normalizeForDedup(String text) {
    return text == null ? "" : text.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
  }

  public static String cleanOutgoingReply(String raw) {
    if (raw == null) return "";
    String out = raw.trim();
    out = out.replaceFirst("^(?i)(?:DARK\\s*MASK\\s*AI|DARK\\s*MASK|MYRAA|Sefa\\s*AI|Reply)\\s*:\\s*", "");
    if (out.length() >= 2 && ((out.startsWith("\"") && out.endsWith("\"")) || (out.startsWith("'") && out.endsWith("'")))) {
      out = out.substring(1, out.length() - 1).trim();
    }
    return out;
  }

  public static boolean isSystemStatusMessage(String sender, String text) {
    String lowerSender = sender == null ? "" : sender.toLowerCase(Locale.ROOT);
    String lowerText = text == null ? "" : text.toLowerCase(Locale.ROOT);
    if (lowerSender.equals("whatsapp") || lowerSender.equals("whatsapp business")) return true;
    if (lowerSender.matches("^\\d+\\s+(?:new\\s+)?messages?.*")) return true;
    if (lowerText.contains("checking for new messages") || lowerText.matches(".*\\d+\\s+new\\s+messages.*")) return true;
    if (lowerText.contains("waiting for this message") || lowerText.contains("this message was deleted")) return true;
    if (lowerText.contains("whatsapp web") || lowerText.contains("backup in progress") || lowerText.contains("missed voice call") || lowerText.contains("missed video call") || lowerText.contains("incoming voice call") || lowerText.contains("incoming video call")) return true;
    if (lowerText.contains("messages and calls are end-to-end encrypted") || lowerText.equals("today") || lowerText.equals("yesterday")) return true;
    return false;
  }

  private static String readUpTo(InputStream input, int limit) {
    if (input == null) return "";
    try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
      StringBuilder sb = new StringBuilder();
      char[] buf = new char[2048];
      int n;
      while ((n = reader.read(buf)) != -1) {
        if (sb.length() + n > limit) {
          sb.append(buf, 0, limit - sb.length());
          break;
        }
        sb.append(buf, 0, n);
      }
      return sb.toString();
    } catch (Exception e) {
      return "";
    }
  }

  private static String truncate(String s, int max) {
    if (s == null) return "";
    return s.length() <= max ? s : s.substring(0, max - 1) + "…";
  }
}
