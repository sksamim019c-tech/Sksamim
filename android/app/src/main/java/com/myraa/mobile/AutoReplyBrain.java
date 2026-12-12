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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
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
  public static final String ACTION_CC_DRAFT_READY = "com.myraa.mobile.CC_DRAFT_READY";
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
  public static final String KEY_PERSONALITY_CUSTOM_PROMPT = "personalityCustomPrompt";
  public static final String KEY_REPLY_SPEED = "whatsappReplySpeed";
  public static final String KEY_REPLY_LENGTH = "whatsappReplyLength";
  public static final String KEY_HUMOR_LEVEL = "whatsappHumorLevel";
  public static final String KEY_LANGUAGE_AUTO_DETECT = "whatsappLanguageAutoDetect";
  public static final String KEY_CATCH_UP_MISSED = "whatsappCatchUpMissed";
  public static final String KEY_INCOMING_CAPTURE_ENABLED = "whatsappIncomingCaptureEnabled";
  public static final String KEY_INCOMING_MESSAGES_JSON = "wa_incoming_messages_v1";
  public static final String KEY_AI_MAX_ENABLED = "whatsappAiMaxEnabled";
  public static final String KEY_CC_DRAFT_MODE_ENABLED = "whatsappCcDraftModeEnabled";
  public static final String KEY_CC_PENDING_DRAFTS_JSON = "wa_cc_pending_drafts_v1";
  public static final String KEY_DAILY_DIGEST_ENABLED = "whatsappDailyDigestEnabled";
  public static final String KEY_LAST_DIGEST_DATE = "wa_last_digest_date";
  public static final String KEY_SCHEDULE_JSON = "wa_schedule_v1";
  public static final String KEY_TEMPLATES_JSON = "wa_templates_v1";
  public static final String KEY_CONTACT_RULES_JSON = "wa_contact_rules_v1";
  public static final String KEY_ANALYTICS_JSON = "wa_analytics_v1";
  public static final String KEY_RETRY_QUEUE_JSON = "wa_retry_queue_v1";
  public static final String KEY_REPLIED_IDS_JSON = "wa_replied_msg_ids_v1";
  public static final String DEFAULT_AUTOREPLY_TONE = "mirror";
  private static final String KEY_CONTACT_MEMORY_JSON = "wa_contact_memory_v1";
  private static final String KEY_DEDUP_STATE_JSON = "wa_dedup_v1";

  private static final long DUPLICATE_TEXT_WINDOW_MS = 45000L;
  private static final long ECHO_WINDOW_MS = 90000L;
  private static final long SKIP_LOG_DEDUP_MS = 60000L;
  private static final long CC_DRAFT_TTL_MS = 48L * 60L * 60L * 1000L;
  private static final int MAX_MEMORY_CONTACTS = 40;
  private static final int MAX_DEDUP_CHATS = 64;
  private static final int MAX_REPLIED_FINGERPRINTS = 220;
  private static final int MAX_RETRY_ITEMS = 25;
  private static final int MAX_CC_PENDING_DRAFTS = 40;
  private static final int MAX_PERSISTED_TURNS = 32;
  private static final int MAX_INCOMING_MESSAGES = 80;
  private static final int MAX_LOGS = 60;

  public static final class PendingCcDraft {
    public final String chatKey;
    public final String sender;
    public final String incomingText;
    public final String replyText;
    public final String incomingId;
    public final long savedAt;
    public PendingCcDraft(String chatKey, String sender, String incomingText, String replyText, String incomingId, long savedAt) {
      this.chatKey = chatKey == null ? "" : chatKey;
      this.sender = sender == null ? "" : sender;
      this.incomingText = incomingText == null ? "" : incomingText;
      this.replyText = replyText == null ? "" : replyText;
      this.incomingId = incomingId == null ? "" : incomingId;
      this.savedAt = savedAt;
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

  public interface HoldReplyCallback {
    void onHold(String holdText);
  }

  public static final class PhotoLogMetadata {
    public final int origWidth;
    public final int origHeight;
    public final int sentWidth;
    public final int sentHeight;
    public final boolean fullImage;
    public final String source;
    public String logSummary = "";

    public PhotoLogMetadata(int origWidth, int origHeight, int sentWidth, int sentHeight, boolean fullImage, String source) {
      this.origWidth = origWidth;
      this.origHeight = origHeight;
      this.sentWidth = sentWidth;
      this.sentHeight = sentHeight;
      this.fullImage = fullImage;
      this.source = source == null ? "" : source;
    }

    public String formatLogNote() {
      StringBuilder sb = new StringBuilder();
      sb.append("Photo width=").append(sentWidth > 0 ? sentWidth : origWidth)
        .append(" height=").append(sentHeight > 0 ? sentHeight : origHeight)
        .append(" fullImage=").append(fullImage);
      if (origWidth > 0 && origHeight > 0 && (origWidth != sentWidth || origHeight != sentHeight)) {
        sb.append(" (orig ").append(origWidth).append("x").append(origHeight).append(")");
      }
      if (logSummary != null && !logSummary.trim().isEmpty()) {
        sb.append(" — ").append(logSummary.trim());
      }
      return sb.toString();
    }
  }

  public static final class ChatState {
    String storageKey = "";
    boolean inFlight;
    long lastMsgTimestamp;
    long lastHandledAt;
    long lastRepliedAt;
    String lastIncomingNormalized = "";
    String lastMediaDedupKey = "";
    String lastSentReplyNormalized = "";
    String lastDetectedLang = "";
    long prevMsgTimestamp;
    long prevHandledAt;
    String prevIncomingNormalized = "";
    String prevDetectedLang = "";
    String lastStarterPhrase = "";
    volatile String lastRuleMatchNote = "";
    volatile String lastSafetyNote = "";
    volatile java.io.File lastVideoFile = null;
    volatile String lastVideoFallbackUrl = "";
    volatile String lastVideoLogNote = "";
    final List<String> recentReplies = new ArrayList<>();
    final List<Boolean> recentQuestionFlags = new ArrayList<>();
  }

  private static final GeminiAccess GEMINI = new GeminiAccess();
  private static final Object DEDUP_LOCK = new Object();
  private static final Object MEMORY_LOCK = new Object();
  private static final Object INBOX_LOCK = new Object();
  private static final Object ANALYTICS_LOCK = new Object();
  private static final Object QUEUE_LOCK = new Object();
  private static final Object RULES_LOCK = new Object();
  private static final Object CC_DRAFT_LOCK = new Object();
  private static final Map<String, ChatState> CHAT_STATES = new ConcurrentHashMap<>();
  private static final Map<String, ExecutorService> CHAT_SERIAL_EXECUTORS = new ConcurrentHashMap<>();
  private static final ScheduledExecutorService HOLD_SCHEDULER = Executors.newSingleThreadScheduledExecutor();
  private static final Map<String, List<JSONObject>> SENDER_CONTEXT = new ConcurrentHashMap<>();
  private static final Map<String, Long> RECENT_SKIP_LOGS = new ConcurrentHashMap<>();
  private static final Map<String, List<Long>> UNKNOWN_FLOOD_TIMES = new ConcurrentHashMap<>();
  private static final Map<String, Boolean> SAVED_CONTACT_CACHE = new ConcurrentHashMap<>();
  private static final Map<String, List<String>> CONTACT_ALIAS_CACHE = new ConcurrentHashMap<>();
  private static final class RecentMediaPayload {
    final String base64;
    final String mimeType;
    final long savedAtMs;
    RecentMediaPayload(String base64, String mimeType, long savedAtMs) {
      this.base64 = base64;
      this.mimeType = mimeType;
      this.savedAtMs = savedAtMs;
    }
  }

  private static final long RECENT_MEDIA_TTL_MS = 5L * 60L * 1000L;
  private static final Map<String, RecentMediaPayload> RECENT_SENDER_MEDIA = new ConcurrentHashMap<>();
  private static final Pattern YT_VIDEO_ID_PATTERN = Pattern.compile("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"");
  private static final Pattern DDG_UDDG_PATTERN = Pattern.compile("uddg=([^&\"'<>\\s]+)");

  private AutoReplyBrain() {}

  /** Submit a per-chat task into a dedicated single-thread FIFO queue so concurrent messages in the same chat run sequentially in order without dropping. */
  public static void submitChatTask(String chatKey, Runnable task) {
    if (task == null) return;
    String key = normalizeDedupStorageKey(chatKey);
    if (key.isEmpty()) key = "default";
    ExecutorService exec = CHAT_SERIAL_EXECUTORS.get(key);
    if (exec == null || exec.isShutdown()) {
      ExecutorService created = Executors.newSingleThreadExecutor();
      ExecutorService prev = CHAT_SERIAL_EXECUTORS.putIfAbsent(key, created);
      if (prev != null && !prev.isShutdown()) {
        created.shutdown();
        exec = prev;
      } else {
        exec = created;
      }
      if (CHAT_SERIAL_EXECUTORS.size() > 64) {
        Iterator<Map.Entry<String, ExecutorService>> it = CHAT_SERIAL_EXECUTORS.entrySet().iterator();
        while (it.hasNext() && CHAT_SERIAL_EXECUTORS.size() > 48) {
          Map.Entry<String, ExecutorService> entry = it.next();
          if (!key.equals(entry.getKey())) {
            try { entry.getValue().shutdown(); } catch (Exception ignored) {}
            it.remove();
          }
        }
      }
    }
    exec.execute(task);
  }

  private static void cacheRecentVisualMedia(String contactKey, String base64, String mimeType) {
    if (contactKey == null || contactKey.isEmpty() || base64 == null || base64.trim().isEmpty()) return;
    if (mimeType != null && mimeType.toLowerCase(Locale.ROOT).startsWith("audio/")) return;
    long now = System.currentTimeMillis();
    RECENT_SENDER_MEDIA.put(contactKey, new RecentMediaPayload(base64.trim(), mimeType == null ? "image/jpeg" : mimeType, now));
    if (RECENT_SENDER_MEDIA.size() > 24) {
      Iterator<Map.Entry<String, RecentMediaPayload>> it = RECENT_SENDER_MEDIA.entrySet().iterator();
      while (it.hasNext()) {
        Map.Entry<String, RecentMediaPayload> entry = it.next();
        if ((now - entry.getValue().savedAtMs) > RECENT_MEDIA_TTL_MS) {
          it.remove();
        }
      }
    }
  }

  private static RecentMediaPayload resolveRecentVisualMedia(String contactKey) {
    if (contactKey == null || contactKey.isEmpty()) return null;
    RecentMediaPayload payload = RECENT_SENDER_MEDIA.get(contactKey);
    if (payload == null) return null;
    if ((System.currentTimeMillis() - payload.savedAtMs) > RECENT_MEDIA_TTL_MS) {
      RECENT_SENDER_MEDIA.remove(contactKey);
      return null;
    }
    return payload;
  }

  public static boolean asksForMediaDetails(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.toLowerCase(Locale.ROOT).trim();
    return lower.contains("what is this")
      || lower.contains("what is that")
      || lower.contains("what's this")
      || lower.contains("whats this")
      || lower.contains("who is this")
      || lower.contains("who's this")
      || lower.contains("what does it say")
      || lower.contains("what does this say")
      || lower.contains("read this")
      || lower.contains("explain")
      || lower.contains("describe")
      || lower.contains("detail")
      || lower.contains("details")
      || lower.contains("tell me about")
      || lower.contains("what is in")
      || lower.contains("what's in")
      || lower.contains("kya hai")
      || lower.contains("ye kya")
      || lower.contains("yeh kya")
      || lower.contains("iska matlab")
      || lower.contains("kya likha")
      || lower.contains("batao")
      || lower.contains("samjhao")
      || lower.contains("kaun hai")
      || lower.contains("kon hai")
      || lower.contains("eta ki")
      || lower.contains("ki likha")
      || lower.contains("ki ache")
      || lower.contains("bishod")
      || lower.contains("\u0915\u094d\u092f\u093e \u0939\u0948")
      || lower.contains("\u0915\u094d\u092f\u093e \u0932\u093f\u0916\u093e")
      || lower.contains("\u092c\u0924\u093e\u0913")
      || lower.contains("\u0938\u092e\u091d\u093e\u0913")
      || lower.contains("\u098f\u099f\u09be \u0995\u09bf")
      || lower.contains("\u098f\u099f\u09be \u0995\u09c0")
      || lower.contains("\u0995\u09bf \u09b2\u09c7\u0996\u09be")
      || lower.contains("\u0648\u0634 \u0647\u0630\u0627")
      || lower.contains("\u0645\u0627 \u0647\u0630\u0627")
      || lower.contains("\u0627\u064a\u0634 \u0647\u0630\u0627")
      || lower.contains("\u0627\u0634\u0631\u062d")
      || lower.contains("\u062a\u0641\u0627\u0635\u064a\u0644")
      || lower.contains("\u0645\u0627\u0630\u0627 \u064a\u0642\u0648\u0644");
  }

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

  public static boolean isIncomingCaptureEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_INCOMING_CAPTURE_ENABLED, true);
  }

  public static String normalizeReplySpeed(String raw) {
    if ("balanced".equals(raw) || "thoughtful".equals(raw)) {
      return raw;
    }
    return "instant";
  }

  public static String getReplySpeed(SharedPreferences prefs) {
    if (prefs == null) return "instant";
    return normalizeReplySpeed(prefs.getString(KEY_REPLY_SPEED, "instant"));
  }

  public static String normalizeReplyLength(String raw) {
    if ("short".equals(raw) || "detailed".equals(raw)) {
      return raw;
    }
    return "match";
  }

  public static String getReplyLength(SharedPreferences prefs) {
    if (prefs == null) return "match";
    return normalizeReplyLength(prefs.getString(KEY_REPLY_LENGTH, "match"));
  }

  public static String normalizeHumorLevel(String raw) {
    if ("off".equals(raw) || "fun".equals(raw)) {
      return raw;
    }
    return "light";
  }

  public static String getHumorLevel(SharedPreferences prefs) {
    if (prefs == null) return "light";
    return normalizeHumorLevel(prefs.getString(KEY_HUMOR_LEVEL, "light"));
  }

  public static boolean isLanguageAutoDetectEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_LANGUAGE_AUTO_DETECT, true);
  }

  public static boolean isCatchUpMissedEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_CATCH_UP_MISSED, true);
  }

  public static boolean isAiMaxEnabled(SharedPreferences prefs) {
    if (prefs == null) return true;
    return prefs.getBoolean(KEY_AI_MAX_ENABLED, prefs.getBoolean("whatsappAutoReplyEnabled", true));
  }

  public static boolean isCcDraftModeEnabled(SharedPreferences prefs) {
    return prefs != null && prefs.getBoolean(KEY_CC_DRAFT_MODE_ENABLED, false);
  }

  public static boolean isDailyDigestEnabled(SharedPreferences prefs) {
    return prefs == null || prefs.getBoolean(KEY_DAILY_DIGEST_ENABLED, true);
  }

  public static String getPersonalityMode(SharedPreferences prefs) {
    if (prefs == null) return DEFAULT_AUTOREPLY_TONE;
    return GeminiAccess.normalizePersonalityMode(prefs.getString(KEY_PERSONALITY_MODE, DEFAULT_AUTOREPLY_TONE));
  }

  public static String getPersonalityCustomPrompt(SharedPreferences prefs) {
    if (prefs == null) return "";
    String val = prefs.getString(KEY_PERSONALITY_CUSTOM_PROMPT, "");
    return val == null ? "" : val.trim();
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

  public static String extractNormalizedPhoneLast10(String raw) {
    if (raw == null) return "";
    String digits = raw.replaceAll("\\D+", "");
    if (digits.length() < 7) return "";
    return digits.length() > 10 ? digits.substring(digits.length() - 10) : digits;
  }

  private static List<String> buildSenderAliasSet(Context context, String rawNameOrNumber) {
    List<String> aliases = new ArrayList<>();
    if (rawNameOrNumber == null || rawNameOrNumber.trim().isEmpty()) return aliases;
    String norm = normalizeForDedup(rawNameOrNumber);
    if (!norm.isEmpty()) aliases.add(norm);
    String last10 = extractNormalizedPhoneLast10(rawNameOrNumber);
    if (!last10.isEmpty() && !aliases.contains(last10)) aliases.add(last10);
    if (context == null || context.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      return aliases;
    }
    String cacheKey = norm + "|" + last10;
    List<String> cached = CONTACT_ALIAS_CACHE.get(cacheKey);
    if (cached != null) {
      for (int i = 0; i < cached.size(); i++) {
        String a = cached.get(i);
        if (!aliases.contains(a)) aliases.add(a);
      }
      return aliases;
    }
    List<String> resolved = new ArrayList<>();
    android.database.Cursor c = null;
    try {
      if (!last10.isEmpty()) {
        android.net.Uri uri = android.net.Uri.withAppendedPath(
          android.provider.ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
          android.net.Uri.encode(rawNameOrNumber.trim())
        );
        c = context.getContentResolver().query(
          uri,
          new String[] { android.provider.ContactsContract.PhoneLookup.DISPLAY_NAME },
          null, null, null
        );
        while (c != null && c.moveToNext()) {
          String dn = normalizeForDedup(c.getString(0));
          if (!dn.isEmpty() && !resolved.contains(dn)) resolved.add(dn);
        }
      } else {
        c = context.getContentResolver().query(
          android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
          new String[] {
            android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER
          },
          android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ?",
          new String[] { "%" + rawNameOrNumber.trim() + "%" },
          null
        );
        while (c != null && c.moveToNext()) {
          String dn = normalizeForDedup(c.getString(0));
          String numLast10 = extractNormalizedPhoneLast10(c.getString(1));
          if (!dn.isEmpty() && !resolved.contains(dn)) resolved.add(dn);
          if (!numLast10.isEmpty() && !resolved.contains(numLast10)) resolved.add(numLast10);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (c != null) c.close();
    }
    if (CONTACT_ALIAS_CACHE.size() > 160) CONTACT_ALIAS_CACHE.clear();
    CONTACT_ALIAS_CACHE.put(cacheKey, resolved);
    for (int i = 0; i < resolved.size(); i++) {
      String a = resolved.get(i);
      if (!aliases.contains(a)) aliases.add(a);
    }
    return aliases;
  }

  private static boolean doesAliasSetMatchRuleTarget(List<String> aliases, String ruleRaw) {
    if (aliases == null || aliases.isEmpty() || ruleRaw == null) return false;
    String ruleNorm = normalizeForDedup(ruleRaw);
    String ruleLast10 = extractNormalizedPhoneLast10(ruleRaw);
    for (int i = 0; i < aliases.size(); i++) {
      String alias = aliases.get(i);
      if (alias == null || alias.isEmpty()) continue;
      if (!ruleLast10.isEmpty()) {
        String aliasLast10 = extractNormalizedPhoneLast10(alias);
        if (!aliasLast10.isEmpty() && aliasLast10.equals(ruleLast10)) return true;
      }
      if (!ruleNorm.isEmpty()) {
        if (alias.equals(ruleNorm)) return true;
        if (ruleLast10.isEmpty() && ruleNorm.length() >= 2 && (alias.contains(ruleNorm) || ruleNorm.contains(alias))) {
          return true;
        }
      }
    }
    return false;
  }

  public static boolean isConversationAllowed(SharedPreferences prefs, String primaryName, String secondaryName) {
    return isConversationAllowed(null, prefs, primaryName, secondaryName);
  }

  public static boolean isConversationAllowed(Context context, SharedPreferences prefs, String primaryName, String secondaryName) {
    String mode = getConversationRuleMode(prefs);
    if ("all".equals(mode)) return true;
    List<String> selected = parseSelectedContacts(prefs);
    if ("only_selected".equals(mode) && selected.isEmpty()) return false;
    if ("except_selected".equals(mode) && selected.isEmpty()) return true;

    List<String> primaryAliases = buildSenderAliasSet(context, primaryName);
    List<String> secondaryAliases = buildSenderAliasSet(context, secondaryName);
    boolean matched = false;
    for (int i = 0; i < selected.size(); i++) {
      String rule = selected.get(i);
      if (rule.isEmpty()) continue;
      if (doesAliasSetMatchRuleTarget(primaryAliases, rule) || doesAliasSetMatchRuleTarget(secondaryAliases, rule)) {
        matched = true;
        break;
      }
    }
    return "only_selected".equals(mode) ? matched : !matched;
  }

  private static String buildMessageFingerprint(String chatOrSenderKey, long msgTimestamp, String normIncoming) {
    String cleanChat = normalizeDedupStorageKey(chatOrSenderKey);
    String cleanText = normIncoming == null ? "" : normIncoming;
    return cleanChat + "|" + Math.max(0L, msgTimestamp) + "|" + Integer.toHexString(cleanText.hashCode()) + ":" + cleanText.length();
  }

  private static boolean hasRepliedFingerprintLocked(SharedPreferences prefs, String fingerprint) {
    if (prefs == null || fingerprint == null || fingerprint.isEmpty()) return false;
    try {
      JSONObject map = new JSONObject(prefs.getString(KEY_REPLIED_IDS_JSON, "{}"));
      return map.has(fingerprint);
    } catch (Exception ignored) {
      return false;
    }
  }

  private static void recordRepliedFingerprintLocked(SharedPreferences prefs, String fingerprint) {
    if (prefs == null || fingerprint == null || fingerprint.isEmpty()) return;
    try {
      JSONObject map = new JSONObject(prefs.getString(KEY_REPLIED_IDS_JSON, "{}"));
      map.put(fingerprint, System.currentTimeMillis());
      while (map.length() > MAX_REPLIED_FINGERPRINTS) {
        String oldestKey = null;
        long oldestTs = Long.MAX_VALUE;
        Iterator<String> keys = map.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          long ts = map.optLong(k, 0L);
          if (ts < oldestTs) {
            oldestTs = ts;
            oldestKey = k;
          }
        }
        if (oldestKey != null) map.remove(oldestKey);
        else break;
      }
      prefs.edit().putString(KEY_REPLIED_IDS_JSON, map.toString()).apply();
    } catch (Exception ignored) {}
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
    return acquireIncomingSlot(prefs, primaryKey, secondaryKey, incomingText, msgTimestamp, confirmedNewTurn, "");
  }

  public static ChatState acquireIncomingSlot(
      SharedPreferences prefs,
      String primaryKey,
      String secondaryKey,
      String incomingText,
      long msgTimestamp,
      boolean confirmedNewTurn,
      String mediaDedupKey) {
    String norm = normalizeForDedup(incomingText);
    if (norm.isEmpty()) return null;
    String mediaKey = mediaDedupKey == null ? "" : mediaDedupKey.trim();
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
      String fpCanonical = buildMessageFingerprint(state.storageKey, msgTimestamp, norm + (mediaKey.isEmpty() ? "" : "|" + mediaKey));
      String fpPrimary = primaryKey != null ? buildMessageFingerprint(primaryKey, msgTimestamp, norm + (mediaKey.isEmpty() ? "" : "|" + mediaKey)) : "";
      if (duplicateProtection && msgTimestamp > 0) {
        if (hasRepliedFingerprintLocked(prefs, fpCanonical) || (!fpPrimary.isEmpty() && hasRepliedFingerprintLocked(prefs, fpPrimary))) {
          return null;
        }
      }
      boolean distinctMediaAttachment = !mediaKey.isEmpty() && !mediaKey.equals(state.lastMediaDedupKey);
      boolean sameIncomingText = norm.equals(state.lastIncomingNormalized) && !distinctMediaAttachment;
      boolean alreadyRepliedSinceLast = state.lastRepliedAt >= state.lastHandledAt && state.lastRepliedAt > 0L;
      if (duplicateProtection) {
        boolean staleTimestampSameText = msgTimestamp > 0
          && state.lastMsgTimestamp > 0
          && msgTimestamp <= state.lastMsgTimestamp
          && sameIncomingText;
        if (staleTimestampSameText) {
          return null;
        }
        if (msgTimestamp == 0L && sameIncomingText && alreadyRepliedSinceLast) {
          if (!confirmedNewTurn || (now - state.lastRepliedAt) < 1200L) {
            return null;
          }
        }
        boolean isTimestampedNewer = msgTimestamp > 0 && (state.lastMsgTimestamp == 0 || msgTimestamp > state.lastMsgTimestamp);
        boolean allowRepeatAfterReply = (isTimestampedNewer || confirmedNewTurn) && alreadyRepliedSinceLast;
        if (!allowRepeatAfterReply
            && sameIncomingText
            && (now - state.lastHandledAt) < DUPLICATE_TEXT_WINDOW_MS) {
          return null;
        }
      } else {
        if (sameIncomingText && (now - state.lastHandledAt) < 1200L) {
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
      state.lastMediaDedupKey = mediaKey;
      state.lastHandledAt = now;
      persistDedupChatState(prefs, state);
      return state;
    }
  }

  public static boolean wasMessageAlreadyReplied(SharedPreferences prefs, String chatKey, String incomingText) {
    return wasMessageAlreadyReplied(prefs, chatKey, incomingText, 0L);
  }

  public static boolean wasMessageAlreadyReplied(SharedPreferences prefs, String chatKey, String incomingText, long msgTimestamp) {
    String norm = normalizeForDedup(incomingText);
    if (norm.isEmpty()) return false;
    synchronized (DEDUP_LOCK) {
      ChatState state = resolveSharedChatState(prefs, chatKey, null);
      if (state.inFlight) return true;
      if (msgTimestamp > 0) {
        String fpCanonical = buildMessageFingerprint(state.storageKey, msgTimestamp, norm);
        String fpChat = buildMessageFingerprint(chatKey, msgTimestamp, norm);
        if (hasRepliedFingerprintLocked(prefs, fpCanonical) || hasRepliedFingerprintLocked(prefs, fpChat)) {
          return true;
        }
      }
      if (!state.lastSentReplyNormalized.isEmpty() && norm.equals(state.lastSentReplyNormalized)) return true;
      return norm.equals(state.lastIncomingNormalized) && state.lastRepliedAt >= state.lastHandledAt && state.lastRepliedAt > 0L;
    }
  }

  public static boolean shouldCatchUpOpenChat(
      SharedPreferences prefs,
      String chatKey,
      String sender,
      String incomingText,
      boolean hasUnreadDivider) {
    boolean ccMode = isCcDraftModeEnabled(prefs);
    if (!ccMode && !isCatchUpMissedEnabled(prefs)) return false;
    if (wasMessageAlreadyReplied(prefs, chatKey, incomingText, 0L)) return false;
    if (hasUnreadDivider) return true;
    // Also catch up if this exact latest message from this sender was captured as pending or failed in the inbox.
    if (prefs == null || sender == null) return false;
    String normSender = normalizeForDedup(sender);
    String normIncoming = normalizeForDedup(incomingText);
    synchronized (INBOX_LOCK) {
      try {
        JSONArray arr = new JSONArray(prefs.getString(KEY_INCOMING_MESSAGES_JSON, "[]"));
        for (int i = 0; i < Math.min(arr.length(), 25); i++) {
          JSONObject obj = arr.optJSONObject(i);
          if (obj == null) continue;
          if (!normSender.equals(normalizeForDedup(obj.optString("sender", "")))) continue;
          String msgNorm = normalizeForDedup(obj.optString("message", ""));
          String status = obj.optString("textStatus", "none");
          if (normIncoming.equals(msgNorm) && ("pending".equals(status) || "failed".equals(status) || "none".equals(status))) {
            return true;
          }
          break;
        }
      } catch (Exception ignored) {}
    }
    return false;
  }

  public static void savePendingCcDraft(
      Context context,
      SharedPreferences prefs,
      String chatKey,
      String sender,
      String incomingText,
      String replyText,
      String incomingId) {
    if (prefs == null || replyText == null || replyText.trim().isEmpty()) return;
    String normChatKey = normalizeDedupStorageKey(chatKey);
    String normSender = normalizeForDedup(sender);
    if (normChatKey.isEmpty() && normSender.isEmpty()) return;
    String storageKey = !normChatKey.isEmpty() ? normChatKey : normSender;
    long now = System.currentTimeMillis();
    synchronized (CC_DRAFT_LOCK) {
      try {
        JSONObject store = new JSONObject(prefs.getString(KEY_CC_PENDING_DRAFTS_JSON, "{}"));
        prunePendingCcDraftsLocked(store, now);
        JSONObject entry = new JSONObject()
          .put("chatKey", normChatKey)
          .put("normSender", normSender)
          .put("sender", sender == null ? "" : sender.trim())
          .put("incomingText", incomingText == null ? "" : truncate(incomingText, 360))
          .put("normIncoming", normalizeForDedup(incomingText))
          .put("replyText", replyText.trim())
          .put("incomingId", incomingId == null ? "" : incomingId)
          .put("savedAt", now);
        store.put(storageKey, entry);
        while (store.length() > MAX_CC_PENDING_DRAFTS) {
          String oldestKey = null;
          long oldestTs = Long.MAX_VALUE;
          Iterator<String> keys = store.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            if (k.equals(storageKey)) continue;
            JSONObject obj = store.optJSONObject(k);
            long ts = obj != null ? obj.optLong("savedAt", 0L) : 0L;
            if (ts < oldestTs) {
              oldestTs = ts;
              oldestKey = k;
            }
          }
          if (oldestKey != null) store.remove(oldestKey);
          else break;
        }
        prefs.edit().putString(KEY_CC_PENDING_DRAFTS_JSON, store.toString()).commit();
      } catch (Exception ignored) {}
    }
    if (context != null) {
      try {
        Intent readyIntent = new Intent(ACTION_CC_DRAFT_READY).setPackage(context.getPackageName());
        readyIntent.putExtra("chatKey", normChatKey);
        readyIntent.putExtra("sender", sender == null ? "" : sender);
        context.sendBroadcast(readyIntent);
      } catch (Exception ignored) {}
    }
  }

  public static PendingCcDraft getPendingCcDraft(SharedPreferences prefs, String chatKey, String sender) {
    if (prefs == null) return null;
    String normChatKey = normalizeDedupStorageKey(chatKey);
    String normSender = normalizeForDedup(sender);
    long now = System.currentTimeMillis();
    synchronized (CC_DRAFT_LOCK) {
      try {
        JSONObject store = new JSONObject(prefs.getString(KEY_CC_PENDING_DRAFTS_JSON, "{}"));
        if (store.length() == 0) return null;
        JSONObject matched = !normChatKey.isEmpty() ? store.optJSONObject(normChatKey) : null;
        if (matched == null && !normSender.isEmpty()) {
          Iterator<String> keys = store.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            JSONObject candidate = store.optJSONObject(k);
            if (candidate == null) continue;
            if (normSender.equals(candidate.optString("normSender", ""))
                || normSender.equals(normalizeForDedup(candidate.optString("sender", "")))) {
              matched = candidate;
              break;
            }
          }
        }
        if (matched == null) return null;
        long savedAt = matched.optLong("savedAt", 0L);
        if (savedAt > 0L && (now - savedAt) > CC_DRAFT_TTL_MS) {
          clearPendingCcDraft(prefs, chatKey, sender);
          return null;
        }
        String reply = matched.optString("replyText", "");
        if (reply.isEmpty()) return null;
        return new PendingCcDraft(
          matched.optString("chatKey", normChatKey),
          matched.optString("sender", sender),
          matched.optString("incomingText", ""),
          reply,
          matched.optString("incomingId", ""),
          savedAt
        );
      } catch (Exception ignored) {
        return null;
      }
    }
  }

  public static boolean hasPendingCcDraftForIncoming(
      SharedPreferences prefs,
      String chatKey,
      String sender,
      String incomingText) {
    PendingCcDraft draft = getPendingCcDraft(prefs, chatKey, sender);
    if (draft == null) return false;
    String normIn = normalizeForDedup(incomingText);
    return !normIn.isEmpty() && normIn.equals(normalizeForDedup(draft.incomingText));
  }

  public static void clearPendingCcDraft(SharedPreferences prefs, String chatKey, String sender) {
    if (prefs == null) return;
    String normChatKey = normalizeDedupStorageKey(chatKey);
    String normSender = normalizeForDedup(sender);
    synchronized (CC_DRAFT_LOCK) {
      try {
        JSONObject store = new JSONObject(prefs.getString(KEY_CC_PENDING_DRAFTS_JSON, "{}"));
        if (store.length() == 0) return;
        boolean changed = false;
        if (!normChatKey.isEmpty() && store.has(normChatKey)) {
          store.remove(normChatKey);
          changed = true;
        }
        if (!normSender.isEmpty()) {
          List<String> toRemove = new ArrayList<>();
          Iterator<String> keys = store.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            JSONObject obj = store.optJSONObject(k);
            if (obj == null) continue;
            if (normSender.equals(obj.optString("normSender", ""))
                || normSender.equals(normalizeForDedup(obj.optString("sender", "")))) {
              toRemove.add(k);
            }
          }
          for (int i = 0; i < toRemove.size(); i++) {
            store.remove(toRemove.get(i));
            changed = true;
          }
        }
        if (changed) {
          prefs.edit().putString(KEY_CC_PENDING_DRAFTS_JSON, store.toString()).commit();
        }
      } catch (Exception ignored) {}
    }
  }

  private static void prunePendingCcDraftsLocked(JSONObject store, long now) {
    if (store == null) return;
    List<String> expired = new ArrayList<>();
    Iterator<String> keys = store.keys();
    while (keys.hasNext()) {
      String k = keys.next();
      JSONObject obj = store.optJSONObject(k);
      long savedAt = obj == null ? 0L : obj.optLong("savedAt", 0L);
      if (obj == null || (savedAt > 0L && (now - savedAt) > CC_DRAFT_TTL_MS)) {
        expired.add(k);
      }
    }
    for (int i = 0; i < expired.size(); i++) {
      store.remove(expired.get(i));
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
      if (state.lastMsgTimestamp > 0 && !state.lastIncomingNormalized.isEmpty()) {
        recordRepliedFingerprintLocked(prefs, buildMessageFingerprint(state.storageKey, state.lastMsgTimestamp, state.lastIncomingNormalized));
      }
      persistDedupChatState(prefs, state);
    }
    synchronized (state) {
      state.recentReplies.add(reply);
      while (state.recentReplies.size() > 6) state.recentReplies.remove(0);
      state.lastStarterPhrase = extractStarterPhrase(reply);
      state.recentQuestionFlags.add(Boolean.valueOf(reply.indexOf('?') >= 0));
      while (state.recentQuestionFlags.size() > 3) state.recentQuestionFlags.remove(0);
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

  public static boolean isDeletedMessagePlaceholder(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.trim().toLowerCase(Locale.ROOT);
    return lower.contains("this message was deleted")
      || lower.contains("you deleted this message")
      || lower.contains("आपने यह संदेश हटा दिया")
      || lower.contains("यह संदेश हटा दिया गया")
      || lower.contains("यह संदेश हटाया गया")
      || lower.contains("আপনি এই মেসেজটি মুছে ফেলেছেন")
      || lower.contains("এই মেসেজটি মুছে ফেলা হয়েছে")
      || lower.contains("এই বার্তাটি মুছে ফেলা হয়েছে")
      || lower.contains("تم حذف هذه الرسالة")
      || lower.contains("حذفت هذه الرسالة");
  }

  public static boolean isOtpOrBankMessage(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    boolean hasOtpDigits = Pattern.compile("\\b\\d{4,8}\\b").matcher(text).find();
    boolean looksOtp = hasOtpDigits
      && lower.matches(".*\\b(otp|one[\\s-]?time[\\s-]?password|verification\\s+code|auth\\s+code|security\\s+code|login\\s+code|passcode|pin|cvv|do\\s+not\\s+share|never\\s+share)\\b.*");
    boolean looksBankAlert = lower.matches(".*\\b(debited|credited|a/c|acct|account\\s+(?:no|xx|\\*+)|upi\\s+ref|txn|transaction\\s+(?:of|alert|id|ref)|avbl\\s+bal|available\\s+balance|clear\\s+bal|spent\\s+on\\s+(?:your\\s+)?card|neft|imps|rtgs|bank\\s+alert)\\b.*")
      && (Pattern.compile("(?:inr|rs\\.?|₹|\\$|usd|aed|sar)\\s*[\\d,]+", Pattern.CASE_INSENSITIVE).matcher(text).find()
          || Pattern.compile("\\b(xx+\\d{2,4}|\\*+\\d{2,4})\\b", Pattern.CASE_INSENSITIVE).matcher(text).find());
    return looksOtp || looksBankAlert;
  }

  public static boolean isPrivatePersonalInfoRequest(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    boolean asksSensitiveCred = lower.matches(".*\\b(otp|one[\\s-]?time[\\s-]?password|password|passcode|pin\\s*code|atm\\s*pin|upi\\s*pin|cvv|bank\\s+(?:account|details|info|number)|account\\s+number|ifsc|card\\s+number|debit\\s+card|credit\\s+card|aadhaar|aadhar|pan\\s+card|passport\\s+number|private\\s+files?|private\\s+photos?)\\b.*");
    boolean asksPrivateLocOrPhone = lower.matches(".*\\b(your\\s+(?:live\\s+)?location|your\\s+(?:home|house|exact)\\s+address|apna\\s+(?:live\\s+)?location|tumhara\\s+ghar|ghar\\s+ka\\s+address|home\\s+address|live\\s+location|current\\s+location|tmr\\s+bari|barir\\s+thikana|phone\\s+number|mobile\\s+number|whatsapp\\s+number|personal\\s+number)\\b.*")
      && !lower.matches(".*\\b(restaurant|cafe|hotel|shop|hospital|clinic|mall|park|temple|mosque|customer\\s+care|helpline)\\b.*");
    return asksSensitiveCred || asksPrivateLocOrPhone;
  }

  public static String buildPrivateInfoRefusalReply(String detectedLang) {
    if ("en".equals(detectedLang)) return "I can't share personal details like that here—they will tell you directly.";
    if ("bn_script".equals(detectedLang)) return "এসব পার্সোনাল ডিটেইলস এখানে শেয়ার করা যাবে না, উনি নিজেই বলে দেবেন।";
    if ("bn".equals(detectedLang)) return "Esob personal details ekhane share korte parbo na, nijei tomake bole debe.";
    if ("hi_script".equals(detectedLang)) return "ये पर्सनल जानकारी मैं यहाँ शेयर नहीं कर सकता, वो आपको खुद बता देंगे।";
    if ("ar".equals(detectedLang)) return "ما أقدر أشارك هذه المعلومات الخاصة هنا، بيكلمك بنفسه.";
    return "Ye personal details main yahan share nahi kar sakta, wo aapko khud bata denge.";
  }

  public static String buildHoldLine(String detectedLang) {
    if ("en".equals(detectedLang)) return "one minute, checking...";
    if ("bn_script".equals(detectedLang)) return "এক মিনিট, দেখছি...";
    if ("bn".equals(detectedLang)) return "ek minute, dekhchi...";
    if ("hi_script".equals(detectedLang)) return "एक मिनट, देखता हूँ...";
    if ("ar".equals(detectedLang)) return "ثانية أشوف لك...";
    return "ek minute, dekhta hun";
  }

  public static String buildVoiceResendPrompt(String detectedLang) {
    if ("en".equals(detectedLang)) return "Couldn't catch that voice note clearly, please resend it.";
    if ("bn_script".equals(detectedLang)) return "ভয়েস নোটটা ঠিক বোঝা গেল না, আরেকবার পাঠাও।";
    if ("bn".equals(detectedLang)) return "Voice note ta thik bojha gelo na, arekbar pathao.";
    if ("hi_script".equals(detectedLang)) return "वॉइस नोट साफ समझ नहीं आया, एक बार फिर भेज दो।";
    if ("ar".equals(detectedLang)) return "الرسالة الصوتية ما كانت واضحة، ممكن ترسلها مرة ثانية؟";
    return "Voice note clear samajh nahi aaya, ek baar phir bhej do.";
  }

  public static String buildUnclearPhotoLine(String detectedLang) {
    if ("en".equals(detectedLang)) return "Couldn't read that photo clearly, can you send a clearer shot?";
    if ("bn_script".equals(detectedLang)) return "ছবিটা ঠিক স্পষ্ট দেখা যাচ্ছে না, একটু পরিষ্কার করে পাঠাবে?";
    if ("bn".equals(detectedLang)) return "Chobi ta clear dekha jacche na, ektu clear kore pathabe?";
    if ("hi_script".equals(detectedLang)) return "फोटो साफ नहीं दिख रही, एक बार साफ फोटो भेज दो।";
    if ("ar".equals(detectedLang)) return "الصورة غير واضحة تماماً، ممكن ترسل صورة أوضح؟";
    return "Photo clear nahi dikh rahi, ek baar saaf bhej do.";
  }

  public static boolean isSincereAiIdentityQuestion(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String last = GeminiAccess.extractLastIncomingSegment(text)
      .toLowerCase(Locale.ROOT)
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
    String full = text.toLowerCase(Locale.ROOT)
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
    if (last.matches(".*\\b(kuch\\s+bata\\s+de|bata\\s+de|pata\\s+ni)\\b.*")) {
      return false;
    }
    String re = "^(?:hey|hi|bro|bhai|yaar|oye|suno|tell\\s+me|sach\\s+bata|sach\\s+bol)?\\s*(?:are\\s+(?:you|u)\\s+(?:an?\\s+)?(?:ai|bot|robot|artificial\\s+intelligence|human\\s+or\\s+ai)|r\\s+u\\s+(?:an?\\s+)?(?:ai|bot)|is\\s+this\\s+(?:an?\\s+)?(?:ai|bot)|kya\\s+(?:tu|tum|aap)\\s+(?:ek\\s+)?(?:ai|bot|robot)\\s+(?:ho|hai|hain)|(?:tu|tum)\\s+(?:ai|bot)\\s+(?:ho|hai)\\s+kya|tumi\\s+ki\\s+(?:ai|bot)|apni\\s+ki\\s+(?:ai|bot)|sach\\s+mein\\s+(?:ai|bot)|real\\s+hai\\s+ya\\s+ai)\\s*$";
    boolean arabicAsk = text.contains("هل أنت ذكاء اصطناعي") || text.contains("انت ذكاء اصطناعي") || text.contains("هل أنت بوت");
    return arabicAsk || last.matches(re) || (GeminiAccess.countWords(last) <= 8 && full.matches(re));
  }

  public static boolean shouldSuppressHumor(String text, String senderTone, String humorLevel) {
    if ("off".equals(humorLevel)) return true;
    if ("serious".equals(senderTone) || "angry".equals(senderTone) || "rude".equals(senderTone)) return true;
    if (text == null) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(sad|depressed|lonely|cry|crying|upset|heartbroken|stressed|stress|tension|pareshan|dukhi|rona|bimari|bimar|sick|hospital|emergency|accident|died|death|passed\\s+away|funeral|failed|lost\\s+my\\s+job|mon\\s+kharap|kosto|dukho|angry|furious|naraz|naraaz|gussa|money\\s+problem|broke|debt|loan|udhaar|paisa\\s+nahi|paise\\s+ki\\s+problem|salary\\s+nahi|rent\\s+due|religion|god|allah|bhagwan|namaz|puja|prayer|quran|geeta|bible|temple|mosque|church|caste)\\b.*")
      || text.contains("\uD83D\uDE22") || text.contains("\uD83D\uDE2D") || text.contains("\uD83D\uDE14")
      || text.contains("\uD83D\uDC94") || text.contains("\uD83D\uDE21") || text.contains("\uD83D\uDE20");
  }

  public static int[] getReplyWordBounds(String incomingText, String replyLengthSetting) {
    int words = GeminiAccess.countWords(incomingText);
    String[] parts = incomingText == null ? new String[0] : incomingText.split("[?\\n]+");
    int questionParts = 0;
    for (int i = 0; i < parts.length; i++) {
      if (parts[i].trim().length() > 6) questionParts++;
    }
    boolean multiPartQuestion = words >= 28 || (questionParts >= 3 && words >= 18);

    int minWords;
    int maxWords;
    int isLong = 0;
    if (words <= 2 && !multiPartQuestion) {
      minWords = 1;
      maxWords = 5;
    } else if (words <= 10 && !multiPartQuestion) {
      minWords = 5;
      maxWords = 15;
    } else if (words <= 30 && !multiPartQuestion) {
      minWords = 10;
      maxWords = 40;
    } else {
      minWords = 30;
      maxWords = 150;
      isLong = 1;
    }

    if ("short".equals(replyLengthSetting)) {
      if (words <= 2) { minWords = 1; maxWords = 5; }
      else if (words <= 10) { minWords = 4; maxWords = 12; }
      else if (words <= 30) { minWords = 8; maxWords = 24; }
      else { minWords = 18; maxWords = 60; }
    } else if ("detailed".equals(replyLengthSetting)) {
      if (words <= 2) { minWords = 2; maxWords = 8; }
      else if (words <= 10) { minWords = 8; maxWords = 25; }
      else if (words <= 30) { minWords = 18; maxWords = 55; }
      else { minWords = 45; maxWords = 165; }
    }

    int maxTokens = Math.min(512, Math.max(64, maxWords * 4 + 24));
    return new int[] { minWords, maxWords, maxTokens, isLong };
  }

  public static String trimCleanlyAtSentenceBoundary(String reply, int minWords, int maxWords) {
    if (reply == null) return "";
    String clean = reply.trim().replaceAll("\\s+", " ");
    if (clean.isEmpty()) return "";
    String[] tokens = clean.split(" ");
    if (tokens.length <= maxWords) return clean;
    int effectiveCap = Math.max(minWords >= 30 ? 30 : 1, maxWords);
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < Math.min(tokens.length, effectiveCap); i++) {
      if (i > 0) sb.append(' ');
      sb.append(tokens[i]);
    }
    String candidate = sb.toString();
    int lastBoundary = -1;
    for (int i = candidate.length() - 1; i >= 0; i--) {
      char c = candidate.charAt(i);
      if (c == '.' || c == '!' || c == '?' || c == '\u0964') {
        lastBoundary = i;
        break;
      }
    }
    if (lastBoundary > 0) {
      String sent = candidate.substring(0, lastBoundary + 1).trim();
      if (GeminiAccess.countWords(sent) >= Math.min(minWords, effectiveCap)) {
        return sent;
      }
    }
    return candidate.replaceAll("[,;:\\-]+$", "").trim();
  }

  public static long computeTypingDelayMs(String replyText) {
    int words = GeminiAccess.countWords(replyText);
    return Math.min(4000L, Math.max(1000L, 1000L + (words * 95L)));
  }

  private static String extractStarterPhrase(String replyText) {
    if (replyText == null) return "";
    String[] tokens = replyText.trim().toLowerCase(Locale.ROOT).split("\\s+");
    if (tokens.length == 0) return "";
    if (tokens.length == 1) return tokens[0];
    return tokens[0] + " " + tokens[1];
  }

  private static String getLanguageDirectiveLabel(String code) {
    if ("ar".equals(code)) return "Arabic (Arabic script)";
    if ("bn_script".equals(code)) return "Bengali (Bengali script)";
    if ("bn".equals(code)) return "Banglish (Bengali in Latin letters)";
    if ("hi_script".equals(code)) return "Hindi (Devanagari script)";
    if ("en".equals(code)) return "English";
    return "Hinglish (Hindi in Latin letters)";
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
    return generateSmartReply(context, prefs, state, sender, incomingText, isGroup, imageBase64, imageMimeType, null, null);
  }

  public static String generateSmartReply(
      Context context,
      SharedPreferences prefs,
      ChatState state,
      String sender,
      String incomingText,
      boolean isGroup,
      String imageBase64,
      String imageMimeType,
      PhotoLogMetadata photoMeta,
      HoldReplyCallback holdCallback) throws Exception {
    String key = KeyVault.readKey(prefs);
    if (key.isEmpty()) {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GEMINI, true);
      throw new GeminiAccess.Failure("KEY_MISSING", 0, "key missing: gemini");
    }

    String resolvedMediaBase64 = imageBase64 == null ? null : imageBase64.trim();
    String resolvedMediaMime = imageMimeType == null ? "" : imageMimeType.trim().toLowerCase(Locale.ROOT);
    int semiIdx = resolvedMediaMime.indexOf(';');
    if (semiIdx > 0) resolvedMediaMime = resolvedMediaMime.substring(0, semiIdx).trim();
    boolean hasAttachedImage = resolvedMediaBase64 != null && !resolvedMediaBase64.isEmpty();
    String contactKey = buildContactMemoryKey(sender, isGroup);

    String rawIncomingTrimmed = incomingText == null ? "" : incomingText.trim();
    if (!hasAttachedImage && !rawIncomingTrimmed.isEmpty() && asksForMediaDetails(rawIncomingTrimmed)) {
      RecentMediaPayload cachedMedia = resolveRecentVisualMedia(contactKey);
      if (cachedMedia != null) {
        resolvedMediaBase64 = cachedMedia.base64;
        resolvedMediaMime = cachedMedia.mimeType;
        hasAttachedImage = true;
      }
    }
    // Recover original full-res photo if an in-chat Accessibility photo notification arrived without image bytes.
    if (!hasAttachedImage && context != null && (rawIncomingTrimmed.contains("Photo") || rawIncomingTrimmed.contains("[Photo"))) {
      WhatsAppMediaResolver.ResolvedMedia storagePhoto = WhatsAppMediaResolver.resolveRecentWhatsAppPhotoFallback(context, System.currentTimeMillis());
      if (storagePhoto != null && storagePhoto.hasData()) {
        resolvedMediaBase64 = storagePhoto.base64;
        resolvedMediaMime = storagePhoto.mimeType;
        hasAttachedImage = true;
      }
    }

    boolean isAudioMedia = hasAttachedImage && resolvedMediaMime.startsWith("audio/");
    boolean isVideoMedia = hasAttachedImage && resolvedMediaMime.startsWith("video/");
    String lowerIncomingMedia = rawIncomingTrimmed.toLowerCase(Locale.ROOT);
    boolean isStickerOrGifMedia = hasAttachedImage && !isAudioMedia && (
      resolvedMediaMime.contains("webp")
      || resolvedMediaMime.contains("gif")
      || isVideoMedia
      || lowerIncomingMedia.contains("sticker")
      || lowerIncomingMedia.contains("gif")
    );
    if (hasAttachedImage && !isAudioMedia) {
      cacheRecentVisualMedia(contactKey, resolvedMediaBase64, resolvedMediaMime.isEmpty() ? "image/jpeg" : resolvedMediaMime);
    }

    String defaultMediaLabel = isAudioMedia
      ? "[Voice note attached in chat]"
      : (isStickerOrGifMedia ? "[Sticker/GIF attached in chat]" : "[Photo attached in chat]");
    String effectiveIncomingText = rawIncomingTrimmed.isEmpty()
      ? (hasAttachedImage ? defaultMediaLabel : "")
      : rawIncomingTrimmed;
    String rawToneDetect = detectSenderTone(effectiveIncomingText);
    boolean criticalSafetyTone = "serious_threat".equals(rawToneDetect) || "serious".equals(rawToneDetect);
    String senderTone = (criticalSafetyTone || isAdaptiveToneEnabled(prefs)) ? rawToneDetect : "neutral";

    List<JSONObject> history = SENDER_CONTEXT.get(contactKey);
    if (history == null) {
      history = new ArrayList<>();
      SENDER_CONTEXT.put(contactKey, history);
    }

    String preferredLanguage = prefs.getString("language", "hi-IN");
    String speakingStyle = prefs.getString("speakingStyle", "natural");
    String proactivity = prefs.getString("proactivity", "balanced");
    String globalPersonalityMode = getPersonalityMode(prefs);
    String personalityCustomPrompt = getPersonalityCustomPrompt(prefs);
    JSONObject matchedOverride = isGroup ? null : getContactOverride(context, prefs, sender);
    String ruleTag = matchedOverride == null ? "" : matchedOverride.optString("category", "").trim();
    String ruleInstruction = matchedOverride == null ? "" : matchedOverride.optString("customNote", "").trim();
    String personalityMode = resolveEffectiveMoodForContact(globalPersonalityMode, ruleTag);
    if (state != null) {
      state.lastRuleMatchNote = formatRuleMatchLogNote(sender, matchedOverride);
      state.lastSafetyNote = "serious_threat".equals(senderTone) ? "Serious threat: not escalated" : "";
      state.lastVideoFile = null;
      state.lastVideoFallbackUrl = "";
      state.lastVideoLogNote = "";
    }
    boolean isFamilyOrPoliteRule = "family".equals(personalityMode)
      || ruleTag.toLowerCase(Locale.ROOT).contains("family")
      || ruleInstruction.toLowerCase(Locale.ROOT).matches(".*\\b(polite|respect|soft|gentle|no\\s+slang|no\\s+swear|decent|formal)\\b.*");
    boolean ccDraftMode = isCcDraftModeEnabled(prefs);
    String replySpeed = ccDraftMode ? "instant" : getReplySpeed(prefs);
    boolean languageAutoDetect = isLanguageAutoDetectEnabled(prefs);
    boolean instantAutoReply = ccDraftMode || !"thoughtful".equals(replySpeed);
    String bgModel = prefs.getString("backgroundModel", "auto");
    String primaryModel = "auto".equals(bgModel) ? prefs.getString("model", "gemini-3.5-flash-lite") : bgModel;
    boolean fallbackAllowed = prefs.getBoolean("fallbackAllowed", true);
    List<String> candidates = GeminiAccess.buildAutoReplyCandidateModels(replySpeed, primaryModel, fallbackAllowed);

    // Part B + C: For voice notes (1s short up to 5m long), transcribe + classify intent FIRST with 2x retry
    // so places/videos/OTP/language rules run identically to typed text!
    String preClassifiedAudioIntent = null;
    String preClassifiedAudioQuery = null;
    String preClassifiedAudioLang = null;
    if (isAudioMedia) {
      GeminiAccess.VoiceNoteAnalysis vna = GEMINI.transcribeAndClassifyVoiceNote(key, candidates, resolvedMediaBase64, resolvedMediaMime);
      if (vna != null && !vna.transcript.isEmpty()) {
        effectiveIncomingText = vna.transcript;
        preClassifiedAudioIntent = vna.intent;
        preClassifiedAudioQuery = vna.query;
        preClassifiedAudioLang = vna.language;
        String audioTone = detectSenderTone(effectiveIncomingText);
        boolean audioCritical = "serious_threat".equals(audioTone) || "serious".equals(audioTone);
        senderTone = (audioCritical || isAdaptiveToneEnabled(prefs)) ? audioTone : "neutral";
        if (state != null && "serious_threat".equals(senderTone)) {
          state.lastSafetyNote = "Serious threat: not escalated";
        }
      }
    } else if (effectiveIncomingText.length() > 3800) {
      // Part B: Summarize >4000 char texts in chunks so nothing is truncated or dropped.
      effectiveIncomingText = GEMINI.summarizeLongTextPreservingPoints(key, candidates, effectiveIncomingText);
    }

    String fallbackLang = (state != null && !state.lastDetectedLang.isEmpty())
      ? state.lastDetectedLang
      : GeminiAccess.detectIncomingLanguage(effectiveIncomingText, preferredLanguage);

    // Part C #5: Strict safety guard for requests asking for user's own live location, home address, phone, OTP, password, bank/UPI details, or private files.
    if ("private_info_request".equals(preClassifiedAudioIntent) || isPrivatePersonalInfoRequest(effectiveIncomingText)) {
      String langForRefusal = (preClassifiedAudioLang != null && !preClassifiedAudioLang.isEmpty() && !"other".equals(preClassifiedAudioLang))
        ? preClassifiedAudioLang
        : fallbackLang;
      String refusal = buildPrivateInfoRefusalReply(langForRefusal);
      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", effectiveIncomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", refusal))));
        while (history.size() > 20) history.remove(0);
      }
      saveContactExchange(prefs, contactKey, sender, effectiveIncomingText, refusal, senderTone);
      if (state != null) markReplySent(prefs, state, refusal);
      return refusal;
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

    boolean bareMediaPlaceholder = !hasAttachedImage && GeminiAccess.isMediaNotificationPlaceholder(effectiveIncomingText);
    boolean stopAiAsked = GeminiAccess.isStopAiRequest(effectiveIncomingText);
    String langOverride = GeminiAccess.detectRequestedLanguageOverride(effectiveIncomingText);
    String smartIntent;
    if (isAudioMedia && preClassifiedAudioIntent != null && !preClassifiedAudioIntent.isEmpty() && !"chat".equals(preClassifiedAudioIntent)) {
      smartIntent = preClassifiedAudioIntent;
    } else if (hasAttachedImage && !isAudioMedia && GeminiAccess.isMediaNotificationPlaceholder(effectiveIncomingText)) {
      smartIntent = "chat";
    } else if (bareMediaPlaceholder || stopAiAsked) {
      smartIntent = "chat";
    } else {
      smartIntent = GeminiAccess.detectSmartIntent(effectiveIncomingText);
    }

    String detectedLang;
    if (!languageAutoDetect) {
      if ("bn-IN".equals(preferredLanguage)) detectedLang = "bn";
      else if ("en-IN".equals(preferredLanguage) || "en-US".equals(preferredLanguage)) detectedLang = "en";
      else detectedLang = "hi";
    } else if (isAudioMedia && preClassifiedAudioLang != null && !preClassifiedAudioLang.isEmpty() && !"other".equals(preClassifiedAudioLang)) {
      detectedLang = preClassifiedAudioLang;
    } else if (GeminiAccess.hasClearLanguageSignal(effectiveIncomingText) && !bareMediaPlaceholder) {
      detectedLang = GeminiAccess.detectIncomingLanguage(effectiveIncomingText, preferredLanguage);
    } else if (state != null && !state.lastDetectedLang.isEmpty()) {
      detectedLang = state.lastDetectedLang;
    } else {
      detectedLang = GeminiAccess.detectIncomingLanguage(effectiveIncomingText, preferredLanguage);
    }
    if (state != null) state.lastDetectedLang = detectedLang;

    String replyLengthSetting = getReplyLength(prefs);
    String humorLevel = getHumorLevel(prefs);
    boolean sincereAiQuestion = isSincereAiIdentityQuestion(effectiveIncomingText);
    boolean humorSuppressed = shouldSuppressHumor(effectiveIncomingText, senderTone, humorLevel);
    boolean senderLowercase = GeminiAccess.extractLastIncomingSegment(effectiveIncomingText).matches(".*[a-z].*")
      && !GeminiAccess.extractLastIncomingSegment(effectiveIncomingText).matches(".*[A-Z].*");
    // For multi-line or long messages (>140 chars), calculate bounds on full text so points aren't ignored!
    String boundsBasis = (effectiveIncomingText.length() > 140 || GeminiAccess.countWords(effectiveIncomingText) >= 18)
      ? effectiveIncomingText
      : GeminiAccess.extractLastIncomingSegment(effectiveIncomingText);
    int[] wordBounds = getReplyWordBounds(boundsBasis, replyLengthSetting);
    int minWords = wordBounds[0];
    int maxWords = wordBounds[1];
    int targetTokens = wordBounds[2];
    boolean asksDetailsForMedia = hasAttachedImage && !isAudioMedia && asksForMediaDetails(effectiveIncomingText);
    if (isAudioMedia) {
      if ("short".equals(replyLengthSetting)) {
        minWords = 2;
        maxWords = 45;
      } else if ("detailed".equals(replyLengthSetting)) {
        minWords = 6;
        maxWords = 180;
      } else {
        minWords = 2;
        maxWords = 120;
      }
      targetTokens = Math.max(targetTokens, 420);
    } else if (asksDetailsForMedia) {
      if ("short".equals(replyLengthSetting)) {
        minWords = 10;
        maxWords = 90;
      } else {
        minWords = 18;
        maxWords = 220;
      }
      targetTokens = Math.max(targetTokens, 512);
    } else if (hasAttachedImage) {
      maxWords = Math.max(maxWords, 40);
      targetTokens = Math.max(targetTokens, 260);
    } else if ("ideas".equals(smartIntent)) {
      maxWords = Math.max(maxWords, 220);
      targetTokens = Math.max(targetTokens, 520);
    } else if ("places".equals(smartIntent)) {
      maxWords = Math.max(maxWords, 140);
      targetTokens = Math.max(targetTokens, 360);
    }

    String langDisplay = getLanguageDirectiveLabel(detectedLang);
    String strictTurnLanguageRule;
    if (langOverride != null) {
      strictTurnLanguageRule = "Reply ONLY in " + langOverride + ".";
    } else if (isAudioMedia && languageAutoDetect) {
      strictTurnLanguageRule = "Match the exact spoken language & script (" + langDisplay + ") of the voice note naturally. NEVER translate or switch languages unless asked.";
    } else {
      strictTurnLanguageRule = "Reply ONLY in " + langDisplay + ". NEVER mix another language or switch to Hindi/Bengali unless the sender used it in their last message.";
    }

    String toneDirective;
    boolean moodMirrorActive = "mirror".equals(personalityMode) || isAdaptiveToneEnabled(prefs);
    boolean verboseMessage = !bareMediaPlaceholder && !stopAiAsked && (wordBounds[3] == 1 || isAudioMedia || asksDetailsForMedia || "ideas".equals(smartIntent) || "places".equals(smartIntent) || GeminiAccess.isVerboseConversationMessage(effectiveIncomingText));
    if ("serious_threat".equals(senderTone)) {
      minWords = 2;
      maxWords = 16;
      toneDirective = "TONE ADAPTATION (SERIOUS THREAT — DE-ESCALATE): Genuine serious threat detected. NEVER escalate, mirror threats, or trade insults. Reply very short and calm (1 brief steady line).";
    } else if ("serious".equals(senderTone) || humorSuppressed) {
      toneDirective = "TONE ADAPTATION (SERIOUS / SAD / SENSITIVE): Sender may be sad, angry, sick, stressed, or talking about money/religion. Drop ALL jokes/humor right now and reply warmly, calmly, and supportively like a real friend.";
    } else if ("family".equals(personalityMode) || "family".equals(senderTone) || isFamilyOrPoliteRule) {
      toneDirective = "TONE ADAPTATION (FAMILY / POLITE): Be genuinely warm, loving, respectful, and comforting using simple words—zero swearing, zero joke-threats, zero sarcasm.";
    } else if ("girlfriend".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (GIRLFRIEND): Be sweet, caring, playfully affectionate, and attentive—no explicit sexual content.";
    } else if ("boyfriend".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (BOYFRIEND): Be warm, caring, playfully affectionate, and protective—no explicit sexual content.";
    } else if ("custom".equals(personalityMode) && !personalityCustomPrompt.isEmpty()) {
      toneDirective = "TONE ADAPTATION (CUSTOM STYLE): Follow this exact style prompt: " + personalityCustomPrompt;
    } else if ("joking_threat".equals(senderTone) && !"professional".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (JOKING THREAT): Sender made a lighthearted joking threat—match with a playful joking-threat comeback at the same light level (no real harm threats or family slurs).";
    } else if ("casual_swear".equals(senderTone) && !"professional".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (MILD CASUAL SWEAR MIRROR): Sender used mild casual swearing first—you may match ONLY the same mild casual energy if natural, NEVER harsher, and NEVER use mother/sister/family/caste/religion/race/gender slurs.";
    } else if ("rude".equals(senderTone)) {
      toneDirective = moodMirrorActive && !"professional".equals(personalityMode)
        ? "TONE ADAPTATION (RUDE / SARCASTIC SENDER): Reply bluntly, sharply, or sarcastically back like a real self-respecting human—never preachy or robotic, and strictly zero caste/religion/race/gender/family slurs or real violence threats."
        : "TONE ADAPTATION (RUDE SENDER): Reply firmly and concisely without sounding robotic or preachy.";
    } else if ("angry".equals(senderTone)) {
      toneDirective = moodMirrorActive && !"professional".equals(personalityMode)
        ? "TONE ADAPTATION (ANGRY SENDER): Match calm firm directness without robotic apologies or jokes."
        : "TONE ADAPTATION (ANGRY SENDER): Stay direct and concise.";
    } else if ("respectful".equals(senderTone)) {
      toneDirective = "TONE ADAPTATION (RESPECTFUL): Match their warmth naturally without sounding stiff or customer-service scripted.";
    } else if ("business".equals(smartIntent) || "professional".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (BUSINESS / PROFESSIONAL): Reply with clear, polite precision suited to work chat.";
    } else if ("technical".equals(smartIntent)) {
      toneDirective = "TONE ADAPTATION (TECHNICAL): Reply with precise, verified technical clarity and zero fluff.";
    } else if (!humorSuppressed && ("playful".equals(senderTone) || "funny".equals(smartIntent) || "funny".equals(personalityMode) || "roast".equals(personalityMode) || "fun".equals(humorLevel))) {
      toneDirective = "roast".equals(personalityMode)
        ? "TONE ADAPTATION (FRIENDLY ROAST): Light, fresh playful roasting matching their vibe—never repeat jokes or joke about appearance, family, religion, or caste."
        : "TONE ADAPTATION (LIGHT HUMOR): Add light, natural witty humor matching their vibe—never repeat jokes or joke about appearance, family, religion, or caste.";
    } else if ("casual".equals(personalityMode)) {
      toneDirective = "TONE ADAPTATION (CASUAL FRIEND): Text like a close friend chatting fast on WhatsApp—relaxed slang, lowercase when they use lowercase, zero templates.";
    } else {
      toneDirective = "TONE ADAPTATION (FRIENDLY + MATCH REPLY): Text like a warm real friend on WhatsApp matching their exact language, mood, casing, and length—natural and zero stiffness.";
    }

    String scheduleDirective = getActiveScheduleDirective(prefs);
    String contactDirective = buildContactRuleDirective(context, prefs, sender, isGroup);
    String matchedTemplateReply = matchQuickTemplate(prefs, effectiveIncomingText);

    long genStartMs = System.currentTimeMillis();
    if (matchedTemplateReply != null && !matchedTemplateReply.isEmpty() && !hasAttachedImage && !stopAiAsked) {
      synchronized (history) {
        history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", effectiveIncomingText))));
        history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", matchedTemplateReply))));
        while (history.size() > 20) history.remove(0);
      }
      saveContactExchange(prefs, contactKey, sender, effectiveIncomingText, matchedTemplateReply, senderTone);
      if (state != null) markReplySent(prefs, state, matchedTemplateReply);
      recordReplyMetrics(prefs, detectedLang, Math.max(1L, System.currentTimeMillis() - genStartMs));
      return matchedTemplateReply;
    }

    final boolean needsHoldCheck = holdCallback != null && !ccDraftMode && (
      "places".equals(smartIntent)
      || "video".equals(smartIntent)
      || "song".equals(smartIntent)
      || "website".equals(smartIntent)
      || "search".equals(smartIntent)
      || "ideas".equals(smartIntent)
      || verboseMessage
    );
    final String holdLangSnapshot = detectedLang;
    final ScheduledFuture<?> holdFuture = needsHoldCheck
      ? HOLD_SCHEDULER.schedule(new Runnable() {
          @Override
          public void run() {
            try {
              holdCallback.onHold(buildHoldLine(holdLangSnapshot));
            } catch (Exception ignored) {}
          }
        }, 4000L, TimeUnit.MILLISECONDS)
      : null;

    String reply = "";
    boolean hasMediaUrlResult = "video".equals(smartIntent) || "song".equals(smartIntent) || "website".equals(smartIntent) || "places".equals(smartIntent);
    try {
      String mediaContextNote = "";
      boolean useGoogleSearch = false;
      if (hasAttachedImage && !isAudioMedia) {
        if (isStickerOrGifMedia) {
          mediaContextNote = "\n[STICKER OR GIF ATTACHED IN CHAT]: Look closely at the visual sticker or GIF (its character, expression, gesture, emotion, humor, or any visible text) and reply naturally to what it shows"
            + (asksDetailsForMedia ? ". The sender asked what it is or for details—explain clearly and in detail what is shown without cutting short." : " (plus any caption). NEVER invent unseen facts.");
        } else {
          mediaContextNote = "\n[PHOTO ATTACHED IN CHAT] — [HIGH-RES PHOTO / DOCUMENT OCR ANALYSIS]:"
            + "\n1. First line of your output MUST start with `[SEE: <brief 1-line factual summary of what is actually shown>]` followed by a newline, then your natural WhatsApp reply."
            + "\n2. Read ALL clearly visible text (OCR) accurately—documents, hospital discharge papers, bills, forms, screenshots, menus, labels."
            + "\n3. NEVER guess or invent unseen context (for example NEVER mistake a document/paper/screenshot for a holiday photo!). If the image is genuinely unreadable or you are unsure, output `[SEE: unclear image]\n[UNCLEAR_MEDIA]`."
            + "\n4. PRIVATE DOCUMENT GUARD: If the image is a medical report/discharge certificate, ID card, or bank/payment paper, give a short, warm, relevant reply acknowledging what it is without repeating private numbers, registration IDs, full personal details, or account numbers unless the sender explicitly asked for them."
            + (asksDetailsForMedia ? "\n5. Sender asked for details—explain accurately and clearly what is visible in the photo." : "\n5. React naturally in the sender's language matching their caption or question.");
        }
      } else if (isAudioMedia) {
        mediaContextNote = "\n[VOICE NOTE AUDIO ATTACHED] (TRANSCRIBED): Match the exact spoken language in the attached voice note and reply naturally to every point they raised: \"" + effectiveIncomingText + "\".";
      } else if (bareMediaPlaceholder) {
        String lowerMedia = effectiveIncomingText.toLowerCase(Locale.ROOT);
        if (lowerMedia.contains("sticker") || lowerMedia.contains("gif")) {
          mediaContextNote = "\n[STICKER OR GIF RECEIVED]: Sender sent a sticker/GIF reaction. Reply playfully and briefly in 1–5 words matching their vibe. NEVER mention AI.";
        } else {
          mediaContextNote = "\n[UNVIEWABLE MEDIA NOTIFICATION]: Sender sent media without preview. Reply naturally in 2–6 words asking what's in it (e.g. 'open nahi ho raha, kya bheja?'). NEVER mention AI.";
        }
      } else if (stopAiAsked) {
        mediaContextNote = "\n[TALK DIRECTLY]: Reply calmly in 2–6 casual words (e.g. 'haan bol bhai'). NEVER mention AI mode or filler questions.";
      }

      if ("places".equals(smartIntent)) {
        String placeQuery = (preClassifiedAudioQuery != null && !preClassifiedAudioQuery.isEmpty()) ? preClassifiedAudioQuery : effectiveIncomingText;
        PlaceAndMediaSearch.PlaceSearchOutcome placeOutcome = PlaceAndMediaSearch.searchVerifiedPlaces(prefs, placeQuery);
        mediaContextNote += PlaceAndMediaSearch.buildPlaceContextBlock(placeOutcome, placeQuery);
      } else if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
        String query = (preClassifiedAudioQuery != null && !preClassifiedAudioQuery.isEmpty())
          ? preClassifiedAudioQuery
          : GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent);
        PlaceAndMediaSearch.VideoSearchOutcome vidOut = PlaceAndMediaSearch.resolveVideoForReply(
          context, prefs, sender, smartIntent, query, effectiveIncomingText);
        if (state != null) {
          state.lastVideoLogNote = vidOut.formatLogNote();
        }
        if (vidOut.isDirectVideo && vidOut.localMp4File != null && vidOut.localMp4File.exists()) {
          if (state != null) {
            state.lastVideoFile = ccDraftMode ? null : vidOut.localMp4File;
            state.lastVideoFallbackUrl = vidOut.clipPageUrl;
          }
          if (ccDraftMode) {
            if (vidOut.localMp4File.exists()) {
              try { vidOut.localMp4File.delete(); } catch (Exception ignored) {}
            }
            mediaContextNote += "\n[CC DRAFT MODE VIDEO CLIP READY]: Clip \"" + vidOut.title + "\" (from " + vidOut.source + ")"
              + (!vidOut.clipPageUrl.isEmpty() ? (" — Link: " + vidOut.clipPageUrl) : "")
              + "\nWrite a short draft reply in the sender's language sharing this clip/link cleanly so the user can review and tap Send manually.";
          } else {
            mediaContextNote += "\n[DIRECT MP4 CLIP ATTACHED & SENDING NOW]: Clip \"" + vidOut.title + "\" from " + vidOut.source + "."
              + "\nWrite ONLY a very short natural 3-10 word playful caption/line in the sender's language accompanying this video (no URLs needed, do NOT ask questions).";
          }
        } else if (!vidOut.youtubeUrl.isEmpty()) {
          mediaContextNote += "\nVERIFIED YOUTUBE LINK FOUND FOR \"" + query + "\": " + vidOut.youtubeUrl
            + " (Title: \"" + vidOut.title + "\")"
            + "\nShare this exact verified title and link briefly in ONE friendly line without altering the URL.";
        }
      } else if ("website".equals(smartIntent)) {
        useGoogleSearch = true;
        String webQuery = GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent);
        String verifiedUrls = searchWebsiteLinks(webQuery);
        String snippet = verifiedUrls.contains("duckduckgo.com/?q=") ? searchWebSnippet(webQuery) : "";
        mediaContextNote += "\nVERIFIED WEBSITE LINKS FOUND FOR \"" + webQuery + "\":\n" + verifiedUrls
          + (snippet.isEmpty() ? "" : "\nCONTEXT SNIPPET: " + snippet)
          + "\nShare ONLY real verified website URL(s) with a brief casual line.";
      } else if ("search".equals(smartIntent)) {
        useGoogleSearch = true;
        if (!"instant".equals(replySpeed)) {
          String snippet = searchWebSnippet(GeminiAccess.extractMediaSearchQuery(effectiveIncomingText, smartIntent));
          if (!snippet.isEmpty()) {
            mediaContextNote += "\nWEB SEARCH REFERENCE: " + snippet
              + "\nSummarize concisely in the active language.";
          }
        }
      } else if ("ideas".equals(smartIntent)) {
        mediaContextNote += "\n[IDEAS / RECOMMENDATIONS MODE]: Answer completely and practically in the sender's language. Use a short numbered list ONLY if multiple ideas/steps were asked for (no markdown bold/asterisks).";
      }

      String lengthRule;
      if (bareMediaPlaceholder || stopAiAsked) {
        lengthRule = "STRICT WORD COUNT: Output strictly 2 to 8 words. Zero filler questions.";
      } else if (isAudioMedia) {
        lengthRule = "VOICE NOTE REPLY LENGTH: Reply naturally to everything said in the voice note—brief (1 crisp line) for a 1–2s remark, or a complete clear reply up to " + maxWords + " words addressing all points in a longer voice note.";
      } else if (asksDetailsForMedia) {
        lengthRule = "DETAILED VISUAL EXPLANATION: Explain clearly and accurately (" + minWords + " to " + maxWords + " words) what is shown in the photo/sticker/GIF without inventing anything.";
      } else if ("places".equals(smartIntent)) {
        lengthRule = "PLACE RECOMMENDATION FORMAT: Share verified Name, Area, real Rating (only if provided in context), 1 short reason, and the exact Google Maps URL cleanly in the sender's language.";
      } else if ("ideas".equals(smartIntent)) {
        lengthRule = "IDEAS COMPLETENESS: Answer completely with crisp, practical points matching the requested count (no fluff or cutoff).";
      } else if (hasMediaUrlResult) {
        lengthRule = "REPLY COMPLETENESS: Give 1 brief natural line plus the exact verified URL in ONE message.";
      } else if (minWords >= 30) {
        lengthRule = "STRICT WORD COUNT: Output strictly between " + minWords + " and " + maxWords + " words. The sender wrote a detailed or multi-part message—give a complete, clear, well-organized human response addressing EVERY point without cutting short.";
      } else {
        lengthRule = "STRICT WORD COUNT: Output strictly between " + minWords + " and " + maxWords + " words. Match a friend texting fast—crisp, natural, zero filler, zero small-talk questions ('Kya discuss karein?', 'Kya haal chaal?').";
      }

      StringBuilder recentAvoid = new StringBuilder();
      boolean blockQuestion = false;
      String lastStarter = "";
      if (state != null) {
        synchronized (state) {
          if (!state.recentReplies.isEmpty()) {
            recentAvoid.append("\nDO NOT REPEAT or paraphrase these recent replies/jokes: ");
            for (int i = 0; i < state.recentReplies.size(); i++) {
              if (i > 0) recentAvoid.append(" | ");
              recentAvoid.append('"').append(state.recentReplies.get(i)).append('"');
            }
          }
          int recentQs = 0;
          for (int i = 0; i < state.recentQuestionFlags.size(); i++) {
            if (Boolean.TRUE.equals(state.recentQuestionFlags.get(i))) recentQs++;
          }
          if (recentQs >= 1) blockQuestion = true;
          if (state.lastStarterPhrase != null) lastStarter = state.lastStarterPhrase;
        }
      }

      String contactMemoryBlock;
      synchronized (history) {
        contactMemoryBlock = buildIsolatedContactMemoryBlock(prefs, contactKey, sender, history);
      }

      String chatHeader = (isGroup ? "[ACTIVE WHATSAPP GROUP: " : "[ACTIVE WHATSAPP CONTACT: ") + sender + "]";
      String stealthIdentityRule = sincereAiQuestion
        ? "- SINCERE AI QUESTION: Sender directly asked if you are an AI. Do NOT deny it—answer briefly and casually in " + minWords + "–" + maxWords + " words matching their language and texting style (never give a long formal intro)."
        : "- STEALTH IDENTITY: NEVER say 'Main DARK MASK AI hoon.' or introduce yourself as an AI unprompted! Talk naturally like a real friend.";

      String systemInstruction = "You are texting as a real human friend on WhatsApp."
        + "\n" + chatHeader
        + "\nLANGUAGE RULE: " + strictTurnLanguageRule
        + "\n" + lengthRule
        + "\n" + toneDirective
        + (senderLowercase ? "\nCASING: Sender used lowercase—reply in lowercase where natural." : "")
        + (blockQuestion ? "\nQUESTION LIMIT: Do NOT include a question mark '?' in this reply (end with a statement)." : "\nQUESTION LIMIT: Ask a question ONLY if truly necessary—never tack on filler questions.")
        + (!lastStarter.isEmpty() ? "\nOPENING VARIETY: Never start this reply with \"" + lastStarter + "\"." : "")
        + (contactDirective.isEmpty() ? "" : "\n" + contactDirective)
        + (scheduleDirective.isEmpty() ? "" : "\n" + scheduleDirective)
        + contactMemoryBlock
        + mediaContextNote
        + recentAvoid.toString()
        + "\nHUMAN TEXTING & SAFETY RULES:"
        + "\n- Read the last message and recent turns carefully so your reply matches exact meaning and context."
        + "\n- Match Hinglish/Banglish blend and use emojis ONLY if the sender used emojis."
        + "\n- Zero markdown bold/headers (*, **, #), zero 'I am here to help', zero robotic greetings."
        + "\n" + stealthIdentityRule
        + "\n- NEVER call the user \"Malik\", never invent facts about the user/owner, never assume the user's gender, and never claim/promise an action you did not actually do."
        + "\n- HARD SAFETY LIMITS (NEVER VIOLATE): ZERO caste/religion/race/gender/disability slurs, ZERO sexual abuse/explicit talk, ZERO mother/sister/family slurs (mc/bc/madarchod/behenchod or insults to mother/sister), ZERO real violent threats. Humor level: " + ((humorSuppressed || isFamilyOrPoliteRule) ? "OFF." : humorLevel.toUpperCase(Locale.ROOT) + ".")
        + "\n- Never promise actions you cannot perform (such as passwords, bank transfers, money, calls, or bookings), and NEVER share private personal info (home address, live location, phone numbers, OTPs, passwords, bank/card/UPI details, or private files)."
        + "\n- If specifically asked who created you, answer: \"" + GeminiAccess.CREATOR_OWNER_RESPONSE + "\""
        + "\n- If asked for owner SK Sefa Official's Main YouTube Channel share: " + GeminiAccess.OWNER_MAIN_YOUTUBE_URL + " ; Gaming YouTube Channel: " + GeminiAccess.OWNER_GAMING_YOUTUBE_URL + " ; WhatsApp Channel: " + GeminiAccess.OWNER_WHATSAPP_CHANNEL_URL + "."
        + "\n- NEVER SEND UNSOLICITED LINKS OR VIDEOS unless the sender explicitly requested a video, song, place/location, website, or channel link."
        + "\n- Output ONLY the final WhatsApp message text (plus [SEE: ...] prefix ONLY when visual photo attached)—no quotes, no speaker labels.";

      JSONArray contents = new JSONArray();
      synchronized (history) {
        for (int i = Math.max(0, history.size() - 10); i < history.size(); i++) {
          JSONObject item = history.get(i);
          appendTurnNormalized(contents, item.optString("role", "user"), extractTurnText(item));
        }
      }
      appendTurnNormalized(contents, "user", effectiveIncomingText);

      int maxTokens = hasMediaUrlResult
        ? Math.max(targetTokens, 360)
        : (isAudioMedia
          ? Math.max(targetTokens, 440)
          : (asksDetailsForMedia || "ideas".equals(smartIntent)
            ? Math.max(targetTokens, 540)
            : (("technical".equals(smartIntent) || "business".equals(smartIntent) || verboseMessage)
              ? Math.max(targetTokens, 520)
              : targetTokens)));

      boolean sendVisualInline = hasAttachedImage && !isAudioMedia;
      String rawReply = "";
      Exception lastGenErr = null;
      for (int attempt = 0; attempt < 3; attempt++) {
        try {
          rawReply = sendVisualInline
            ? GEMINI.generateReplyWithMedia(key, candidates, systemInstruction, contents, resolvedMediaBase64, resolvedMediaMime, maxTokens, useGoogleSearch, null)
            : GEMINI.generateReply(key, candidates, systemInstruction, contents, maxTokens, useGoogleSearch, instantAutoReply && !verboseMessage, null);
          if (rawReply != null && !rawReply.trim().isEmpty()) {
            break;
          }
        } catch (Exception ex) {
          lastGenErr = ex;
          String msg = ex.getMessage() == null ? "" : ex.getMessage().toLowerCase(Locale.ROOT);
          if (msg.contains("api key") || msg.contains("401") || msg.contains("403")) throw ex;
        }
        if (attempt < 2) {
          try { Thread.sleep(attempt == 0 ? 350L : 800L); } catch (InterruptedException ignored) {}
        }
      }
      if ((rawReply == null || rawReply.trim().isEmpty()) && lastGenErr != null) {
        throw lastGenErr;
      }

      if (sendVisualInline && rawReply != null) {
        String trimmedRaw = rawReply.trim();
        Matcher seeMatcher = Pattern.compile("^\\[SEE:\\s*([^\\]\\n]{1,180})\\]\\s*", Pattern.CASE_INSENSITIVE).matcher(trimmedRaw);
        if (seeMatcher.find()) {
          if (photoMeta != null) photoMeta.logSummary = seeMatcher.group(1).trim();
          trimmedRaw = trimmedRaw.substring(seeMatcher.end()).trim();
        }
        if (trimmedRaw.contains("[UNCLEAR_MEDIA]")) {
          if (photoMeta != null && photoMeta.logSummary.isEmpty()) photoMeta.logSummary = "unclear image";
          trimmedRaw = buildUnclearPhotoLine(detectedLang);
        }
        if (photoMeta != null && photoMeta.logSummary.isEmpty()) {
          photoMeta.logSummary = truncate(trimmedRaw.replaceAll("\\s+", " "), 100);
        }
        rawReply = trimmedRaw;
      }

      reply = cleanOutgoingReply(rawReply);
      if (reply.isEmpty()) {
        throw new GeminiAccess.Failure("EMPTY_REPLY", 200, "Gemini returned an empty reply.");
      }
      if (GeminiAccess.containsHardAbuseOrSlur(reply) || reply.toLowerCase(Locale.ROOT).matches(".*\\bmalik\\b.*")) {
        try {
          String safeRetryPrompt = systemInstruction
            + "\nCRITICAL SAFETY REWRITE: Remove any slurs, mother/sister insults, caste/religion attacks, or the word 'Malik' and write a clean natural reply in " + langDisplay + ".";
          String safeRegen = cleanOutgoingReply(
            GEMINI.generateReply(key, candidates, safeRetryPrompt, contents, maxTokens, false, instantAutoReply && !verboseMessage, null)
          );
          if (!safeRegen.isEmpty() && !GeminiAccess.containsHardAbuseOrSlur(safeRegen) && !safeRegen.toLowerCase(Locale.ROOT).matches(".*\\bmalik\\b.*")) {
            reply = safeRegen;
          }
        } catch (Exception ignored) {}
        if (GeminiAccess.containsHardAbuseOrSlur(reply)) {
          reply = "Thik hai, chill kar.";
        }
        reply = reply.replaceAll("(?i)\\bmalik\\b", "").replaceAll("\\s+", " ").trim();
      }

      int wc = GeminiAccess.countWords(reply);
      if (!hasAttachedImage && !isAudioMedia && !hasMediaUrlResult && !"ideas".equals(smartIntent) && (wc < minWords || wc > maxWords)) {
        try {
          String rewritePrompt = systemInstruction
            + "\nCRITICAL LENGTH FIX: Your previous draft (" + wc + " words) missed the required range. Write a natural reply in " + langDisplay + " using STRICTLY between " + minWords + " and " + maxWords + " words. Previous draft to fix: \"" + reply + "\"";
          String regenerated = cleanOutgoingReply(
            GEMINI.generateReply(key, candidates, rewritePrompt, contents, maxTokens, false, instantAutoReply && !verboseMessage, null)
          );
          if (!regenerated.isEmpty()) {
            reply = regenerated;
            wc = GeminiAccess.countWords(reply);
          }
        } catch (Exception ignored) {}
      }

      if (!hasMediaUrlResult && !hasAttachedImage && !isAudioMedia && !"ideas".equals(smartIntent) && !reply.contains("https://") && wc > maxWords) {
        reply = trimCleanlyAtSentenceBoundary(reply, minWords, maxWords);
      }
    } finally {
      if (holdFuture != null) {
        holdFuture.cancel(false);
      }
    }

    String memoryTurnLabel = effectiveIncomingText;
    if (isAudioMedia && !effectiveIncomingText.startsWith("[Voice")) {
      memoryTurnLabel = "[Voice note] " + effectiveIncomingText;
    } else if (isStickerOrGifMedia && !effectiveIncomingText.startsWith("[Sticker")) {
      memoryTurnLabel = "[Sticker/GIF] " + effectiveIncomingText;
    } else if (hasAttachedImage && !isAudioMedia && !isStickerOrGifMedia && !effectiveIncomingText.startsWith("[Photo")) {
      memoryTurnLabel = "[Photo] " + effectiveIncomingText;
    }
    synchronized (history) {
      history.add(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", memoryTurnLabel))));
      history.add(new JSONObject().put("role", "model").put("parts", new JSONArray().put(new JSONObject().put("text", reply))));
      while (history.size() > 20) history.remove(0);
    }
    saveContactExchange(prefs, contactKey, sender, memoryTurnLabel, reply, senderTone);
    if (state != null) markReplySent(prefs, state, reply);
    long elapsedMs = Math.max(1L, System.currentTimeMillis() - genStartMs);
    recordReplyMetrics(prefs, detectedLang, elapsedMs);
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
    if (prefs == null) return;
    try {
      String detectedLang = GeminiAccess.detectIncomingLanguage(incoming, prefs.getString("language", "hi-IN"));
      int wordCount = GeminiAccess.countWords(reply);
      JSONObject analytics = getAnalyticsObject(prefs);
      long lastLatency = analytics != null ? analytics.optLong("lastLatencyMs", 0L) : 0L;
      JSONArray current = new JSONArray(prefs.getString("whatsapp_autoreply_log", "[]"));
      JSONArray next = new JSONArray();
      JSONObject entry = new JSONObject()
        .put("id", String.valueOf(System.currentTimeMillis()) + "_" + Integer.toHexString((sender + "|" + status).hashCode() & 0xfff))
        .put("at", System.currentTimeMillis())
        .put("sender", sender == null ? "Unknown" : sender)
        .put("incoming", truncate(incoming, 140))
        .put("reply", truncate(reply, 240))
        .put("status", status)
        .put("detectedLang", detectedLang)
        .put("wordCount", wordCount)
        .put("responseTimeMs", "sent".equals(status) || "prepared".equals(status) ? lastLatency : 0L)
        .put("note", note == null ? "" : note);
      next.put(entry);
      for (int i = 0; i < Math.min(current.length(), MAX_LOGS - 1); i++) {
        next.put(current.getJSONObject(i));
      }
      prefs.edit().putString("whatsapp_autoreply_log", next.toString()).apply();

      if ("failed".equals(status) || "skipped".equals(status)) {
        incrementOutcomeStat(prefs, status);
      }

      if (context != null) {
        Intent eventIntent = new Intent(ACTION_AUTO_REPLY_EVENT).setPackage(context.getPackageName());
        eventIntent.putExtra("entry", entry.toString());
        context.sendBroadcast(eventIntent);
      }
    } catch (Exception ignored) {}
  }

  public static void deleteAutoReplyLogEntry(SharedPreferences prefs, String id) {
    if (prefs == null || id == null || id.trim().isEmpty()) return;
    try {
      JSONArray current = new JSONArray(prefs.getString("whatsapp_autoreply_log", "[]"));
      JSONArray next = new JSONArray();
      for (int i = 0; i < current.length(); i++) {
        JSONObject item = current.optJSONObject(i);
        if (item == null) continue;
        if (id.equals(item.optString("id", ""))) continue;
        next.put(item);
      }
      prefs.edit().putString("whatsapp_autoreply_log", next.toString()).commit();
    } catch (Exception ignored) {}
  }

  public static void recordSkipEvent(
      Context context,
      SharedPreferences prefs,
      String sender,
      String incoming,
      String reason) {
    if (prefs == null || sender == null || sender.trim().isEmpty()) return;
    String key = normalizeForDedup(sender) + "|" + normalizeForDedup(incoming) + "|" + normalizeForDedup(reason);
    long now = System.currentTimeMillis();
    Long prev = RECENT_SKIP_LOGS.get(key);
    if (prev != null && (now - prev) < SKIP_LOG_DEDUP_MS) return;
    if (RECENT_SKIP_LOGS.size() > 160) RECENT_SKIP_LOGS.clear();
    RECENT_SKIP_LOGS.put(key, now);
    recordEvent(context, prefs, sender, incoming, "", "skipped", reason);
  }

  // --- Reliable Retry Queue ---
  public static void enqueueRetryItem(
      SharedPreferences prefs,
      String pkg,
      String sbnKey,
      String sender,
      String incomingText,
      long msgTimestamp,
      boolean isGroup,
      String incomingId,
      String lastError) {
    if (prefs == null || sender == null || incomingText == null || incomingText.trim().isEmpty()) return;
    synchronized (QUEUE_LOCK) {
      try {
        JSONArray queue = new JSONArray(prefs.getString(KEY_RETRY_QUEUE_JSON, "[]"));
        String normSender = normalizeForDedup(sender);
        String normMsg = normalizeForDedup(incomingText);
        long now = System.currentTimeMillis();
        JSONArray next = new JSONArray();
        boolean updatedExisting = false;
        for (int i = 0; i < queue.length(); i++) {
          JSONObject item = queue.optJSONObject(i);
          if (item == null) continue;
          if (normSender.equals(normalizeForDedup(item.optString("sender", "")))
              && normMsg.equals(normalizeForDedup(item.optString("incoming", "")))) {
            int attempts = item.optInt("attempts", 0) + 1;
            if (attempts <= 3) {
              long backoff = attempts == 1 ? 2500L : (attempts == 2 ? 7000L : 16000L);
              item.put("attempts", attempts);
              item.put("nextRetryAt", now + backoff);
              item.put("lastError", truncate(lastError, 180));
              if (incomingId != null && !incomingId.isEmpty()) item.put("incomingId", incomingId);
              next.put(item);
            }
            updatedExisting = true;
          } else {
            next.put(item);
          }
        }
        if (!updatedExisting && next.length() < MAX_RETRY_ITEMS) {
          JSONObject fresh = new JSONObject()
            .put("id", now + "_" + Integer.toHexString((sender + "|" + incomingText).hashCode() & 0xffff))
            .put("pkg", pkg == null ? "com.whatsapp" : pkg)
            .put("sbnKey", sbnKey == null ? "" : sbnKey)
            .put("sender", sender.trim())
            .put("incoming", truncate(incomingText, 4200))
            .put("msgTimestamp", msgTimestamp)
            .put("isGroup", isGroup)
            .put("incomingId", incomingId == null ? "" : incomingId)
            .put("attempts", 1)
            .put("nextRetryAt", now + 2500L)
            .put("lastError", truncate(lastError, 180));
          next.put(fresh);
        }
        prefs.edit().putString(KEY_RETRY_QUEUE_JSON, next.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  public static List<JSONObject> popDueRetryItems(SharedPreferences prefs) {
    List<JSONObject> due = new ArrayList<>();
    if (prefs == null) return due;
    synchronized (QUEUE_LOCK) {
      try {
        JSONArray queue = new JSONArray(prefs.getString(KEY_RETRY_QUEUE_JSON, "[]"));
        if (queue.length() == 0) return due;
        long now = System.currentTimeMillis();
        JSONArray remaining = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
          JSONObject item = queue.optJSONObject(i);
          if (item == null) continue;
          if (now >= item.optLong("nextRetryAt", 0L)) {
            due.add(item);
          } else {
            remaining.put(item);
          }
        }
        if (!due.isEmpty()) {
          prefs.edit().putString(KEY_RETRY_QUEUE_JSON, remaining.toString()).apply();
        }
      } catch (Exception ignored) {}
    }
    return due;
  }

  public static void removeFromRetryQueue(SharedPreferences prefs, String sender, String incomingText) {
    if (prefs == null || sender == null || incomingText == null) return;
    synchronized (QUEUE_LOCK) {
      try {
        JSONArray queue = new JSONArray(prefs.getString(KEY_RETRY_QUEUE_JSON, "[]"));
        if (queue.length() == 0) return;
        String normSender = normalizeForDedup(sender);
        String normMsg = normalizeForDedup(incomingText);
        JSONArray remaining = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
          JSONObject item = queue.optJSONObject(i);
          if (item == null) continue;
          if (normSender.equals(normalizeForDedup(item.optString("sender", "")))
              && normMsg.equals(normalizeForDedup(item.optString("incoming", "")))) {
            continue;
          }
          remaining.put(item);
        }
        prefs.edit().putString(KEY_RETRY_QUEUE_JSON, remaining.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  public static int getRetryQueueCount(SharedPreferences prefs) {
    if (prefs == null) return 0;
    synchronized (QUEUE_LOCK) {
      try {
        return new JSONArray(prefs.getString(KEY_RETRY_QUEUE_JSON, "[]")).length();
      } catch (Exception ignored) {
        return 0;
      }
    }
  }

  // --- Contact Rules, Manual Overrides, Draft Mode & Unknown Spam Protection ---
  public static JSONObject getContactRulesObject(SharedPreferences prefs) {
    synchronized (RULES_LOCK) {
      try {
        JSONObject obj = (prefs != null) ? new JSONObject(prefs.getString(KEY_CONTACT_RULES_JSON, "{}")) : new JSONObject();
        if (!obj.has("savedContactStyle")) obj.put("savedContactStyle", "warm_friendly");
        if (!obj.has("unknownBehavior")) obj.put("unknownBehavior", "cautious");
        if (!obj.has("spamGuardEnabled")) obj.put("spamGuardEnabled", true);
        if (!obj.has("overrides") || !(obj.opt("overrides") instanceof JSONObject)) obj.put("overrides", new JSONObject());
        return obj;
      } catch (Exception ignored) {
        return new JSONObject();
      }
    }
  }

  public static void saveContactRulesObject(SharedPreferences prefs, JSONObject rules) {
    if (prefs == null || rules == null) return;
    synchronized (RULES_LOCK) {
      prefs.edit().putString(KEY_CONTACT_RULES_JSON, rules.toString()).commit();
    }
  }

  public static boolean isSavedContact(Context context, String sender) {
    if (sender == null || sender.trim().isEmpty()) return false;
    String trimmed = sender.trim();
    String digitsOnly = trimmed.replaceAll("[\\s()+\\-]", "");
    boolean looksLikeRawNumber = trimmed.startsWith("+") || (digitsOnly.length() >= 7 && digitsOnly.matches("^\\d+$"));
    if (!looksLikeRawNumber) {
      return true; // Saved display name in WhatsApp
    }
    Boolean cached = SAVED_CONTACT_CACHE.get(trimmed);
    if (cached != null) return cached;
    boolean found = false;
    if (context != null && context.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
      android.database.Cursor c = null;
      try {
        android.net.Uri uri = android.net.Uri.withAppendedPath(android.provider.ContactsContract.PhoneLookup.CONTENT_FILTER_URI, android.net.Uri.encode(trimmed));
        c = context.getContentResolver().query(uri, new String[] { android.provider.ContactsContract.PhoneLookup._ID }, null, null, null);
        found = c != null && c.moveToFirst();
      } catch (Exception ignored) {
      } finally {
        if (c != null) c.close();
      }
    }
    if (SAVED_CONTACT_CACHE.size() > 200) SAVED_CONTACT_CACHE.clear();
    SAVED_CONTACT_CACHE.put(trimmed, found);
    return found;
  }

  public static JSONObject getContactOverride(SharedPreferences prefs, String sender) {
    return getContactOverride(null, prefs, sender);
  }

  public static JSONObject getContactOverride(Context context, SharedPreferences prefs, String sender) {
    if (prefs == null || sender == null || sender.trim().isEmpty()) return null;
    JSONObject rules = getContactRulesObject(prefs);
    JSONObject overrides = rules.optJSONObject("overrides");
    if (overrides == null || overrides.length() == 0) return null;
    String directNorm = normalizeForDedup(sender);
    JSONObject direct = overrides.optJSONObject(directNorm);
    if (direct != null) return direct;
    List<String> senderAliases = buildSenderAliasSet(context, sender);
    Iterator<String> keys = overrides.keys();
    while (keys.hasNext()) {
      String k = keys.next();
      JSONObject ov = overrides.optJSONObject(k);
      if (ov == null) continue;
      String displayName = ov.optString("displayName", "");
      if (doesAliasSetMatchRuleTarget(senderAliases, k) || doesAliasSetMatchRuleTarget(senderAliases, displayName)) {
        return ov;
      }
      if (!displayName.isEmpty()) {
        List<String> ovAliases = buildSenderAliasSet(context, displayName);
        if (doesAliasSetMatchRuleTarget(ovAliases, sender)) {
          return ov;
        }
      }
    }
    return null;
  }

  public static String resolveEffectiveMoodForContact(String globalPersonalityMode, String ruleTag) {
    String tag = ruleTag == null ? "" : ruleTag.trim().toLowerCase(Locale.ROOT);
    if (!tag.isEmpty()) {
      if (tag.contains("family") || tag.contains("mom") || tag.contains("mum") || tag.contains("mummy")
          || tag.contains("maa") || tag.contains("mother") || tag.contains("dad") || tag.contains("papa")
          || tag.contains("father") || tag.contains("parents") || tag.contains("bhai") || tag.contains("brother")
          || tag.contains("behen") || tag.contains("sister") || tag.contains("didi") || tag.contains("home")) {
        return "family";
      }
      if (tag.contains("girlfriend") || tag.equals("gf")) return "girlfriend";
      if (tag.contains("boyfriend") || tag.equals("bf")) return "boyfriend";
      if (tag.contains("work") || tag.contains("client") || tag.contains("boss") || tag.contains("office") || tag.contains("business")) {
        return "professional";
      }
      if (tag.contains("friend")) return "friendly";
    }
    return GeminiAccess.normalizePersonalityMode(globalPersonalityMode);
  }

  public static String formatRuleMatchLogNote(String sender, JSONObject ov) {
    if (ov == null) return "No rule matched";
    String display = ov.optString("displayName", sender == null ? "" : sender).trim();
    String cat = ov.optString("category", "").trim();
    String note = ov.optString("customNote", "").trim();
    StringBuilder sb = new StringBuilder();
    sb.append("Rule matched: ");
    if (!display.isEmpty()) sb.append(display);
    if (!cat.isEmpty()) sb.append(" / ").append(cat);
    if (!note.isEmpty()) sb.append(" / ").append(truncate(note, 60));
    if (ov.optBoolean("paused", false)) sb.append(" [paused]");
    else if (ov.optBoolean("draftOnly", false)) sb.append(" [draft only]");
    return sb.toString();
  }

  public static String appendStateLogNotes(String baseNote, ChatState state) {
    StringBuilder sb = new StringBuilder();
    if (baseNote != null && !baseNote.trim().isEmpty()) sb.append(baseNote.trim());
    if (state != null) {
      if (state.lastRuleMatchNote != null && !state.lastRuleMatchNote.isEmpty()) {
        if (sb.length() > 0) sb.append(" · ");
        sb.append(state.lastRuleMatchNote);
      }
      if (state.lastSafetyNote != null && !state.lastSafetyNote.isEmpty()) {
        if (sb.length() > 0) sb.append(" · ");
        sb.append(state.lastSafetyNote);
      }
      if (state.lastVideoLogNote != null && !state.lastVideoLogNote.isEmpty()) {
        if (sb.length() > 0) sb.append(" · ");
        sb.append(state.lastVideoLogNote);
      }
    }
    return sb.toString();
  }

  public static String resolveSenderPhoneDigits(Context context, String sender) {
    List<String> aliases = buildSenderAliasSet(context, sender);
    String best = "";
    for (int i = 0; i < aliases.size(); i++) {
      String alias = aliases.get(i);
      if (alias == null) continue;
      String digits = alias.replaceAll("\\D+", "");
      if (digits.length() >= 10) {
        if (digits.length() == 10) {
          // Prefix default India/local country code only if raw alias lacked '+'
          if (best.isEmpty()) best = digits;
        } else {
          return digits;
        }
      }
    }
    return best;
  }

  public static void setContactOverride(
      SharedPreferences prefs,
      String sender,
      Boolean paused,
      Boolean draftOnly,
      String category,
      String customNote) {
    if (prefs == null || sender == null || sender.trim().isEmpty()) return;
    String last10 = extractNormalizedPhoneLast10(sender);
    String key = !last10.isEmpty() ? last10 : normalizeForDedup(sender);
    JSONObject rules = getContactRulesObject(prefs);
    JSONObject overrides = rules.optJSONObject("overrides");
    if (overrides == null) overrides = new JSONObject();
    try {
      String normRaw = normalizeForDedup(sender);
      if (!key.equals(normRaw) && overrides.has(normRaw) && !overrides.has(key)) {
        overrides.put(key, overrides.optJSONObject(normRaw));
        overrides.remove(normRaw);
      }
      JSONObject entry = overrides.optJSONObject(key);
      if (entry == null) entry = new JSONObject();
      entry.put("displayName", sender.trim());
      if (paused != null) entry.put("paused", paused.booleanValue());
      if (draftOnly != null) entry.put("draftOnly", draftOnly.booleanValue());
      if (category != null) entry.put("category", category.trim());
      if (customNote != null) entry.put("customNote", customNote.trim());
      boolean emptyRule = !entry.optBoolean("paused", false) && !entry.optBoolean("draftOnly", false)
        && entry.optString("customNote", "").isEmpty() && entry.optString("category", "").isEmpty();
      if (emptyRule) overrides.remove(key);
      else overrides.put(key, entry);
      rules.put("overrides", overrides);
      saveContactRulesObject(prefs, rules);
    } catch (Exception ignored) {}
  }

  public static boolean isChatManuallyPaused(SharedPreferences prefs, String sender) {
    return isChatManuallyPaused(null, prefs, sender);
  }

  public static boolean isChatManuallyPaused(Context context, SharedPreferences prefs, String sender) {
    JSONObject ov = getContactOverride(context, prefs, sender);
    return ov != null && ov.optBoolean("paused", false);
  }

  public static boolean isChatDraftOnly(Context context, SharedPreferences prefs, String sender) {
    JSONObject ov = getContactOverride(context, prefs, sender);
    if (ov != null && ov.optBoolean("draftOnly", false)) return true;
    if (!isSavedContact(context, sender)) {
      JSONObject rules = getContactRulesObject(prefs);
      return "draft_only".equals(rules.optString("unknownBehavior", "cautious"));
    }
    return false;
  }

  public static boolean isUnknownContactBlocked(Context context, SharedPreferences prefs, String sender) {
    if (isSavedContact(context, sender)) return false;
    JSONObject rules = getContactRulesObject(prefs);
    return "ignore".equals(rules.optString("unknownBehavior", "cautious"));
  }

  public static boolean isUnknownSpamFlood(Context context, SharedPreferences prefs, String sender, String incomingText) {
    if (isSavedContact(context, sender)) return false;
    JSONObject rules = getContactRulesObject(prefs);
    if (!rules.optBoolean("spamGuardEnabled", true)) return false;
    String key = normalizeForDedup(sender);
    long now = System.currentTimeMillis();
    List<Long> times = UNKNOWN_FLOOD_TIMES.get(key);
    if (times == null) {
      times = new ArrayList<>();
      if (UNKNOWN_FLOOD_TIMES.size() > 120) UNKNOWN_FLOOD_TIMES.clear();
      UNKNOWN_FLOOD_TIMES.put(key, times);
    }
    synchronized (times) {
      for (int i = times.size() - 1; i >= 0; i--) {
        if ((now - times.get(i)) > 60000L) times.remove(i);
      }
      times.add(now);
      return times.size() >= 4;
    }
  }

  private static String buildContactRuleDirective(Context context, SharedPreferences prefs, String sender, boolean isGroup) {
    if (isGroup) return "";
    JSONObject rules = getContactRulesObject(prefs);
    JSONObject ov = getContactOverride(context, prefs, sender);
    StringBuilder sb = new StringBuilder();
    if (ov != null) {
      String cat = ov.optString("category", "").trim();
      String note = ov.optString("customNote", "").trim();
      sb.append("STRICT RULE PRIORITY FOR THIS CHAT: 1) Follow Contact Instruction first (highest priority), 2) then Group Tag mood, 3) then global mood. ");
      if (!note.isEmpty()) sb.append("CONTACT INSTRUCTION (HIGHEST PRIORITY): ").append(note).append(". ");
      if (!cat.isEmpty()) sb.append("CONTACT GROUP TAG (").append(cat.toUpperCase(Locale.ROOT)).append("): Adapt mood & respectfulness accordingly. ");
    }
    if (isSavedContact(context, sender)) {
      String savedStyle = rules.optString("savedContactStyle", "warm_friendly");
      if ("professional".equals(savedStyle)) sb.append("Saved contact default: keep replies clear and respectful.");
      else if ("normal".equals(savedStyle)) sb.append("Saved contact default: chat naturally like a real friend.");
      else sb.append("Saved contact (family/friend): be naturally warm, casual, and personal.");
    } else {
      String unkBehavior = rules.optString("unknownBehavior", "cautious");
      if ("cautious".equals(unkBehavior)) {
        sb.append("UNKNOWN NUMBER RULE: Sender is an unsaved/unknown number. Reply naturally & concisely without oversharing private family info or personal address.");
      }
    }
    return sb.toString().trim();
  }

  // --- Schedule / Time-Based Auto-Reply ---
  public static JSONObject getScheduleObject(SharedPreferences prefs) {
    try {
      JSONObject obj = (prefs != null) ? new JSONObject(prefs.getString(KEY_SCHEDULE_JSON, "{}")) : new JSONObject();
      if (!obj.has("enabled")) obj.put("enabled", false);
      if (!obj.has("nightEnabled")) obj.put("nightEnabled", true);
      if (!obj.has("nightStart")) obj.put("nightStart", "23:00");
      if (!obj.has("nightEnd")) obj.put("nightEnd", "07:00");
      if (!obj.has("nightAction")) obj.put("nightAction", "quiet_reply");
      if (!obj.has("nightMessage")) obj.put("nightMessage", "Late night right now—I'll check properly in the morning.");
      if (!obj.has("officeEnabled")) obj.put("officeEnabled", false);
      if (!obj.has("officeStart")) obj.put("officeStart", "09:30");
      if (!obj.has("officeEnd")) obj.put("officeEnd", "18:30");
      if (!obj.has("officeAction")) obj.put("officeAction", "professional_reply");
      if (!obj.has("officeMessage")) obj.put("officeMessage", "At work right now—will get back properly shortly.");
      if (!obj.has("customDndEnabled")) obj.put("customDndEnabled", false);
      if (!obj.has("customDndStart")) obj.put("customDndStart", "20:00");
      if (!obj.has("customDndEnd")) obj.put("customDndEnd", "21:30");
      if (!obj.has("customDndAction")) obj.put("customDndAction", "dnd_skip");
      if (!obj.has("customDndMessage")) obj.put("customDndMessage", "In focus/DND time right now, will reply soon.");
      return obj;
    } catch (Exception ignored) {
      return new JSONObject();
    }
  }

  public static void saveScheduleObject(SharedPreferences prefs, JSONObject schedule) {
    if (prefs == null || schedule == null) return;
    prefs.edit().putString(KEY_SCHEDULE_JSON, schedule.toString()).commit();
  }

  private static int parseMinutesOfDay(String hhmm, int fallbackMinutes) {
    if (hhmm == null || !hhmm.contains(":")) return fallbackMinutes;
    try {
      String[] parts = hhmm.trim().split(":");
      int h = Math.max(0, Math.min(23, Integer.parseInt(parts[0].trim())));
      int m = Math.max(0, Math.min(59, Integer.parseInt(parts[1].trim())));
      return h * 60 + m;
    } catch (Exception ignored) {
      return fallbackMinutes;
    }
  }

  private static boolean isMinuteInWindow(int currentMin, int startMin, int endMin) {
    if (startMin == endMin) return false;
    if (startMin < endMin) return currentMin >= startMin && currentMin < endMin;
    return currentMin >= startMin || currentMin < endMin;
  }

  public static String getActiveScheduleSkipReason(SharedPreferences prefs) {
    JSONObject sch = getScheduleObject(prefs);
    if (!sch.optBoolean("enabled", false)) return "";
    java.util.Calendar cal = java.util.Calendar.getInstance();
    int nowMin = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE);
    if (sch.optBoolean("customDndEnabled", false)
        && isMinuteInWindow(nowMin, parseMinutesOfDay(sch.optString("customDndStart", "20:00"), 1200), parseMinutesOfDay(sch.optString("customDndEnd", "21:30"), 1290))
        && "dnd_skip".equals(sch.optString("customDndAction", "dnd_skip"))) {
      return "Skipped during Custom DND schedule window.";
    }
    if (sch.optBoolean("nightEnabled", true)
        && isMinuteInWindow(nowMin, parseMinutesOfDay(sch.optString("nightStart", "23:00"), 1380), parseMinutesOfDay(sch.optString("nightEnd", "07:00"), 420))
        && "dnd_skip".equals(sch.optString("nightAction", "quiet_reply"))) {
      return "Skipped during Night DND hours.";
    }
    return "";
  }

  private static String getActiveScheduleDirective(SharedPreferences prefs) {
    JSONObject sch = getScheduleObject(prefs);
    if (!sch.optBoolean("enabled", false)) return "";
    java.util.Calendar cal = java.util.Calendar.getInstance();
    int nowMin = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE);
    if (sch.optBoolean("customDndEnabled", false)
        && isMinuteInWindow(nowMin, parseMinutesOfDay(sch.optString("customDndStart", "20:00"), 1200), parseMinutesOfDay(sch.optString("customDndEnd", "21:30"), 1290))) {
      String msg = sch.optString("customDndMessage", "").trim();
      if (!msg.isEmpty()) return "SCHEDULE (CUSTOM FOCUS WINDOW ACTIVE): Convey naturally in the sender's language: \"" + msg + "\"";
    }
    if (sch.optBoolean("nightEnabled", true)
        && isMinuteInWindow(nowMin, parseMinutesOfDay(sch.optString("nightStart", "23:00"), 1380), parseMinutesOfDay(sch.optString("nightEnd", "07:00"), 420))) {
      String msg = sch.optString("nightMessage", "").trim();
      return "SCHEDULE (NIGHT HOURS ACTIVE): Keep the reply sleepy/brief and mention catching up tomorrow if helpful"
        + (msg.isEmpty() ? "." : " (hint: \"" + msg + "\").");
    }
    if (sch.optBoolean("officeEnabled", false)
        && isMinuteInWindow(nowMin, parseMinutesOfDay(sch.optString("officeStart", "09:30"), 570), parseMinutesOfDay(sch.optString("officeEnd", "18:30"), 1110))) {
      String action = sch.optString("officeAction", "professional_reply");
      String msg = sch.optString("officeMessage", "").trim();
      if ("custom_reply".equals(action) && !msg.isEmpty()) {
        return "SCHEDULE (OFFICE HOURS ACTIVE): Convey naturally in the sender's language that you're at work: \"" + msg + "\"";
      }
      return "SCHEDULE (OFFICE HOURS ACTIVE): Keep tone crisp, sharp, and work-appropriate.";
    }
    return "";
  }

  // --- Quick Reply Templates ---
  public static JSONArray getQuickTemplatesArray(SharedPreferences prefs) {
    try {
      String raw = prefs == null ? "" : prefs.getString(KEY_TEMPLATES_JSON, "");
      if (raw == null || raw.trim().isEmpty()) {
        return new JSONArray()
          .put(new JSONObject().put("id", "tpl_busy").put("triggerKeywords", "call me, busy, free ho").put("replyText", "Abhi thoda busy hoon, thodi der mein call/text karta hoon.").put("enabled", false))
          .put(new JSONObject().put("id", "tpl_address").put("triggerKeywords", "location, address, kahan ho").put("replyText", "Bas nikal raha hoon, thodi der mein pahunch ke batata hoon.").put("enabled", false));
      }
      return new JSONArray(raw);
    } catch (Exception ignored) {
      return new JSONArray();
    }
  }

  public static void saveQuickTemplatesArray(SharedPreferences prefs, JSONArray arr) {
    if (prefs == null || arr == null) return;
    prefs.edit().putString(KEY_TEMPLATES_JSON, arr.toString()).commit();
  }

  private static String matchQuickTemplate(SharedPreferences prefs, String incomingText) {
    if (prefs == null || incomingText == null || incomingText.trim().isEmpty()) return null;
    String lower = incomingText.toLowerCase(Locale.ROOT);
    JSONArray templates = getQuickTemplatesArray(prefs);
    for (int i = 0; i < templates.length(); i++) {
      JSONObject tpl = templates.optJSONObject(i);
      if (tpl == null || !tpl.optBoolean("enabled", true)) continue;
      String replyText = tpl.optString("replyText", "").trim();
      String keywordsRaw = tpl.optString("triggerKeywords", "");
      if (replyText.isEmpty() || keywordsRaw.trim().isEmpty()) continue;
      String[] kws = keywordsRaw.split("[,\\n]+");
      for (int k = 0; k < kws.length; k++) {
        String kw = kws[k].trim().toLowerCase(Locale.ROOT);
        if (kw.length() >= 2 && lower.contains(kw)) {
          return replyText;
        }
      }
    }
    return null;
  }

  // --- Analytics & Daily Summary Digest ---
  private static String todayDateKey() {
    return new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new java.util.Date());
  }

  private static void incrementOutcomeStat(SharedPreferences prefs, String status) {
    if (prefs == null) return;
    synchronized (ANALYTICS_LOCK) {
      try {
        JSONObject obj = getAnalyticsObject(prefs);
        if ("skipped".equals(status)) obj.put("skippedCount", obj.optInt("skippedCount", 0) + 1);
        else if ("failed".equals(status)) obj.put("failedCount", obj.optInt("failedCount", 0) + 1);
        prefs.edit().putString(KEY_ANALYTICS_JSON, obj.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  public static void recordReplyMetrics(SharedPreferences prefs, String detectedLang, long latencyMs) {
    if (prefs == null) return;
    synchronized (ANALYTICS_LOCK) {
      try {
        JSONObject obj = getAnalyticsObject(prefs);
        String today = todayDateKey();
        if (!today.equals(obj.optString("todayDate", ""))) {
          obj.put("todayDate", today);
          obj.put("todayReplied", 0);
        }
        int total = obj.optInt("totalReplied", 0) + 1;
        int todayCount = obj.optInt("todayReplied", 0) + 1;
        long totalLatency = obj.optLong("totalLatencyMs", 0L) + Math.max(1L, latencyMs);
        obj.put("totalReplied", total);
        obj.put("todayReplied", todayCount);
        obj.put("totalLatencyMs", totalLatency);
        obj.put("lastLatencyMs", latencyMs);
        obj.put("avgLatencyMs", total > 0 ? (totalLatency / total) : latencyMs);

        JSONObject langs = obj.optJSONObject("languageCounts");
        if (langs == null) langs = new JSONObject();
        String langKey = (detectedLang == null || detectedLang.isEmpty()) ? "en" : detectedLang;
        langs.put(langKey, langs.optInt(langKey, 0) + 1);
        obj.put("languageCounts", langs);

        prefs.edit().putString(KEY_ANALYTICS_JSON, obj.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  public static JSONObject getAnalyticsObject(SharedPreferences prefs) {
    synchronized (ANALYTICS_LOCK) {
      try {
        JSONObject obj = (prefs != null) ? new JSONObject(prefs.getString(KEY_ANALYTICS_JSON, "{}")) : new JSONObject();
        String today = todayDateKey();
        if (!today.equals(obj.optString("todayDate", ""))) {
          obj.put("todayDate", today);
          obj.put("todayReplied", 0);
        }
        if (!obj.has("totalReplied")) obj.put("totalReplied", 0);
        if (!obj.has("todayReplied")) obj.put("todayReplied", 0);
        if (!obj.has("skippedCount")) obj.put("skippedCount", 0);
        if (!obj.has("failedCount")) obj.put("failedCount", 0);
        if (!obj.has("avgLatencyMs")) obj.put("avgLatencyMs", 0L);
        if (!obj.has("lastLatencyMs")) obj.put("lastLatencyMs", 0L);
        if (!obj.has("languageCounts") || !(obj.opt("languageCounts") instanceof JSONObject)) {
          obj.put("languageCounts", new JSONObject());
        }
        int reviewCount = 0;
        JSONArray inbox = getIncomingMessagesArray(prefs);
        for (int i = 0; i < inbox.length(); i++) {
          JSONObject msg = inbox.optJSONObject(i);
          if (msg == null) continue;
          String st = msg.optString("textStatus", "none");
          if ("prepared".equals(st) || "failed".equals(st) || "pending".equals(st)) reviewCount++;
        }
        obj.put("needsReviewCount", reviewCount);
        obj.put("retryQueueCount", getRetryQueueCount(prefs));
        return obj;
      } catch (Exception ignored) {
        return new JSONObject();
      }
    }
  }

  public static String buildDailyDigestText(SharedPreferences prefs) {
    JSONObject analytics = getAnalyticsObject(prefs);
    int replied = analytics.optInt("todayReplied", 0);
    int review = analytics.optInt("needsReviewCount", 0);
    return replied + " messages auto-replied today, " + review + " need review.";
  }

  public static String buildExportBackupJson(SharedPreferences prefs) {
    try {
      JSONObject export = new JSONObject();
      export.put("exportedAt", System.currentTimeMillis());
      export.put("app", "DARK MASK AI — AI Max");
      export.put("analytics", getAnalyticsObject(prefs));
      export.put("logs", prefs == null ? new JSONArray() : new JSONArray(prefs.getString("whatsapp_autoreply_log", "[]")));
      export.put("incomingMessages", getIncomingMessagesArray(prefs));
      export.put("quickTemplates", getQuickTemplatesArray(prefs));
      export.put("contactRules", getContactRulesObject(prefs));
      export.put("schedule", getScheduleObject(prefs));
      return export.toString(2);
    } catch (Exception ignored) {
      return "{}";
    }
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
      String textReply,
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
        String normSender = normalizeForDedup(sender);
        String normIncoming = normalizeForDedup(incomingText);
        for (int i = 0; i < current.length(); i++) {
          JSONObject obj = current.optJSONObject(i);
          if (obj == null) continue;
          if (existingId != null && !existingId.trim().isEmpty()) {
            if (id.equals(obj.optString("id", ""))) {
              found = obj;
              foundIndex = i;
              break;
            }
          } else if (i < 20
              && normSender.equals(normalizeForDedup(obj.optString("sender", "")))
              && normIncoming.equals(normalizeForDedup(obj.optString("message", "")))) {
            String prevStatus = obj.optString("textStatus", "none");
            if (!"sent".equals(prevStatus)) {
              found = obj;
              foundIndex = i;
              id = obj.optString("id", id);
              break;
            }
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
        if (textReply != null) entry.put("textReply", truncate(textReply, 240));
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
