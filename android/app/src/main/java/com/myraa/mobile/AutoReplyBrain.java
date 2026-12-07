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
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/**
 * Unified AI conversation brain, isolated persistent per-contact memory, adaptive tone engine,
 * deduplication store, and verified YouTube/website link resolver shared across NotificationListenerService
 * and WhatsAppDirectReplyService.
 */
public final class AutoReplyBrain {
  public static final String PREFS_NAME = "myraa.mobile.v1";
  public static final String ACTION_AUTO_REPLY_EVENT = "com.myraa.mobile.WHATSAPP_AUTO_REPLY";
  public static final String ACTION_INCOMING_MESSAGE = "com.myraa.mobile.WHATSAPP_INCOMING_MSG";
  public static final String KEY_PAUSED_UNTIL = "whatsappAutoReplyPausedUntil";
  public static final String KEY_RULE_MODE = "whatsappAutoReplyRuleMode";
  public static final String KEY_SELECTED_CONTACTS = "whatsappAutoReplyContacts";
  public static final String KEY_NOTIFICATION_REPLY_ENABLED = "whatsappNotificationReplyEnabled";
  public static final String KEY_AUTO_DETECT_ENABLED = "whatsappAutoDetectEnabled";
  public static final String KEY_DUPLICATE_PROTECTION_ENABLED = "whatsappDuplicateProtectionEnabled";
  public static final String KEY_BACKGROUND_SERVICE_ENABLED = "whatsappBackgroundServiceEnabled";
  public static final String KEY_SMART_MEMORY_ENABLED = "whatsappSmartMemoryEnabled";
  public static final String KEY_ADAPTIVE_TONE_ENABLED = "whatsappAdaptiveToneEnabled";
  public static final String KEY_PERSONALITY_MODE = "personalityMode";
  public static final String KEY_VOICE_AUTOREPLY_ENABLED = "whatsappVoiceAutoReplyEnabled";
  public static final String KEY_VOICE_AUTOREPLY_AUTOSEND = "whatsappVoiceAutoReplyAutoSend";
  public static final String KEY_VOICE_REPLY_NAME = "whatsappVoiceReplyVoiceName";
  public static final String KEY_INCOMING_CAPTURE_ENABLED = "whatsappIncomingCaptureEnabled";
  public static final String KEY_INCOMING_MESSAGES_JSON = "wa_incoming_messages_v1";
  private static final String KEY_CONTACT_MEMORY_JSON = "wa_contact_memory_v1";
  private static final String KEY_DEDUP_STATE_JSON = "wa_dedup_v1";

  private static final long SENDER_COOLDOWN_MS = 900L;
  private static final long RELAXED_COOLDOWN_MS = 450L;
  private static final long DUPLICATE_TEXT_WINDOW_MS = 45000L;
  private static final long ECHO_WINDOW_MS = 90000L;
  private static final int MAX_MEMORY_CONTACTS = 32;
  private static final int MAX_DEDUP_CHATS = 48;
  private static final int MAX_PERSISTED_TURNS = 24;
  private static final int MAX_INCOMING_MESSAGES = 60;

  public static final class PendingVoiceDispatch {
    public final String incomingId;
    public final String targetSender;
    public final String targetPkg;
    public final String fileName;
    public final String voiceName;
    public final String spokenText;
    public final long expiresAt;
    public volatile boolean contactSelected;

    public PendingVoiceDispatch(
        String incomingId,
        String targetSender,
        String targetPkg,
        String fileName,
        String voiceName,
        String spokenText,
        long expiresAt) {
      this.incomingId = incomingId == null ? "" : incomingId;
      this.targetSender = targetSender == null ? "" : targetSender;
      this.targetPkg = targetPkg == null ? "com.whatsapp" : targetPkg;
      this.fileName = fileName == null ? "" : fileName;
      this.voiceName = voiceName == null ? "Aoede" : voiceName;
      this.spokenText = spokenText == null ? "" : spokenText;
      this.expiresAt = expiresAt;
    }
  }

  public static final class VerifiedYouTubeResult {
    public final boolean verified;
    public final String url;
    public final String title;
    public final String authorName;
    public VerifiedYouTubeResult(boolean verified, String url, String title, String authorName) {
      this.verified = verified;
      this.url = url;
      this.title = title;
      this.authorName = authorName;
    }
  }

  public static final class ChatState {
    String storageKey = "";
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
  private static final Object MEMORY_LOCK = new Object();
  private static final Object INBOX_LOCK = new Object();
  private static volatile PendingVoiceDispatch PENDING_VOICE_DISPATCH;
  private static final Map<String, ChatState> CHAT_STATES = new ConcurrentHashMap<>();
  private static final Map<String, List<JSONObject>> SENDER_CONTEXT = new ConcurrentHashMap<>();
  private static final Pattern YT_VIDEO_ID_PATTERN = Pattern.compile("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"");
  private static final Pattern DDG_UDDG_PATTERN = Pattern.compile("uddg=([^&\"'<>\\s]+)");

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

  public static boolean isSmartMemoryEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_SMART_MEMORY_ENABLED, true);
  }

  public static boolean isAdaptiveToneEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_ADAPTIVE_TONE_ENABLED, true);
  }

  public static boolean isVoiceAutoReplyEnabled(SharedPreferences prefs) {
    return prefs != null && prefs.getBoolean(KEY_VOICE_AUTOREPLY_ENABLED, false);
  }

  public static boolean isVoiceAutoReplyAutoSend(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_VOICE_AUTOREPLY_AUTOSEND, true);
  }

  public static boolean isIncomingCaptureEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_INCOMING_CAPTURE_ENABLED, true);
  }

  public static String resolveVoiceReplyName(SharedPreferences prefs) {
    if (prefs == null) return "Aoede";
    String override = prefs.getString(KEY_VOICE_REPLY_NAME, "");
    if (override != null && override.matches("[A-Za-z0-9_-]{1,40}")) {
      return override;
    }
    String mainVoice = prefs.getString("voiceName", "Aoede");
    return (mainVoice != null && mainVoice.matches("[A-Za-z0-9_-]{1,40}")) ? mainVoice : "Aoede";
  }

  public static void setPendingVoiceDispatch(PendingVoiceDispatch dispatch) {
    PENDING_VOICE_DISPATCH = dispatch;
  }

  public static PendingVoiceDispatch peekPendingVoiceDispatch() {
    PendingVoiceDispatch current = PENDING_VOICE_DISPATCH;
    if (current != null && System.currentTimeMillis() > current.expiresAt) {
      PENDING_VOICE_DISPATCH = null;
      return null;
    }
    return current;
  }

  public static void markPendingVoiceContactSelected() {
    PendingVoiceDispatch current = peekPendingVoiceDispatch();
    if (current != null) {
      current.contactSelected = true;
    }
  }

  public static void clearPendingVoiceDispatch() {
    PENDING_VOICE_DISPATCH = null;
  }

  public static String getPersonalityMode(SharedPreferences prefs) {
    if (prefs == null) return GeminiAccess.DEFAULT_PERSONALITY_MODE;
    return GeminiAccess.normalizePersonalityMode(prefs.getString(KEY_PERSONALITY_MODE, GeminiAccess.DEFAULT_PERSONALITY_MODE));
  }

  public static int getContactMemoryCount(SharedPreferences prefs) {
    if (prefs == null) return 0;
    synchronized (MEMORY_LOCK) {
      try {
        JSONObject store = new JSONObject(prefs.getString(KEY_CONTACT_MEMORY_JSON, "{}"));
        return store.length();
      } catch (Exception ignored) {
        return 0;
      }
    }
  }

  public static void clearAllContactMemory(SharedPreferences prefs) {
    SENDER_CONTEXT.clear();
    if (prefs == null) return;
    synchronized (MEMORY_LOCK) {
      prefs.edit().remove(KEY_CONTACT_MEMORY_JSON).commit();
    }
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
      ChatState state = resolveSharedChatState(prefs, primaryKey, secondaryKey);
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
        boolean alreadyRepliedSinceLast = state.lastRepliedAt >= state.lastHandledAt && state.lastRepliedAt > 0L;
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
      persistDedupChatState(prefs, state);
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
    markReplySent(null, state, reply);
  }

  public static void markReplySent(SharedPreferences prefs, ChatState state, String reply) {
    if (state == null || reply == null) return;
    synchronized (DEDUP_LOCK) {
      state.lastSentReplyNormalized = normalizeForDedup(reply);
      state.lastRepliedAt = System.currentTimeMillis();
      persistDedupChatState(prefs, state);
    }
    synchronized (state) {
      state.recentReplies.add(reply);
      while (state.recentReplies.size() > 6) state.recentReplies.remove(0);
    }
  }

  public static boolean hasRecentSentEcho(String senderKey, String messageText) {
    return hasRecentSentEcho(null, senderKey, messageText);
  }

  public static boolean hasRecentSentEcho(SharedPreferences prefs, String senderKey, String messageText) {
    if (senderKey == null || messageText == null) return false;
    String norm = normalizeForDedup(messageText);
    if (norm.isEmpty()) return false;
    long now = System.currentTimeMillis();
    synchronized (DEDUP_LOCK) {
      ChatState state = CHAT_STATES.get(senderKey);
      if (state == null && prefs != null) {
        state = resolveSharedChatState(prefs, senderKey, null);
      }
      if (state == null || state.lastSentReplyNormalized.isEmpty()) return false;
      if ((now - state.lastRepliedAt) >= ECHO_WINDOW_MS) return false;
      return norm.equals(state.lastSentReplyNormalized)
        || (norm.length() > 12 && state.lastSentReplyNormalized.startsWith(norm));
    }
  }

  private static String normalizeDedupStorageKey(String raw) {
    String norm = normalizeForDedup(raw);
    if (norm.startsWith("open:")) norm = norm.substring(5).trim();
    return norm;
  }

  private static ChatState resolveSharedChatState(SharedPreferences prefs, String primaryKey, String secondaryKey) {
    ChatState byPrimary = primaryKey != null ? CHAT_STATES.get(primaryKey) : null;
    ChatState bySecondary = secondaryKey != null ? CHAT_STATES.get(secondaryKey) : null;
    ChatState resolved = byPrimary != null ? byPrimary : bySecondary;
    String canonicalKey = normalizeDedupStorageKey(secondaryKey != null && !secondaryKey.trim().isEmpty() ? secondaryKey : primaryKey);
    if (resolved == null) {
      resolved = new ChatState();
      resolved.storageKey = canonicalKey;
      hydrateDedupChatState(prefs, resolved, canonicalKey, normalizeDedupStorageKey(primaryKey));
    } else if (resolved.storageKey.isEmpty() && !canonicalKey.isEmpty()) {
      resolved.storageKey = canonicalKey;
    }
    if (primaryKey != null) CHAT_STATES.put(primaryKey, resolved);
    if (secondaryKey != null) CHAT_STATES.put(secondaryKey, resolved);
    if (CHAT_STATES.size() > 160) CHAT_STATES.clear();
    return resolved;
  }

  private static void hydrateDedupChatState(SharedPreferences prefs, ChatState state, String canonicalKey, String altKey) {
    if (prefs == null || state == null) return;
    try {
      JSONObject store = new JSONObject(prefs.getString(KEY_DEDUP_STATE_JSON, "{}"));
      JSONObject rec = !canonicalKey.isEmpty() ? store.optJSONObject(canonicalKey) : null;
      if (rec == null && altKey != null && !altKey.isEmpty()) rec = store.optJSONObject(altKey);
      if (rec == null) return;
      state.lastMsgTimestamp = rec.optLong("lastMsgTimestamp", 0L);
      state.lastHandledAt = rec.optLong("lastHandledAt", 0L);
      state.lastRepliedAt = rec.optLong("lastRepliedAt", 0L);
      state.lastIncomingNormalized = rec.optString("lastIncomingNormalized", "");
      state.lastSentReplyNormalized = rec.optString("lastSentReplyNormalized", "");
      state.lastDetectedLang = rec.optString("lastDetectedLang", "");
    } catch (Exception ignored) {}
  }

  private static void persistDedupChatState(SharedPreferences prefs, ChatState state) {
    if (prefs == null || state == null || state.storageKey == null || state.storageKey.isEmpty()) return;
    try {
      JSONObject store = new JSONObject(prefs.getString(KEY_DEDUP_STATE_JSON, "{}"));
      JSONObject rec = new JSONObject()
        .put("lastMsgTimestamp", state.lastMsgTimestamp)
        .put("lastHandledAt", state.lastHandledAt)
        .put("lastRepliedAt", state.lastRepliedAt)
        .put("lastIncomingNormalized", state.lastIncomingNormalized)
        .put("lastSentReplyNormalized", state.lastSentReplyNormalized)
        .put("lastDetectedLang", state.lastDetectedLang)
        .put("updatedAt", System.currentTimeMillis());
      store.put(state.storageKey, rec);
      while (store.length() > MAX_DEDUP_CHATS) {
        String oldestKey = null;
        long oldestTs = Long.MAX_VALUE;
        Iterator<String> keys = store.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          if (k.equals(state.storageKey)) continue;
          JSONObject item = store.optJSONObject(k);
          long ts = item != null ? item.optLong("updatedAt", 0L) : 0L;
          if (ts < oldestTs) {
            oldestTs = ts;
            oldestKey = k;
          }
        }
        if (oldestKey != null) store.remove(oldestKey);
        else break;
      }
      prefs.edit().putString(KEY_DEDUP_STATE_JSON, store.toString()).apply();
    } catch (Exception ignored) {}
  }

  /** Classify incoming sender behavior so DARK MASK AI can adapt tone naturally. */
  public static String detectSenderTone(String text) {
    return GeminiAccess.detectSenderBehavior(text);
  }

  /**
   * Look up a verified YouTube video link for the query by reading YouTube search results,
   * scoring candidates (preferring official videos), and verifying via YouTube oEmbed before returning.
   */
  public static String searchYouTubeLink(String rawQuery) {
    return searchYouTubeVerified(rawQuery).url;
  }

  public static VerifiedYouTubeResult searchYouTubeVerified(String rawQuery) {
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
      URL url = new URL(searchFallbackUrl + "&hl=en");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(2200);
      conn.setReadTimeout(2800);
      conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36");
      conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
      int status = conn.getResponseCode();
      if (status >= 200 && status < 300) {
        String html = readUpTo(conn.getInputStream(), 327680);
        List<String> candidates = rankYouTubeCandidates(html, query);
        for (int i = 0; i < Math.min(candidates.size(), 6); i++) {
          String videoId = candidates.get(i);
          VerifiedYouTubeResult verified = verifyYouTubeCandidateOembed(videoId);
          if (verified != null && verified.verified) {
            return verified;
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return new VerifiedYouTubeResult(false, searchFallbackUrl, "", "");
  }

  private static List<String> rankYouTubeCandidates(String html, String query) {
    List<String> ids = new ArrayList<>();
    if (html == null || html.isEmpty()) return ids;
    String[] tokens = query.toLowerCase(Locale.ROOT).split("[^a-z0-9\\u0900-\\u09ff]+");
    List<String> rawIds = new ArrayList<>();
    List<Integer> rawStarts = new ArrayList<>();
    Matcher m = YT_VIDEO_ID_PATTERN.matcher(html);
    while (m.find() && rawIds.size() < 40) {
      rawIds.add(m.group(1));
      rawStarts.add(m.start());
    }
    List<Integer> scores = new ArrayList<>();
    for (int idx = 0; idx < rawIds.size() && ids.size() < 16; idx++) {
      String videoId = rawIds.get(idx);
      if (videoId == null || videoId.length() != 11 || ids.contains(videoId)) continue;
      int start = rawStarts.get(idx);
      int nextStart = (idx + 1 < rawStarts.size()) ? rawStarts.get(idx + 1) : html.length();
      int end = Math.min(nextStart, start + 450);
      String slice = html.substring(start, end).toLowerCase(Locale.ROOT);
      int score = Math.max(0, 20 - idx);
      if (slice.contains("official music video") || slice.contains("official video")) score += 25;
      else if (slice.contains("official")) score += 12;
      if (slice.contains("sponsored") || slice.contains("adbadge")) score -= 30;
      for (int i = 0; i < tokens.length; i++) {
        String tok = tokens[i];
        if (tok.length() >= 2 && slice.contains(tok)) score += 6;
      }
      ids.add(videoId);
      scores.add(score);
    }
    for (int i = 0; i < ids.size(); i++) {
      for (int j = i + 1; j < ids.size(); j++) {
        if (scores.get(j) > scores.get(i)) {
          int tmpScore = scores.get(i);
          scores.set(i, scores.get(j));
          scores.set(j, tmpScore);
          String tmpId = ids.get(i);
          ids.set(i, ids.get(j));
          ids.set(j, tmpId);
        }
      }
    }
    return ids;
  }

  private static VerifiedYouTubeResult verifyYouTubeCandidateOembed(String videoId) {
    if (videoId == null || videoId.length() != 11) return null;
    String watchUrl = "https://www.youtube.com/watch?v=" + videoId;
    HttpsURLConnection conn = null;
    try {
      URL oembedUrl = new URL("https://www.youtube.com/oembed?url=" + URLEncoder.encode(watchUrl, "UTF-8") + "&format=json");
      conn = (HttpsURLConnection) oembedUrl.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2200);
      conn.setRequestProperty("Accept", "application/json");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONObject meta = new JSONObject(readUpTo(conn.getInputStream(), 32768));
        String title = meta.optString("title", "").trim();
        String author = meta.optString("author_name", "").trim();
        if (!title.isEmpty()) {
          return new VerifiedYouTubeResult(true, watchUrl, title, author);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  /**
   * Fetch verified website URLs for user queries asking for helpful or official websites.
   */
  public static String searchWebsiteLinks(String rawQuery) {
    String query = (rawQuery == null || rawQuery.trim().isEmpty()) ? "" : rawQuery.trim();
    if (query.isEmpty()) return "";
    String encoded;
    try {
      encoded = URLEncoder.encode(query, "UTF-8");
    } catch (Exception e) {
      encoded = query.replace(" ", "+");
    }
    List<String> urls = new ArrayList<>();

    // 1. Check DuckDuckGo Instant Answer API for Official / Abstract / Result URLs
    HttpsURLConnection apiConn = null;
    try {
      URL url = new URL("https://api.duckduckgo.com/?q=" + encoded + "&format=json&no_html=1&skip_disambig=1");
      apiConn = (HttpsURLConnection) url.openConnection();
      apiConn.setInstanceFollowRedirects(true);
      apiConn.setRequestMethod("GET");
      apiConn.setConnectTimeout(1600);
      apiConn.setReadTimeout(2000);
      apiConn.setRequestProperty("Accept", "application/json");
      if (apiConn.getResponseCode() >= 200 && apiConn.getResponseCode() < 300) {
        JSONObject obj = new JSONObject(readUpTo(apiConn.getInputStream(), 65536));
        addSafeExternalUrl(urls, obj.optString("AbstractURL", ""));
        JSONArray results = obj.optJSONArray("Results");
        if (results != null) {
          for (int i = 0; i < results.length() && urls.size() < 2; i++) {
            JSONObject item = results.optJSONObject(i);
            if (item != null) addSafeExternalUrl(urls, item.optString("FirstURL", ""));
          }
        }
        JSONArray related = obj.optJSONArray("RelatedTopics");
        if (related != null) {
          for (int i = 0; i < related.length() && urls.size() < 2; i++) {
            JSONObject item = related.optJSONObject(i);
            if (item != null) addSafeExternalUrl(urls, item.optString("FirstURL", ""));
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (apiConn != null) apiConn.disconnect();
    }

    // 2. Fallback to lightweight DuckDuckGo HTML results for real web URLs
    if (urls.isEmpty()) {
      HttpsURLConnection htmlConn = null;
      try {
        URL htmlUrl = new URL("https://html.duckduckgo.com/html/?q=" + encoded);
        htmlConn = (HttpsURLConnection) htmlUrl.openConnection();
        htmlConn.setInstanceFollowRedirects(true);
        htmlConn.setRequestMethod("GET");
        htmlConn.setConnectTimeout(1800);
        htmlConn.setReadTimeout(2400);
        htmlConn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");
        if (htmlConn.getResponseCode() >= 200 && htmlConn.getResponseCode() < 300) {
          String html = readUpTo(htmlConn.getInputStream(), 163840);
          Matcher m = DDG_UDDG_PATTERN.matcher(html);
          while (m.find() && urls.size() < 2) {
            try {
              String decoded = URLDecoder.decode(m.group(1), "UTF-8");
              addSafeExternalUrl(urls, decoded);
            } catch (Exception ignored) {}
          }
        }
      } catch (Exception ignored) {
      } finally {
        if (htmlConn != null) htmlConn.disconnect();
      }
    }

    if (urls.isEmpty()) {
      return "https://duckduckgo.com/?q=" + encoded;
    }
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < urls.size(); i++) {
      if (i > 0) sb.append("\n");
      sb.append(urls.get(i));
    }
    return sb.toString();
  }

  private static void addSafeExternalUrl(List<String> target, String rawUrl) {
    if (rawUrl == null) return;
    String u = rawUrl.trim();
    if (!u.startsWith("https://")) return;
    String lower = u.toLowerCase(Locale.ROOT);
    if (lower.contains("duckduckgo.com") || lower.contains("doubleclick.net") || lower.contains("googleadservices.com")) {
      return;
    }
    if (!target.contains(u)) target.add(u);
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
      conn.setConnectTimeout(1600);
      conn.setReadTimeout(2000);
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

  private static String buildContactMemoryKey(String sender, boolean isGroup) {
    String clean = normalizeForDedup(sender);
    if (clean.isEmpty()) clean = "unknown";
    return (isGroup ? "grp:" : "dm:") + clean;
  }

  private static JSONObject loadContactMemoryStore(SharedPreferences prefs) {
    if (prefs == null) return new JSONObject();
    try {
      return new JSONObject(prefs.getString(KEY_CONTACT_MEMORY_JSON, "{}"));
    } catch (Exception ignored) {
      return new JSONObject();
    }
  }

  private static void extractAndMergeContactFacts(JSONObject contactRec, String sender, String incomingText) {
    try {
      if (contactRec.optString("displayName", "").isEmpty() && sender != null && !sender.trim().isEmpty()) {
        contactRec.put("displayName", sender.trim());
      }
      if (incomingText == null || incomingText.trim().isEmpty()) return;
      String text = incomingText.trim();

      // Detect stated preferred name for this specific contact
      Pattern namePattern = Pattern.compile(
        "(?i)\\b(?:my\\s+name\\s+is|call\\s+me|mera\\s+naam|amar\\s+naam|mujhe\\s+bulao)\\s+([A-Za-z\\u0900-\\u09FF]{2,24})\\b"
      );
      Matcher nm = namePattern.matcher(text);
      if (nm.find()) {
        String candidate = nm.group(1).trim();
        String lowerCand = candidate.toLowerCase(Locale.ROOT);
        if (!lowerCand.matches("^(hai|ho|ache|good|fine|busy|happy|sad|pagal|boss|sir)$")) {
          contactRec.put("preferredName", candidate);
        }
      }

      // Detect lightweight preferences/interests/facts from this contact's message
      Pattern prefPattern = Pattern.compile(
        "(?i)\\b(?:i\\s+(?:like|love|prefer|hate)|my\\s+favorite\\s+[a-z]+\\s+is|mujhe\\s+[^,.!?]{3,45}\\s+(?:pasand|chahiye)|amar\\s+[^,.!?]{3,45}\\s+(?:pochondo|bhalo\\s+lage)|remember\\s+(?:that\\s+)?[^,.!?]{4,60}|reply\\s+in\\s+[a-z]+)\\b[^.!?\n]{0,45}"
      );
      Matcher pm = prefPattern.matcher(text);
      if (pm.find()) {
        String fact = pm.group(0).trim().replaceAll("\\s+", " ");
        String existing = contactRec.optString("preferences", "");
        if (!existing.toLowerCase(Locale.ROOT).contains(fact.toLowerCase(Locale.ROOT))) {
          String combined = existing.isEmpty() ? fact : (existing + "; " + fact);
          if (combined.length() > 320) {
            combined = combined.substring(combined.length() - 320);
          }
          contactRec.put("preferences", combined);
        }
      }
      // Track family/home mention for relevant contextual follow-ups (never randomly asked)
      String lowerText = text.toLowerCase(Locale.ROOT);
      if (lowerText.matches(".*\\b(family|parents|mom|mum|mother|dad|father|mummy|papa|maa|baba|brother|sister|bhai|behen|didi|dada|bhabhi|ghar|parivar|bari|barite)\\b.*")
          || text.matches(".*(?:घर\\s*(?:पर|में)|मम्मी|पापा|परिवार|माँ|বাড়ি|পরিবার|মা|বাবা).*")) {
        contactRec.put("familyMentioned", true);
        contactRec.put("familyNote", truncate(text.replaceAll("\\s+", " "), 90));
      }

      // Track recent meaningful topics (skip ultra-short greetings)
      if (text.length() >= 8 && !GeminiAccess.isMediaNotificationPlaceholder(text)) {
        String existingTopics = contactRec.optString("recentTopics", "");
        String topicSnippet = truncate(text.replaceAll("\\s+", " "), 70);
        if (!existingTopics.toLowerCase(Locale.ROOT).contains(topicSnippet.toLowerCase(Locale.ROOT))) {
          String combinedTopics = existingTopics.isEmpty() ? topicSnippet : (existingTopics + " | " + topicSnippet);
          if (combinedTopics.length() > 260) {
            combinedTopics = combinedTopics.substring(combinedTopics.length() - 260);
          }
          contactRec.put("recentTopics", combinedTopics);
        }
      }
    } catch (Exception ignored) {}
  }

  private static String buildIsolatedContactMemoryBlock(
      SharedPreferences prefs,
      String contactKey,
      String sender,
      List<JSONObject> ramHistoryOut) {
    if (!isSmartMemoryEnabled(prefs) || prefs == null) return "";
    synchronized (MEMORY_LOCK) {
      try {
        JSONObject store = loadContactMemoryStore(prefs);
        JSONObject rec = store.optJSONObject(contactKey);
        if (rec == null) return "";

        if (ramHistoryOut != null && ramHistoryOut.isEmpty()) {
          JSONArray savedTurns = rec.optJSONArray("turns");
          if (savedTurns != null) {
            for (int i = Math.max(0, savedTurns.length() - 14); i < savedTurns.length(); i++) {
              JSONObject t = savedTurns.optJSONObject(i);
              if (t == null) continue;
              String role = t.optString("role", "");
              String msg = t.optString("text", "");
              if (("user".equals(role) || "model".equals(role)) && !msg.isEmpty()) {
                ramHistoryOut.add(new JSONObject()
                  .put("role", role)
                  .put("parts", new JSONArray().put(new JSONObject().put("text", msg))));
              }
            }
          }
        }

        String prefName = rec.optString("preferredName", "").trim();
        String displayName = rec.optString("displayName", sender).trim();
        String prefsNote = rec.optString("preferences", "").trim();
        String recentTopics = rec.optString("recentTopics", "").trim();
        String lastTone = rec.optString("lastTone", "").trim();
        boolean familyMentioned = rec.optBoolean("familyMentioned", false);
        long lastFamilyAsk = rec.optLong("lastFamilyFollowUpAt", 0L);
        String familyNote = rec.optString("familyNote", "").trim();
        boolean canAskFamilyFollowUp = familyMentioned && (System.currentTimeMillis() - lastFamilyAsk > 4 * 3600L * 1000L);

        StringBuilder sb = new StringBuilder("\n[ISOLATED CONTACT MEMORY FOR \"")
          .append(displayName.isEmpty() ? sender : displayName)
          .append("\" (NEVER share or mix with any other contact):");
        if (!prefName.isEmpty()) sb.append(" PreferredName=\"").append(prefName).append("\" |");
        if (!prefsNote.isEmpty()) sb.append(" Preferences=\"").append(prefsNote).append("\" |");
        if (!recentTopics.isEmpty()) sb.append(" PriorTopics=\"").append(recentTopics).append("\" |");
        if (!familyNote.isEmpty()) sb.append(" FamilyContext=\"").append(familyNote).append("\" |");
        if (!lastTone.isEmpty()) sb.append(" PreviousMood=\"").append(lastTone).append("\" |");
        if (canAskFamilyFollowUp) {
          sb.append(" NaturalFollowUpHint=\"Family/parents were discussed earlier—you MAY briefly ask e.g. 'Aur mummy papa kaise hain?' ONLY if the current message feels friendly/relaxed (never interrupt urgent, angry, or work talk).\"");
        } else {
          sb.append(" Do NOT ask personal/family questions randomly right now.");
        }
        sb.append("]");
        return sb.toString();
      } catch (Exception ignored) {
        return "";
      }
    }
  }

  private static void saveContactExchange(
      SharedPreferences prefs,
      String contactKey,
      String sender,
      String incomingText,
      String reply,
      String detectedTone) {
    if (!isSmartMemoryEnabled(prefs) || prefs == null) return;
    synchronized (MEMORY_LOCK) {
      try {
        JSONObject store = loadContactMemoryStore(prefs);
        JSONObject rec = store.optJSONObject(contactKey);
        if (rec == null) rec = new JSONObject();

        extractAndMergeContactFacts(rec, sender, incomingText);
        if (reply != null && reply.toLowerCase(Locale.ROOT).matches(".*\\b(mummy|papa|parents|family|ghar\\s+pe)\\b.*")) {
          rec.put("lastFamilyFollowUpAt", System.currentTimeMillis());
        }
        if (detectedTone != null && !detectedTone.isEmpty()) {
          rec.put("lastTone", detectedTone);
        }
        rec.put("updatedAt", System.currentTimeMillis());

        JSONArray turns = rec.optJSONArray("turns");
        if (turns == null) turns = new JSONArray();
        turns.put(new JSONObject().put("role", "user").put("text", truncate(incomingText, 240)));
        turns.put(new JSONObject().put("role", "model").put("text", truncate(reply, 280)));

        JSONArray trimmedTurns = new JSONArray();
        int start = Math.max(0, turns.length() - MAX_PERSISTED_TURNS);
        for (int i = start; i < turns.length(); i++) {
          trimmedTurns.put(turns.getJSONObject(i));
        }
        rec.put("turns", trimmedTurns);
        store.put(contactKey, rec);

        // Enforce bounded LRU contact cap
        while (store.length() > MAX_MEMORY_CONTACTS) {
          String oldestKey = null;
          long oldestTs = Long.MAX_VALUE;
          Iterator<String> keys = store.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            if (k.equals(contactKey)) continue;
            JSONObject item = store.optJSONObject(k);
            long ts = item != null ? item.optLong("updatedAt", 0L) : 0L;
            if (ts < oldestTs) {
              oldestTs = ts;
              oldestKey = k;
            }
          }
          if (oldestKey != null) store.remove(oldestKey);
          else break;
        }

        prefs.edit().putString(KEY_CONTACT_MEMORY_JSON, store.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  /**
   * Synchronize recent conversation turns observed from notifications or active chat window
   * (including manual owner replies like "Ok" or "Mast hai bhai") so AI context matches reality.
   */
  public static void syncExternalContextTurns(
      SharedPreferences prefs,
      String sender,
      boolean isGroup,
      List<String> roles,
      List<String> texts) {
    if (roles == null || texts == null || roles.isEmpty() || roles.size() != texts.size()) return;
    String contactKey = buildContactMemoryKey(sender, isGroup);
    List<JSONObject> history = SENDER_CONTEXT.get(contactKey);
    if (history == null) {
      history = new ArrayList<>();
      SENDER_CONTEXT.put(contactKey, history);
    }
    synchronized (history) {
      if (history.isEmpty() && prefs != null) {
        buildIsolatedContactMemoryBlock(prefs, contactKey, sender, history);
      }
      for (int i = 0; i < roles.size(); i++) {
        String role = "model".equals(roles.get(i)) ? "model" : "user";
        String msg = texts.get(i) == null ? "" : texts.get(i).trim();
        if (msg.isEmpty() || isSystemStatusMessage(sender, msg)) continue;
        String normNew = normalizeForDedup(msg);
        boolean duplicateNearTail = false;
        int startCheck = Math.max(0, history.size() - 6);
        for (int k = startCheck; k < history.size(); k++) {
          JSONObject existing = history.get(k);
          String exRole = existing.optString("role", "");
          String exText = extractTurnText(existing);
          if (role.equals(exRole) && normNew.equals(normalizeForDedup(exText))) {
            duplicateNearTail = true;
            break;
          }
        }
        if (duplicateNearTail) continue;
        try {
          history.add(new JSONObject()
            .put("role", role)
            .put("parts", new JSONArray().put(new JSONObject().put("text", truncate(msg, 280)))));
          while (history.size() > 16) history.remove(0);
        } catch (Exception ignored) {}
      }
    }
  }

  private static String extractTurnText(JSONObject turn) {
    if (turn == null) return "";
    JSONArray parts = turn.optJSONArray("parts");
    if (parts == null || parts.length() == 0) return "";
    JSONObject first = parts.optJSONObject(0);
    return first == null ? "" : first.optString("text", "");
  }

  private static void appendTurnNormalized(JSONArray target, String role, String text) {
    if (text == null || text.trim().isEmpty()) return;
    String cleanRole = "model".equals(role) ? "model" : "user";
    String cleanText = text.trim();
    try {
      int len = target.length();
      if (len > 0) {
        JSONObject last = target.getJSONObject(len - 1);
        if (cleanRole.equals(last.optString("role", ""))) {
          String prevText = extractTurnText(last);
          if (normalizeForDedup(prevText).equals(normalizeForDedup(cleanText))) {
            return;
          }
          String merged = prevText.isEmpty() ? cleanText : (prevText + "\n" + cleanText);
          last.put("parts", new JSONArray().put(new JSONObject().put("text", merged)));
          return;
        }
      } else if ("model".equals(cleanRole)) {
        return; // Gemini history should begin with a user turn.
      }
      target.put(new JSONObject()
        .put("role", cleanRole)
        .put("parts", new JSONArray().put(new JSONObject().put("text", cleanText))));
    } catch (Exception ignored) {}
  }

  public static String generateSmartReply(
      Context context,
      SharedPreferences prefs,
      ChatState state,
      String sender,
      String incomingText,
      boolean isGroup) throws Exception {
    return generateSmartReply(context, prefs, state, sender, incomingText, isGroup, null, null);
  }

  public static String generateSmartReply(
      Context context,
      SharedPreferences prefs,
      ChatState state,
      String sender,
      String incomingText,
      boolean isGroup,
      String imageBase64,
      String imageMimeType) throws Exception {
    String key = KeyVault.readKey(prefs);
    if (key.isEmpty()) {
      throw new GeminiAccess.Failure("KEY_MISSING", 0, "Add a Gemini API key in DARK MASK AI Settings for WhatsApp auto-reply.");
    }

    boolean hasAttachedImage = imageBase64 != null && !imageBase64.trim().isEmpty();
    String effectiveIncomingText = (incomingText == null || incomingText.trim().isEmpty())
      ? (hasAttachedImage ? "[Photo attached in chat]" : "")
      : incomingText.trim();

    String contactKey = buildContactMemoryKey(sender, isGroup);
    String senderTone = isAdaptiveToneEnabled(prefs) ? detectSenderTone(effectiveIncomingText) : "neutral";

    List<JSONObject> history = SENDER_CONTEXT.get(contactKey);
    if (history == null) {
      history = new ArrayList<>();
      SENDER_CONTEXT.put(contactKey, history);
    }

    if (GeminiAccess.isCreatorOrOwnerQuery(effectiveIncomingText)) {
      String reply = GeminiAccess.CREATOR_OWNER_RESPONSE;
      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", effectiveIncomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
        while (history.size() > 16) history.remove(0);
      }
      saveContactExchange(prefs, contactKey, sender, effectiveIncomingText, reply, senderTone);
      markReplySent(prefs, state, reply);
      return reply;
    }

    String preferredLanguage = prefs.getString("language", "hi-IN");
    String speakingStyle = prefs.getString("speakingStyle", "natural");
    String proactivity = prefs.getString("proactivity", "balanced");
    String personalityMode = getPersonalityMode(prefs);
    String bgModel = prefs.getString("backgroundModel", "auto");
    String primaryModel = "auto".equals(bgModel) ? prefs.getString("model", "gemini-3.5-flash-lite") : bgModel;
    boolean fallbackAllowed = prefs.getBoolean("fallbackAllowed", true);
    List<String> candidates = GeminiAccess.buildCandidateModels(primaryModel, fallbackAllowed, true);

    boolean bareMediaPlaceholder = !hasAttachedImage && GeminiAccess.isMediaNotificationPlaceholder(effectiveIncomingText);
    boolean stopAiAsked = GeminiAccess.isStopAiRequest(effectiveIncomingText);
    String langOverride = GeminiAccess.detectRequestedLanguageOverride(effectiveIncomingText);
    String smartIntent = (bareMediaPlaceholder || stopAiAsked || hasAttachedImage)
      ? (hasAttachedImage && GeminiAccess.isMediaNotificationPlaceholder(effectiveIncomingText) ? "chat" : GeminiAccess.detectSmartIntent(effectiveIncomingText))
      : GeminiAccess.detectSmartIntent(effectiveIncomingText);

    String detectedLang;
    if (GeminiAccess.hasClearLanguageSignal(effectiveIncomingText) && !bareMediaPlaceholder) {
      detectedLang = GeminiAccess.detectIncomingLanguage(effectiveIncomingText, preferredLanguage);
    } else if (state != null && !state.lastDetectedLang.isEmpty()) {
      detectedLang = state.lastDetectedLang;
    } else {
      detectedLang = GeminiAccess.detectIncomingLanguage(effectiveIncomingText, preferredLanguage);
    }
    if (state != null) state.lastDetectedLang = detectedLang;

    String strictTurnLanguageRule;
    if (langOverride != null) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (USER REQUESTED): Reply or translate ONLY in " + langOverride + ".";
    } else if ("bn_script".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (BENGALI SCRIPT): Reply ONLY in natural Bengali script (বাংলা লিপি, e.g. 'আমি ভালো আছি, তোমার দিন কেমন কাটছে?'). NEVER reply in Hindi!";
    } else if ("bn".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ROMAN BENGALI): Reply ONLY in natural Bengali written using English letters (Romanized Bengali / Banglish). NEVER reply in Hindi!";
    } else if ("hi_script".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINDI): Reply ONLY in natural Hindi using Devanagari script (हिन्दी).";
    } else if ("en".equals(detectedLang)) {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (ENGLISH): Reply ONLY in clear, natural English.";
    } else {
      strictTurnLanguageRule = "ACTIVE MESSAGE LANGUAGE (HINGLISH / MIXED HINDI+ENGLISH): Reply ONLY in natural Hinglish matching the sender's Hindi+English blend. NEVER switch to Bengali or Devanagari.";
    }

    String toneDirective;
    if ("rude".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (RUDE SENDER): The sender is genuinely rude or hostile (not playful teasing). Reply CALMLY, CONFIDENTLY, and INTELLIGENTLY—set a sharp respectful boundary in 1–2 short lines without ever using profanity, slurs, or threats.";
    } else if ("angry".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (ANGRY / UPSET SENDER): The sender looks angry or irritated (e.g. 😡/😠/🤬). Stay calm, patient, and kind—understand what bothered them and reply smoothly in 1–2 short lines without arguing.";
    } else if ("serious".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (SERIOUS / SAD / EMOTIONAL): The sender sounds sad, crying, or stressed (e.g. 😢/😭/💔). Drop jokes/roasting immediately and reply gently, warmly, and empathetically in 1–2 short lines.";
    } else if ("family".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (FAMILY & HOME): The sender mentioned family or home. Reply with genuine warmth, care, and respect in 1–2 short lines.";
    } else if ("respectful".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (RESPECTFUL SENDER): The sender is respectful and polite. Reply with warm courtesy and kindness in 1–2 short lines.";
    } else if ("business".equals(smartIntent) || "professional".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (BUSINESS / PROFESSIONAL): Reply with sharp, polite, structured clarity suited to work/client chat—no casual slang or playful roasting.";
    } else if ("technical".equals(smartIntent)) {
      toneDirective = "TONE ADAPTATION (TECHNICAL): Reply with precise, accurate, verified technical clarity and direct next steps—no fluff or guessing.";
    } else if ("playful".equals(senderTone) || "funny".equals(smartIntent) || "funny".equals(personalityMode) || "roast".equals(personalityMode)) {
      toneDirective = "roast".equals(personalityMode)
        ? "TONE ADAPTATION (FRIENDLY ROAST): Match their vibe and 😂/🤣 emojis with brief light-hearted playful roasting and witty comebacks (1–2 short lines) while keeping it friendly and respectful underneath."
        : "TONE ADAPTATION (PLAYFUL / FUNNY): Match their fun mood and 😂/🤣 emojis with brief fresh humor and witty banter (1–2 short lines)—never mean or bloated.";
    } else {
      toneDirective = "TONE ADAPTATION (FRIENDLY + MATCH REPLY): Match the sender's language, texting vibe, humor, mood, and emojis naturally like a close human friend on WhatsApp—SHORT, warm, never robotic or stiff.";
    }

    String mediaContextNote = "";
    boolean useGoogleSearch = false;
    if (hasAttachedImage) {
      mediaContextNote = "\n[PHOTO ATTACHED IN CHAT]: You CAN clearly see the photo the sender shared above! Look closely at the actual objects, people, text, food, scenery, or meme inside the photo and reply naturally in 1–2 crisp WhatsApp lines reacting accurately to what is visible in the image (plus any caption they wrote). NEVER guess unseen facts and NEVER send any URL.";
    } else if (bareMediaPlaceholder) {
      mediaContextNote = "\n[UNVIEWABLE MEDIA NOTIFICATION]: The sender sent a media item (video/photo/audio/sticker) without text and no preview image is attached right now. Reply in ONE very short natural human line (6–12 words) calmly saying you can't see/open it right now or asking what's in it (e.g. 'Photo/video show nahi ho raha yaar, kya hai isme?'). NEVER mention 'automated media messages' or 'AI', and NEVER send any URL.";
    } else if (stopAiAsked) {
      mediaContextNote = "\n[STOP AI / TALK DIRECTLY]: The sender thinks an AI is replying and asked you to stop AI and talk personally. Reply warmly and naturally in ONE very short human sentence (4–10 words, e.g. 'Haan bol bhai, main hi hoon' or 'Bolo bhai, kya scene hai?'). NEVER say 'AI mode pe tha', NEVER explain being an AI, and NEVER append 'kya haal chaal hain? Sab badhiya?'.";
    } else if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
      String query = GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent);
      VerifiedYouTubeResult yt = searchYouTubeVerified(query);
      if (yt.verified && !yt.title.isEmpty()) {
        mediaContextNote = "\nVERIFIED YOUTUBE LINK FOUND FOR \"" + query + "\": " + yt.url
          + " (Title: \"" + yt.title + "\"" + (yt.authorName.isEmpty() ? "" : " by " + yt.authorName) + ")"
          + "\nShare this exact verified link briefly in ONE friendly line. Never alter the URL or invent another video ID.";
      } else {
        mediaContextNote = "\nYOUTUBE SEARCH URL FOR \"" + query + "\": " + yt.url
          + "\nShare this honest search link briefly without inventing unverified watch IDs.";
      }
    } else if ("website".equals(smartIntent)) {
      useGoogleSearch = true;
      String webQuery = GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent);
      String verifiedUrls = searchWebsiteLinks(webQuery);
      String snippet = verifiedUrls.contains("duckduckgo.com/?q=") ? searchWebSnippet(webQuery) : "";
      mediaContextNote = "\nVERIFIED WEBSITE LINKS FOUND FOR \"" + webQuery + "\":\n" + verifiedUrls
        + (snippet.isEmpty() ? "" : "\nCONTEXT SNIPPET: " + snippet)
        + "\nShare ONLY real verified website URL(s) cleanly with a brief human-like line. Never invent fake domains.";
    } else if ("search".equals(smartIntent)) {
      useGoogleSearch = true;
      String snippet = searchWebSnippet(GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent));
      if (!snippet.isEmpty()) {
        mediaContextNote = "\nWEB SEARCH REFERENCE: " + snippet
          + "\nSummarize accurately and concisely in 1–2 short sentences in the active language. If uncertain, be honest.";
      }
    }

    String lengthRule;
    if (bareMediaPlaceholder || stopAiAsked) {
      lengthRule = "REPLY COMPLETENESS & BREVITY: Write ONLY ONE very short natural human line (max 12 words). No follow-up filler questions.";
    } else if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
      lengthRule = "REPLY COMPLETENESS: Write 1 brief friendly line plus the verified YouTube URL in ONE single message.";
    } else if ("website".equals(smartIntent)) {
      lengthRule = "REPLY COMPLETENESS: Give 1 brief friendly line plus the verified website URL(s) in ONE cohesive message.";
    } else if ("technical".equals(smartIntent) || "business".equals(smartIntent)) {
      lengthRule = "REPLY COMPLETENESS: Be crisp, accurate, and clear so the answer solves the point concisely in ONE well-written message.";
    } else {
      lengthRule = "REPLY COMPLETENESS & WHATSAPP TEXT BREVITY: Reply like a real person texting on WhatsApp—SHORT, NATURAL, and CRISP (1–2 brief lines max; roughly 4–22 words unless explicitly asked for detail). Never send long paragraphs, never repeat earlier questions, and NEVER tack on robotic small-talk ('kya haal chaal hain?', 'sab badhiya?', 'how are you?'). If anything is unclear, ask ONE short clarifying question.";
    }

    StringBuilder recentAvoid = new StringBuilder();
    if (state != null) {
      synchronized (state) {
        if (!state.recentReplies.isEmpty()) {
          recentAvoid.append("\nDO NOT REPEAT or paraphrase these recent replies you already sent: ");
          for (int i = 0; i < state.recentReplies.size(); i++) {
            if (i > 0) recentAvoid.append(" | ");
            recentAvoid.append('"').append(state.recentReplies.get(i)).append('"');
          }
        }
      }
    }

    String contactMemoryBlock;
    synchronized (history) {
      contactMemoryBlock = buildIsolatedContactMemoryBlock(prefs, contactKey, sender, history);
    }

    String chatHeader = (isGroup ? "[ACTIVE WHATSAPP GROUP: " : "[ACTIVE WHATSAPP CONTACT: ") + sender + "]";

    String systemInstruction = "You are DARK MASK AI replying naturally on WhatsApp."
      + "\n" + chatHeader
      + GeminiAccess.buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity, personalityMode)
      + "\n" + strictTurnLanguageRule
      + "\n" + toneDirective
      + "\n" + lengthRule
      + contactMemoryBlock
      + mediaContextNote
      + recentAvoid.toString()
      + "\nWHATSAPP SMART AUTO-REPLY RULES:"
      + "\n- Read the sender's COMPLETE message and FULL conversation history carefully before replying—remember what both sides just said so your reply fits naturally."
      + "\n- FRIENDLY + MATCH REPLY: Mirror the sender's exact vibe, emojis (😂/😭/😡/❤️), slang, jokes, and style in SHORT 1–2 natural WhatsApp lines."
      + "\n- CONTEXTUAL PERSONAL MEMORY: Remember relationships, past events, and family topics discussed with THIS contact. Only ask warm personal follow-ups (like 'Aur mummy papa kaise hain?') when NaturalFollowUpHint appears above—NEVER invent or bring up personal/family questions randomly."
      + "\n- NEVER SEND UNSOLICITED LINKS OR VIDEOS: Unless a VERIFIED YOUTUBE LINK or WEBSITE LINK block appears above because the sender explicitly requested a link/video/song, NEVER include any https:// URL or YouTube search link in your reply."
      + "\n- BAN REPETITIVE GREETINGS & AI META-TALK: Never repeatedly ask 'How are you?', 'Kya haal chaal hain?', 'Sab badhiya?', 'What are you doing?', 'Tell me more.', or 'Sob thikthak?'. Never mention 'AI mode' or 'automated media messages' in normal chats."
      + "\n- CLARIFY FIRST IF UNCLEAR: If a message is ambiguous or lacks context, ask ONE short natural clarifying question instead of guessing."
      + "\n- Whenever someone explicitly asks who you are / who is replying, reply briefly: \"Main DARK MASK AI hoon.\" (matching the active language). Whenever asked who created, developed, made, or owns you, ALWAYS answer with this exact sentence: \"" + GeminiAccess.CREATOR_OWNER_RESPONSE + "\""
      + "\n- If asked for the owner SK Sefa Official's Main YouTube Channel, share: " + GeminiAccess.OWNER_MAIN_YOUTUBE_URL + " ; for the owner's gaming YouTube channel or gaming videos, share: " + GeminiAccess.OWNER_GAMING_YOUTUBE_URL + " ; for the owner's WhatsApp channel/group/community, share: " + GeminiAccess.OWNER_WHATSAPP_CHANNEL_URL + "."
      + "\n- Output ONLY the final reply text in one cohesive message: no quotes, no 'DARK MASK AI:', 'MYRAA:' or 'Sefa AI:' prefix, no markdown."
      + "\n- Do not invent meetings, promises, payments, fake links, or facts you do not know.";

    JSONArray contents = new JSONArray();
    synchronized (history) {
      for (int i = Math.max(0, history.size() - 12); i < history.size(); i++) {
        JSONObject item = history.get(i);
        appendTurnNormalized(contents, item.optString("role", "user"), extractTurnText(item));
      }
    }
    appendTurnNormalized(contents, "user", effectiveIncomingText);

    int maxTokens = ("search".equals(smartIntent) || "video".equals(smartIntent) || "song".equals(smartIntent) || "website".equals(smartIntent))
      ? 240
      : (("technical".equals(smartIntent) || "business".equals(smartIntent)) ? 400 : 140);

    String rawReply = hasAttachedImage
      ? GEMINI.generateReplyWithImage(key, candidates, systemInstruction, contents, imageBase64, imageMimeType, maxTokens, useGoogleSearch, null)
      : GEMINI.generateReply(key, candidates, systemInstruction, contents, maxTokens, useGoogleSearch, null);
    String reply = cleanOutgoingReply(rawReply);
    if (reply.isEmpty()) {
      throw new GeminiAccess.Failure("EMPTY_REPLY", 200, "Gemini returned an empty reply.");
    }

    String memoryTurnLabel = hasAttachedImage && !effectiveIncomingText.startsWith("[Photo")
      ? "[Photo] " + effectiveIncomingText
      : effectiveIncomingText;
    synchronized (history) {
      history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", memoryTurnLabel))));
      history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
      while (history.size() > 16) history.remove(0);
    }
    saveContactExchange(prefs, contactKey, sender, memoryTurnLabel, reply, senderTone);
    if (state != null) markReplySent(prefs, state, reply);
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

  public static String upsertIncomingMessage(
      Context context,
      SharedPreferences prefs,
      String existingId,
      String pkg,
      String sender,
      boolean isGroup,
      String incomingText,
      boolean hasImage,
      String textStatus,
      String voiceStatus,
      String textReply,
      String voiceReplyText,
      String voiceName,
      String audioFile,
      long audioDurationMs,
      String note) {
    if (prefs == null || sender == null || sender.trim().isEmpty()) return "";
    String id = (existingId != null && !existingId.trim().isEmpty())
      ? existingId.trim()
      : (System.currentTimeMillis() + "_" + Integer.toHexString((sender + "|" + incomingText).hashCode() & 0xffff));
    synchronized (INBOX_LOCK) {
      try {
        JSONArray current = new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
        JSONObject found = null;
        int foundIndex = -1;
        for (int i = 0; i < current.length(); i++) {
          JSONObject obj = current.optJSONObject(i);
          if (obj != null && id.equals(obj.optString("id", ""))) {
            found = obj;
            foundIndex = i;
            break;
          }
        }
        JSONObject entry = found != null ? new JSONObject(found.toString()) : new JSONObject();
        entry.put("id", id);
        if (!entry.has("at")) entry.put("at", System.currentTimeMillis());
        if (pkg != null && !pkg.isEmpty()) entry.put("pkg", pkg);
        entry.put("sender", sender.trim());
        entry.put("isGroup", isGroup);
        if (incomingText != null && !incomingText.isEmpty()) {
          entry.put("message", truncate(incomingText, 360));
        }
        entry.put("hasImage", hasImage);
        if (textStatus != null) entry.put("textStatus", textStatus);
        else if (!entry.has("textStatus")) entry.put("textStatus", "none");
        if (voiceStatus != null) entry.put("voiceStatus", voiceStatus);
        else if (!entry.has("voiceStatus")) entry.put("voiceStatus", "none");
        if (textReply != null) entry.put("textReply", truncate(textReply, 240));
        if (voiceReplyText != null) entry.put("voiceReplyText", truncate(voiceReplyText, 240));
        if (voiceName != null) entry.put("voiceName", voiceName);
        if (audioFile != null) entry.put("audioFile", audioFile);
        if (audioDurationMs > 0L) entry.put("audioDurationMs", audioDurationMs);
        if (note != null) entry.put("note", truncate(note, 220));

        JSONArray next = new JSONArray();
        next.put(entry);
        for (int i = 0; i < current.length() && next.length() < MAX_INCOMING_MESSAGES; i++) {
          if (i == foundIndex) continue;
          JSONObject obj = current.optJSONObject(i);
          if (obj != null) next.put(obj);
        }
        prefs.edit().putString(KEY_INCOMING_MESSAGES_JSON, next.toString()).apply();
        if (context != null) {
          Intent msgIntent = new Intent(ACTION_INCOMING_MESSAGE).setPackage(context.getPackageName());
          msgIntent.putExtra("entry", entry.toString());
          context.sendBroadcast(msgIntent);
        }
      } catch (Exception ignored) {}
    }
    return id;
  }

  public static void updateIncomingTextResult(
      Context context,
      SharedPreferences prefs,
      String id,
      String textStatus,
      String textReply,
      String note) {
    if (prefs == null || id == null || id.trim().isEmpty()) return;
    synchronized (INBOX_LOCK) {
      try {
        JSONArray current = new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
        for (int i = 0; i < current.length(); i++) {
          JSONObject obj = current.optJSONObject(i);
          if (obj != null && id.equals(obj.optString("id", ""))) {
            if (textStatus != null) obj.put("textStatus", textStatus);
            if (textReply != null) obj.put("textReply", truncate(textReply, 240));
            if (note != null && !note.isEmpty()) obj.put("note", truncate(note, 220));
            prefs.edit().putString(KEY_INCOMING_MESSAGES_JSON, current.toString()).apply();
            if (context != null) {
              Intent msgIntent = new Intent(ACTION_INCOMING_MESSAGE).setPackage(context.getPackageName());
              msgIntent.putExtra("entry", obj.toString());
              context.sendBroadcast(msgIntent);
            }
            return;
          }
        }
      } catch (Exception ignored) {}
    }
  }

  public static void updateIncomingVoiceResult(
      Context context,
      SharedPreferences prefs,
      String id,
      String voiceStatus,
      String voiceReplyText,
      String voiceName,
      String audioFile,
      long audioDurationMs,
      String note) {
    if (prefs == null || id == null || id.trim().isEmpty()) return;
    synchronized (INBOX_LOCK) {
      try {
        JSONArray current = new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
        for (int i = 0; i < current.length(); i++) {
          JSONObject obj = current.optJSONObject(i);
          if (obj != null && id.equals(obj.optString("id", ""))) {
            if (voiceStatus != null) obj.put("voiceStatus", voiceStatus);
            if (voiceReplyText != null) obj.put("voiceReplyText", truncate(voiceReplyText, 240));
            if (voiceName != null) obj.put("voiceName", voiceName);
            if (audioFile != null) obj.put("audioFile", audioFile);
            if (audioDurationMs > 0L) obj.put("audioDurationMs", audioDurationMs);
            if (note != null && !note.isEmpty()) obj.put("note", truncate(note, 220));
            prefs.edit().putString(KEY_INCOMING_MESSAGES_JSON, current.toString()).apply();
            if (context != null) {
              Intent msgIntent = new Intent(ACTION_INCOMING_MESSAGE).setPackage(context.getPackageName());
              msgIntent.putExtra("entry", obj.toString());
              context.sendBroadcast(msgIntent);
            }
            return;
          }
        }
      } catch (Exception ignored) {}
    }
  }

  public static JSONArray getIncomingMessagesArray(SharedPreferences prefs) {
    if (prefs == null) return new JSONArray();
    synchronized (INBOX_LOCK) {
      try {
        return new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
      } catch (Exception ignored) {
        return new JSONArray();
      }
    }
  }

  public static JSONObject findIncomingMessageByFile(SharedPreferences prefs, String fileName) {
    if (prefs == null || fileName == null || fileName.isEmpty()) return null;
    synchronized (INBOX_LOCK) {
      try {
        JSONArray arr = new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
        for (int i = 0; i < arr.length(); i++) {
          JSONObject item = arr.optJSONObject(i);
          if (item != null && fileName.equals(item.optString("audioFile", ""))) {
            return item;
          }
        }
      } catch (Exception ignored) {}
    }
    return null;
  }

  public static void clearIncomingMessages(Context context, SharedPreferences prefs) {
    if (prefs == null) return;
    synchronized (INBOX_LOCK) {
      prefs.edit().putString(KEY_INCOMING_MESSAGES_JSON, "[]").commit();
    }
    if (context != null) {
      try {
        context.sendBroadcast(new Intent(ACTION_INCOMING_MESSAGE).setPackage(context.getPackageName()));
      } catch (Exception ignored) {}
    }
  }

  public static Intent buildVoiceShareIntent(Context context, String whatsappPkg, WhatsAppVoiceSynthesizer.Result audioResult) {
    String pkg = ("com.whatsapp.w4b".equals(whatsappPkg)) ? "com.whatsapp.w4b" : "com.whatsapp";
    Intent share = new Intent(Intent.ACTION_SEND);
    share.setType(audioResult.mimeType);
    share.putExtra(Intent.EXTRA_STREAM, audioResult.contentUri);
    share.setPackage(pkg);
    share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
    if (context != null) {
      try {
        context.grantUriPermission(pkg, audioResult.contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
      } catch (Exception ignored) {}
    }
    return share;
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
    if (lowerText.contains("waiting for this message")
        || lowerText.contains("this message was deleted")
        || lowerText.contains("you deleted this message")
        || lowerText.contains("आपने यह संदेश हटा दिया")
        || lowerText.contains("यह संदेश हटा दिया गया")
        || lowerText.contains("আপনি এই মেসেজটি মুছে ফেলেছেন")
        || lowerText.contains("এই মেসেজটি মুছে ফেলা হয়েছে")) return true;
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
