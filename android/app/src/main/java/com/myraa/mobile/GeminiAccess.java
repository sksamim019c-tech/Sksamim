package com.myraa.mobile;

import org.json.*;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Metadata-only credential checks and safe errors. Provider bodies never reach UI/logs. */
public final class GeminiAccess {
  public static final String CREATOR_OWNER_RESPONSE = "My creator and developer is SK Sefa Official.";
  public static final String OWNER_MAIN_YOUTUBE_URL = "https://youtube.com/@sksefa.official?si=jcT_USKQIToKz6Uo";
  public static final String OWNER_GAMING_YOUTUBE_URL = "https://youtube.com/@nova_proxy__.ios_007?si=pPDB5GM52cbdPs9d";
  public static final String OWNER_WHATSAPP_CHANNEL_URL = "https://chat.whatsapp.com/CIXDNgeHjgk9hAVH8PWWgm?s=cl&p=a&iam=2";
  public static final String DEFAULT_PERSONALITY_MODE = "friendly";

  public interface Connections { HttpsURLConnection open(URL url) throws IOException; }
  public interface ConnectionObserver { void opened(HttpsURLConnection connection); }
  private final Connections connections;
  public GeminiAccess() { this(url -> (HttpsURLConnection) url.openConnection()); }
  public GeminiAccess(Connections connections) { this.connections = connections; }

  public static final class TtsAudio {
    public final byte[] pcmBytes;
    public final int sampleRate;
    public TtsAudio(byte[] pcmBytes, int sampleRate) {
      this.pcmBytes = pcmBytes;
      this.sampleRate = sampleRate;
    }
  }

  public static final class Failure extends Exception {
    public final String code;
    public final int status;
    public Failure(String code, int status, String message) { super(message); this.code = code; this.status = status; }
  }

  public static Failure failure(int status, String payload) {
    if (status == 429) return new Failure("QUOTA_EXCEEDED", status, "Google's quota for this model is exhausted. Your key may still be valid. Wait for quota to reset or choose another model you can use.");
    if (status >= 500) return new Failure("PROVIDER_UNAVAILABLE", status, "Google is temporarily unavailable. Your key and conversation were kept. Try again later.");
    String reason = "", message = "";
    try {
      JSONObject error = new JSONObject(payload).optJSONObject("error");
      if (error != null) {
        message = error.optString("message");
        JSONArray details = error.optJSONArray("details");
        if (details != null) for (int i = 0; i < details.length(); i++) {
          JSONObject detail = details.optJSONObject(i);
          if (detail != null && !detail.optString("reason").isEmpty()) { reason = detail.optString("reason"); break; }
        }
      }
    } catch (JSONException ignored) {}
    Map<String,String> known = new LinkedHashMap<>();
    known.put("ACCOUNT_STATE_INVALID", "Google says the service account linked to this key is disabled or deleted. Create a key linked to an active service account in Google AI Studio, or have your project administrator restore it.");
    known.put("CONSUMER_SUSPENDED", "Google says this key's project or consumer is suspended. Resolve its status in Google AI Studio or Google Cloud, then check the key again. Changing MYRAA's model cannot repair a suspended project.");
    known.put("API_KEY_INVALID", "Google says this API key is invalid. Create a replacement in Google AI Studio and enter it only in the key field.");
    known.put("API_KEY_EXPIRED", "Google says this API key has expired. Create a replacement in Google AI Studio.");
    known.put("API_KEY_SERVICE_BLOCKED", "This key is not allowed to use the Gemini API. Check its API restrictions and linked project in Google Cloud.");
    known.put("SERVICE_DISABLED", "The Gemini API is disabled for this key's project. Enable the Generative Language API in Google Cloud.");
    known.put("API_KEY_HTTP_REFERRER_BLOCKED", "This key's website restrictions do not permit this Android app. Review its application restrictions in Google Cloud.");
    known.put("API_KEY_IP_ADDRESS_BLOCKED", "Google blocked this key because of its allowed IP addresses. Review its application restrictions in Google Cloud.");
    known.put("API_KEY_ANDROID_APP_BLOCKED", "This key's Android application restrictions do not match MYRAA's package and signing certificate. Review them in Google Cloud.");
    for (Map.Entry<String,String> entry : known.entrySet()) {
      if (entry.getKey().equals(reason) || message.contains(entry.getKey())) return new Failure(entry.getKey(), status, entry.getValue());
    }
    String lower = message.toLowerCase(Locale.ROOT);
    if (lower.contains("leaked") || lower.contains("exposed")) return new Failure("API_KEY_LEAKED", status, "Google blocked this key as exposed. Replace it in Google AI Studio and paste the new key only into MYRAA's key field, never into chat.");
    if (lower.contains("api key not valid")) return new Failure("API_KEY_INVALID", status, known.get("API_KEY_INVALID"));
    if (status == 404) return new Failure("MODEL_UNAVAILABLE", status, "Google could not find this model for your key. Check the model identifier in Settings or choose a model available to your project.");
    if (status == 401 || status == 403) return new Failure("GOOGLE_ACCESS_DENIED", status, "Google denied this key or project access. Check its project, linked service account and API restrictions in Google AI Studio or Google Cloud.");
    return new Failure("GOOGLE_HTTP_ERROR", status, "Google returned HTTP " + status + ". Your key and conversation were kept.");
  }

  public void verify(String key, String model, ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) throw new Failure("KEY_FORMAT_INVALID", 0, "Enter a complete Gemini API key without spaces. Both AQ and AIza key formats are supported.");
    if (model == null || !model.matches("[A-Za-z0-9._-]{1,100}")) throw new Failure("MODEL_FORMAT_INVALID", 0, "Enter a valid Gemini model identifier.");
    HttpsURLConnection connection = null;
    try {
      connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + model));
      observer.opened(connection);
      connection.setInstanceFollowRedirects(false); connection.setRequestMethod("GET");
      connection.setConnectTimeout(10000); connection.setReadTimeout(12000);
      connection.setRequestProperty("Accept", "application/json");
      connection.setRequestProperty("x-goog-api-key", key);
      int status = connection.getResponseCode();
      if (status < 200 || status >= 300) throw failure(status, read(connection.getErrorStream(), 65536));
      JSONObject metadata = new JSONObject(read(connection.getInputStream(), 65536));
      JSONArray methods = metadata.optJSONArray("supportedGenerationMethods");
      boolean supported = false;
      if (methods != null) for (int i = 0; i < methods.length(); i++) if ("generateContent".equals(methods.optString(i))) supported = true;
      if (!supported) throw new Failure("MODEL_CHAT_UNSUPPORTED", 200, "This model does not support this app's text chat API. Choose a Gemini text model with generateContent support.");
    } finally { if (connection != null) connection.disconnect(); observer.opened(null); }
  }

  /** Mint a single-use Live-only credential. The durable key never enters WebView. */
  public String createLiveToken(String key, ConnectionObserver observer) throws Exception {
    HttpsURLConnection connection = null;
    try {
      connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/auth_tokens"));
      observer.opened(connection);
      connection.setInstanceFollowRedirects(false); connection.setRequestMethod("POST");
      connection.setConnectTimeout(10000); connection.setReadTimeout(12000); connection.setDoOutput(true);
      connection.setRequestProperty("Content-Type", "application/json"); connection.setRequestProperty("x-goog-api-key", key);
      java.text.SimpleDateFormat iso = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
      iso.setTimeZone(TimeZone.getTimeZone("UTC")); long now = System.currentTimeMillis();
      JSONObject body = new JSONObject().put("uses", 1).put("expireTime", iso.format(new Date(now + 30*60*1000)))
        .put("newSessionExpireTime", iso.format(new Date(now + 60*1000)));
      try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
      int status = connection.getResponseCode();
      if (status < 200 || status >= 300) throw failure(status, read(connection.getErrorStream(), 65536));
      String token = new JSONObject(read(connection.getInputStream(), 65536)).optString("name");
      if (!token.startsWith("auth_tokens/") || token.length() > 8192) throw new IOException("Invalid Live token response.");
      return token;
    } finally { if (connection != null) connection.disconnect(); observer.opened(null); }
  }

  /** Run a minimal text generation check and return latency in ms. */
  public long testGenerate(String key, String model, ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) throw new Failure("KEY_FORMAT_INVALID", 0, "Enter a complete Gemini API key without spaces.");
    if (model == null || !model.matches("[A-Za-z0-9._-]{1,100}")) throw new Failure("MODEL_FORMAT_INVALID", 0, "Enter a valid Gemini model identifier.");
    HttpsURLConnection connection = null;
    long start = System.currentTimeMillis();
    try {
      connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent"));
      observer.opened(connection);
      connection.setInstanceFollowRedirects(false); connection.setRequestMethod("POST");
      connection.setConnectTimeout(10000); connection.setReadTimeout(15000); connection.setDoOutput(true);
      connection.setRequestProperty("Content-Type", "application/json");
      connection.setRequestProperty("x-goog-api-key", key);
      JSONObject body = new JSONObject()
        .put("contents", new JSONArray().put(new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", "Reply with OK.")))))
        .put("generationConfig", new JSONObject().put("maxOutputTokens", 8));
      try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
      int status = connection.getResponseCode();
      if (status < 200 || status >= 300) throw failure(status, read(connection.getErrorStream(), 65536));
      read(connection.getInputStream(), 65536);
      return Math.max(1L, System.currentTimeMillis() - start);
    } finally { if (connection != null) connection.disconnect(); observer.opened(null); }
  }

  /** Fetch available Gemini model IDs for the active key. */
  public Set<String> listModels(String key, ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) throw new Failure("KEY_FORMAT_INVALID", 0, "Enter a complete Gemini API key without spaces.");
    HttpsURLConnection connection = null;
    try {
      connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100"));
      observer.opened(connection);
      connection.setInstanceFollowRedirects(false); connection.setRequestMethod("GET");
      connection.setConnectTimeout(10000); connection.setReadTimeout(15000);
      connection.setRequestProperty("Accept", "application/json");
      connection.setRequestProperty("x-goog-api-key", key);
      int status = connection.getResponseCode();
      if (status < 200 || status >= 300) throw failure(status, read(connection.getErrorStream(), 65536));
      JSONObject response = new JSONObject(read(connection.getInputStream(), 512 * 1024));
      JSONArray items = response.optJSONArray("models");
      Set<String> ids = new HashSet<>();
      if (items != null) {
        for (int i = 0; i < items.length(); i++) {
          JSONObject item = items.optJSONObject(i);
          if (item == null) continue;
          String name = item.optString("name", "");
          if (name.startsWith("models/")) name = name.substring("models/".length());
          if (!name.isEmpty()) ids.add(name);
        }
      }
      return ids;
    } finally { if (connection != null) connection.disconnect(); observer.opened(null); }
  }

  public interface StreamListener { void onDelta(String accumulatedText); }

  private static void applyLowLatencyThinking(JSONObject genConfig, String modelId, boolean disableThinkingForModel) throws JSONException {
    if (disableThinkingForModel || modelId == null) return;
    String lower = modelId.toLowerCase(Locale.ROOT);
    if (lower.contains("lite") || lower.contains("pro")) return;
    if (lower.startsWith("gemini-2.5")) {
      genConfig.put("thinkingConfig", new JSONObject().put("thinkingBudget", 0));
    } else if (lower.startsWith("gemini-4")) {
      genConfig.put("thinkingConfig", new JSONObject().put("thinkingLevel", "LOW"));
    } else if (lower.startsWith("gemini-3")) {
      genConfig.put("thinkingConfig", new JSONObject().put("thinkingLevel", "MINIMAL"));
    }
  }

  private static boolean isThinkingError(int status, String errorPayload) {
    return status == 400 && errorPayload != null && errorPayload.toLowerCase(Locale.ROOT).contains("thinking");
  }

  private static boolean isToolOrSearchError(int status, String errorPayload) {
    if (status != 400 || errorPayload == null) return false;
    String lower = errorPayload.toLowerCase(Locale.ROOT);
    return lower.contains("google_search") || lower.contains("grounding") || lower.contains("tools");
  }

  /** Stream a text reply chunk-by-chunk via SSE with automatic fallback to non-streaming / next model. */
  public String streamReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      boolean fastMode,
      StreamListener listener,
      ConnectionObserver observer) throws Exception {
    return streamReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, fastMode, false, listener, observer);
  }

  /** Stream a text reply chunk-by-chunk via SSE with optional Google Search grounding and automatic fallback. */
  public String streamReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      boolean fastMode,
      boolean enableGoogleSearch,
      StreamListener listener,
      ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) {
      throw new Failure("KEY_FORMAT_INVALID", 0, "Add a valid Gemini API key in Settings.");
    }
    if (candidateModels == null || candidateModels.isEmpty()) {
      throw new Failure("MODEL_FORMAT_INVALID", 0, "No valid Gemini model configured.");
    }

    Failure lastFailure = null;
    for (int attempt = 0; attempt < candidateModels.size(); attempt++) {
      String candidateModel = candidateModels.get(attempt);
      if (candidateModel == null || !candidateModel.matches("[A-Za-z0-9._-]{1,100}")) continue;

      boolean stripThinking = false;
      boolean stripTools = false;
      for (int pass = 0; pass < 3; pass++) {
        JSONObject genConfig = new JSONObject()
          .put("maxOutputTokens", Math.max(160, maxOutputTokens));
        if (!candidateModel.toLowerCase(Locale.ROOT).startsWith("gemini-4")) {
          genConfig.put("temperature", 0.5);
        }
        if (fastMode) applyLowLatencyThinking(genConfig, candidateModel, stripThinking);

        JSONObject request = new JSONObject()
          .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", systemInstruction))))
          .put("contents", contents)
          .put("generationConfig", genConfig);
        if (enableGoogleSearch && !stripTools) {
          request.put("tools", new JSONArray().put(new JSONObject().put("google_search", new JSONObject())));
        }

        HttpsURLConnection connection = null;
        StringBuilder accumulated = new StringBuilder();
        try {
          connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + candidateModel + ":streamGenerateContent?alt=sse"));
          if (observer != null) observer.opened(connection);
          connection.setInstanceFollowRedirects(false);
          connection.setRequestMethod("POST");
          connection.setConnectTimeout(4000);
          connection.setReadTimeout(16000);
          connection.setDoOutput(true);
          connection.setRequestProperty("Content-Type", "application/json");
          connection.setRequestProperty("Accept", "text/event-stream");
          connection.setRequestProperty("x-goog-api-key", key);
          try (OutputStream out = connection.getOutputStream()) {
            out.write(request.toString().getBytes(StandardCharsets.UTF_8));
          }
          int status = connection.getResponseCode();
          if (status >= 200 && status < 300) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
              String line;
              while ((line = reader.readLine()) != null) {
                if (!line.startsWith("data:")) continue;
                String jsonStr = line.substring(5).trim();
                if (jsonStr.isEmpty() || "[DONE]".equals(jsonStr)) continue;
                try {
                  JSONObject chunk = new JSONObject(jsonStr);
                  JSONArray candidates = chunk.optJSONArray("candidates");
                  if (candidates == null || candidates.length() == 0) continue;
                  JSONObject content = candidates.getJSONObject(0).optJSONObject("content");
                  JSONArray parts = content != null ? content.optJSONArray("parts") : null;
                  if (parts == null) continue;
                  boolean added = false;
                  for (int i = 0; i < parts.length(); i++) {
                    JSONObject part = parts.optJSONObject(i);
                    if (part != null && !part.optBoolean("thought", false)) {
                      String delta = part.optString("text", "");
                      if (!delta.isEmpty()) {
                        accumulated.append(delta);
                        added = true;
                      }
                    }
                  }
                  if (added && listener != null) {
                    listener.onDelta(accumulated.toString());
                  }
                } catch (JSONException ignored) {}
              }
            }
            String reply = accumulated.toString().trim();
            if (!reply.isEmpty()) return reply;
            break;
          }

          String errorPayload = read(connection.getErrorStream(), 65536);
          if (!stripThinking && isThinkingError(status, errorPayload)) {
            stripThinking = true;
            continue;
          }
          if (enableGoogleSearch && !stripTools && isToolOrSearchError(status, errorPayload)) {
            stripTools = true;
            continue;
          }
          lastFailure = failure(status, errorPayload);
          boolean authFailure = status == 401 || status == 403;
          if (authFailure) throw lastFailure;
          boolean retryable = status == 400 || status == 404 || status == 429 || status >= 500;
          if (!retryable) throw lastFailure;
          break;
        } catch (IOException ioError) {
          if (accumulated.length() > 0) return accumulated.toString().trim();
          if (attempt + 1 >= candidateModels.size()) {
            return generateReply(key, candidateModels.subList(attempt, candidateModels.size()), systemInstruction, contents, maxOutputTokens, enableGoogleSearch && !stripTools, observer);
          }
          break;
        } finally {
          if (connection != null) connection.disconnect();
          if (observer != null) observer.opened(null);
        }
      }
    }
    return generateReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, enableGoogleSearch, observer);
  }

  /** Generate a complete text reply with automatic model fallback across candidate models. */
  public String generateReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      ConnectionObserver observer) throws Exception {
    return generateReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, false, observer);
  }

  /** Generate a complete text reply with optional Google Search grounding and automatic model fallback. */
  public String generateReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      boolean enableGoogleSearch,
      ConnectionObserver observer) throws Exception {
    return generateReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, enableGoogleSearch, false, observer);
  }

  /** Generate a complete text reply with optional fast low-latency auto-reply timeouts and tight token ceiling. */
  public String generateReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      boolean enableGoogleSearch,
      boolean instantAutoReply,
      ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) {
      throw new Failure("KEY_FORMAT_INVALID", 0, "Add a valid Gemini API key in Settings.");
    }
    if (candidateModels == null || candidateModels.isEmpty()) {
      throw new Failure("MODEL_FORMAT_INVALID", 0, "No valid Gemini model configured.");
    }

    int effectiveMaxTokens = instantAutoReply ? Math.max(48, maxOutputTokens) : Math.max(160, maxOutputTokens);
    int connectTimeoutMs = instantAutoReply ? 3500 : 6000;
    int readTimeoutMs = instantAutoReply ? 9000 : 20000;

    Failure lastFailure = null;
    for (int attempt = 0; attempt < candidateModels.size(); attempt++) {
      String candidateModel = candidateModels.get(attempt);
      if (candidateModel == null || !candidateModel.matches("[A-Za-z0-9._-]{1,100}")) continue;
      boolean stripThinking = false;
      boolean stripTools = false;
      int ioRetries = 0;
      for (int pass = 0; pass < 4; pass++) {
        JSONObject genConfig = new JSONObject()
          .put("maxOutputTokens", effectiveMaxTokens);
        if (!candidateModel.toLowerCase(Locale.ROOT).startsWith("gemini-4")) {
          genConfig.put("temperature", instantAutoReply ? 0.65 : 0.5);
        }
        applyLowLatencyThinking(genConfig, candidateModel, stripThinking);
        JSONObject request = new JSONObject()
          .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", systemInstruction))))
          .put("contents", contents)
          .put("generationConfig", genConfig);
        if (enableGoogleSearch && !stripTools) {
          request.put("tools", new JSONArray().put(new JSONObject().put("google_search", new JSONObject())));
        }

        HttpsURLConnection connection = null;
        try {
          connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + candidateModel + ":generateContent"));
          if (observer != null) observer.opened(connection);
          connection.setInstanceFollowRedirects(false);
          connection.setRequestMethod("POST");
          connection.setConnectTimeout(connectTimeoutMs);
          connection.setReadTimeout(readTimeoutMs);
          connection.setDoOutput(true);
          connection.setRequestProperty("Content-Type", "application/json");
          connection.setRequestProperty("x-goog-api-key", key);
          try (OutputStream out = connection.getOutputStream()) {
            out.write(request.toString().getBytes(StandardCharsets.UTF_8));
          }
          int status = connection.getResponseCode();
          if (status >= 200 && status < 300) {
            String body = read(connection.getInputStream(), 1024 * 1024);
            String parsed = extractReplyText(body);
            if (!parsed.isEmpty()) return parsed;
            lastFailure = new Failure("EMPTY_REPLY", 200, "The provider returned an empty text reply.");
            break;
          }
          String errorPayload = read(connection.getErrorStream(), 65536);
          if (!stripThinking && isThinkingError(status, errorPayload)) {
            stripThinking = true;
            continue;
          }
          if (enableGoogleSearch && !stripTools && isToolOrSearchError(status, errorPayload)) {
            stripTools = true;
            continue;
          }
          lastFailure = failure(status, errorPayload);
          boolean authFailure = status == 401 || status == 403;
          if (authFailure) throw lastFailure;
          boolean retryable = status == 400 || status == 404 || status == 429 || status >= 500;
          if (!retryable || attempt + 1 >= candidateModels.size()) throw lastFailure;
          break;
        } catch (IOException ioError) {
          lastFailure = new Failure("NETWORK_ERROR", 0, ioError.getMessage() == null ? "Network request failed." : ioError.getMessage());
          if (ioRetries < 1) {
            ioRetries++;
            try { Thread.sleep(instantAutoReply ? 100L : 240L); } catch (InterruptedException ignored) {}
            continue;
          }
          if (attempt + 1 >= candidateModels.size()) throw ioError;
          break;
        } finally {
          if (connection != null) connection.disconnect();
          if (observer != null) observer.opened(null);
        }
      }
    }
    throw lastFailure != null ? lastFailure : new Exception("No response from Gemini.");
  }

  /** Generate a multimodal reply attaching an inline image (e.g. incoming WhatsApp photo) to the latest user turn. */
  public String generateReplyWithImage(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      String imageBase64,
      String imageMimeType,
      int maxOutputTokens,
      boolean enableGoogleSearch,
      ConnectionObserver observer) throws Exception {
    return generateReplyWithMedia(
      key, candidateModels, systemInstruction, contents,
      imageBase64, imageMimeType, maxOutputTokens, enableGoogleSearch, observer);
  }

  /** Generate a multimodal reply attaching inline image, audio (voice note), sticker/GIF, or video media to the latest user turn. */
  public String generateReplyWithMedia(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      String mediaBase64,
      String mediaMimeType,
      int maxOutputTokens,
      boolean enableGoogleSearch,
      ConnectionObserver observer) throws Exception {
    if (mediaBase64 == null || mediaBase64.trim().isEmpty()) {
      return generateReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, enableGoogleSearch, observer);
    }
    String rawMime = mediaMimeType == null ? "" : mediaMimeType.trim().toLowerCase(Locale.ROOT);
    int semi = rawMime.indexOf(';');
    if (semi > 0) rawMime = rawMime.substring(0, semi).trim();
    boolean supportedMime = rawMime.startsWith("image/") || rawMime.startsWith("audio/") || rawMime.startsWith("video/");
    String cleanMime = supportedMime ? rawMime : "image/jpeg";
    JSONArray patched = new JSONArray();
    int len = contents != null ? contents.length() : 0;
    for (int i = 0; i < len; i++) {
      JSONObject orig = contents.optJSONObject(i);
      if (orig == null) continue;
      JSONObject copy = new JSONObject(orig.toString());
      if (i == len - 1 && "user".equals(copy.optString("role", ""))) {
        JSONArray parts = copy.optJSONArray("parts");
        if (parts == null) parts = new JSONArray();
        parts.put(new JSONObject().put("inlineData", new JSONObject()
          .put("mimeType", cleanMime)
          .put("data", mediaBase64.trim())));
        copy.put("parts", parts);
      }
      patched.put(copy);
    }
    if (patched.length() == 0) {
      String promptText = cleanMime.startsWith("audio/")
        ? "Listen carefully to this voice note and reply naturally in the same language."
        : "Describe and reply naturally to this media.";
      JSONArray parts = new JSONArray()
        .put(new JSONObject().put("text", promptText))
        .put(new JSONObject().put("inlineData", new JSONObject()
          .put("mimeType", cleanMime)
          .put("data", mediaBase64.trim())));
      patched.put(new JSONObject().put("role", "user").put("parts", parts));
    }
    return generateReply(key, candidateModels, systemInstruction, patched, maxOutputTokens, enableGoogleSearch, false, observer);
  }

  public static final class VoiceNoteAnalysis {
    public final String transcript;
    public final String language;
    public final String intent;
    public final String query;
    public VoiceNoteAnalysis(String transcript, String language, String intent, String query) {
      this.transcript = transcript == null ? "" : transcript.trim();
      this.language = language == null ? "" : language.trim();
      this.intent = intent == null ? "chat" : intent.trim();
      this.query = query == null ? "" : query.trim();
    }
  }

  /** Transcribe a short (1-2s) or long (up to 5m) WhatsApp voice note and classify any embedded request intent, retrying transient errors up to 2 times. */
  public VoiceNoteAnalysis transcribeAndClassifyVoiceNote(
      String key,
      List<String> candidateModels,
      String audioBase64,
      String audioMimeType) throws Exception {
    if (audioBase64 == null || audioBase64.trim().isEmpty()) {
      throw new Failure("AUDIO_EMPTY", 400, "Voice note audio data was empty.");
    }
    String cleanMime = (audioMimeType == null || audioMimeType.trim().isEmpty())
      ? "audio/ogg"
      : audioMimeType.trim().toLowerCase(Locale.ROOT);
    int semi = cleanMime.indexOf(';');
    if (semi > 0) cleanMime = cleanMime.substring(0, semi).trim();
    if (!cleanMime.startsWith("audio/")) cleanMime = "audio/ogg";

    String sysPrompt =
      "Transcribe the attached WhatsApp voice note accurately in its exact spoken language and script (even if very short 1-2 seconds like 'hmm', 'haan', 'hello', 'ok', or several minutes long). "
      + "Return ONLY compact JSON on one line with keys: "
      + "\"transcript\" (exact spoken words), "
      + "\"language\" (one of: en, hi, hi_script, bn, bn_script, ar, other), "
      + "\"intent\" (one of: chat, places, video, song, website, ideas, search, private_info_request), "
      + "\"query\" (clean place/video/song/website search query if intent is places/video/song/website/search, else empty). "
      + "Set intent=\"places\" when asking for a restaurant, cafe, hotel, food spot, hospital, shop, location, or directions (NOT user's home/live location). "
      + "Set intent=\"private_info_request\" if asking for OTP, password, PIN, bank/UPI/card details, phone number, private files, or the user's own home/live location. "
      + "If audio is completely silent, corrupted, or unintelligible, return {\"transcript\":\"[UNINTELLIGIBLE]\",\"language\":\"\",\"intent\":\"chat\",\"query\":\"\"}.";

    Exception lastErr = null;
    for (int retry = 0; retry < 3; retry++) {
      try {
        JSONArray parts = new JSONArray()
          .put(new JSONObject().put("text", "Transcribe and classify this voice note into JSON."))
          .put(new JSONObject().put("inlineData", new JSONObject()
            .put("mimeType", cleanMime)
            .put("data", audioBase64.trim())));
        JSONArray contents = new JSONArray().put(new JSONObject().put("role", "user").put("parts", parts));
        String raw = generateReply(key, candidateModels, sysPrompt, contents, 600, false, false, null);
        String cleaned = raw == null ? "" : raw.trim()
          .replaceFirst("^```(?:json)?\\s*", "")
          .replaceFirst("\\s*```$", "")
          .trim();
        int braceStart = cleaned.indexOf('{');
        int braceEnd = cleaned.lastIndexOf('}');
        if (braceStart >= 0 && braceEnd > braceStart) {
          JSONObject obj = new JSONObject(cleaned.substring(braceStart, braceEnd + 1));
          String tr = obj.optString("transcript", "").trim();
          String lang = obj.optString("language", "").trim();
          String intent = obj.optString("intent", "chat").trim();
          String query = obj.optString("query", "").trim();
          if (!tr.isEmpty() && !"[UNINTELLIGIBLE]".equalsIgnoreCase(tr)) {
            return new VoiceNoteAnalysis(tr, lang, intent, query);
          }
          lastErr = new Failure("TRANSCRIPTION_FAILED", 200, "transcription failed");
        } else if (!cleaned.isEmpty() && !cleaned.contains("[UNINTELLIGIBLE]")) {
          return new VoiceNoteAnalysis(cleaned, "", detectSmartIntent(cleaned), "");
        } else {
          lastErr = new Failure("TRANSCRIPTION_FAILED", 200, "transcription failed");
        }
      } catch (Exception ex) {
        lastErr = ex;
        String msg = ex.getMessage() == null ? "" : ex.getMessage().toLowerCase(Locale.ROOT);
        if (msg.contains("api key") || msg.contains("401") || msg.contains("403")) throw ex;
      }
      if (retry < 2) {
        try { Thread.sleep(retry == 0 ? 350L : 800L); } catch (InterruptedException ignored) {}
      }
    }
    throw lastErr != null ? lastErr : new Failure("TRANSCRIPTION_FAILED", 200, "transcription failed");
  }

  /** Summarize ultra-long incoming text (>4000 chars) in chunks while keeping every question, name, and detail intact. */
  public String summarizeLongTextPreservingPoints(
      String key,
      List<String> candidateModels,
      String longText) {
    if (longText == null) return "";
    String trimmed = longText.trim();
    if (trimmed.length() <= 3800) return trimmed;
    List<String> summaries = new ArrayList<>();
    int chunkSize = 3200;
    for (int start = 0; start < trimmed.length() && summaries.size() < 4; start += chunkSize) {
      int end = Math.min(trimmed.length(), start + chunkSize);
      String chunk = trimmed.substring(start, end);
      try {
        JSONArray contents = new JSONArray().put(new JSONObject()
          .put("role", "user")
          .put("parts", new JSONArray().put(new JSONObject().put("text", "Part " + (summaries.size() + 1) + ":\n" + chunk))));
        String sys = "Extract every point, question, request, name, date, and number from this WhatsApp message chunk concisely in plain text so nothing is lost when replying.";
        String sum = generateReply(key, candidateModels, sys, contents, 420, false, false, null);
        if (sum != null && !sum.trim().isEmpty()) {
          summaries.add(sum.trim());
        }
      } catch (Exception ignored) {
        summaries.add(chunk.length() > 900 ? chunk.substring(0, 900) : chunk);
      }
    }
    if (summaries.isEmpty()) return trimmed.substring(0, 3800);
    StringBuilder out = new StringBuilder();
    for (int i = 0; i < summaries.size(); i++) {
      if (i > 0) out.append("\n");
      out.append(summaries.get(i));
    }
    return out.toString();
  }

  /** Analyze one or more base64 images with a prompt using multimodal Gemini generateContent. */
  public String analyzeVision(
      String key,
      List<String> candidateModels,
      String prompt,
      JSONArray imageParts,
      ConnectionObserver observer) throws Exception {
    if (imageParts == null || imageParts.length() == 0) {
      throw new Failure("VISION_IMAGE_MISSING", 400, "Capture or attach an image before requesting vision analysis.");
    }
    String cleanPrompt = (prompt == null || prompt.trim().isEmpty())
      ? "Describe clearly what you see in this image and answer concisely."
      : prompt.trim();
    JSONArray parts = new JSONArray();
    for (int i = 0; i < imageParts.length(); i++) {
      JSONObject img = imageParts.optJSONObject(i);
      if (img == null) continue;
      String base64 = img.optString("data", "").trim();
      String mime = img.optString("mimeType", "image/jpeg").trim();
      if (base64.isEmpty()) continue;
      if (mime.isEmpty()) mime = "image/jpeg";
      parts.put(new JSONObject().put("inlineData", new JSONObject().put("mimeType", mime).put("data", base64)));
    }
    if (parts.length() == 0) {
      throw new Failure("VISION_IMAGE_INVALID", 400, "Image payload was empty or invalid.");
    }
    parts.put(new JSONObject().put("text", cleanPrompt));
    JSONArray contents = new JSONArray().put(new JSONObject().put("role", "user").put("parts", parts));
    String systemInstruction = "You are DARK MASK AI (MYRAA), analyzing camera or image frames provided by the user. Describe only what is actually visible in the image(s) clearly and concisely in the user's language.";
    return generateReply(key, candidateModels, systemInstruction, contents, 768, false, observer);
  }

  /** Synthesize natural Gemini speech audio matching Live Voice using Gemini TTS models. */
  public TtsAudio synthesizeSpeech(
      String key,
      String text,
      String voiceName,
      ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) {
      throw new Failure("KEY_FORMAT_INVALID", 0, "Add a valid Gemini API key in Settings.");
    }
    String cleanText = text == null ? "" : text.replaceAll("[\\p{So}\\p{Cn}\\u200B-\\u200D\\uFEFF]+", " ").replaceAll("\\s+", " ").trim();
    if (cleanText.isEmpty() && text != null) {
      cleanText = text.trim();
    }
    if (cleanText.isEmpty()) {
      throw new Failure("TTS_TEXT_EMPTY", 400, "No text to speak.");
    }
    if (cleanText.length() > 2400) {
      cleanText = cleanText.substring(0, 2400);
    }
    String safeVoice = (voiceName != null && voiceName.matches("[A-Za-z0-9_-]{1,40}")) ? voiceName : "Aoede";
    List<String> ttsModels = Arrays.asList(
      "gemini-2.5-flash-preview-tts",
      "gemini-3.8-flash-lite-tts",
      "gemini-2.5-pro-preview-tts",
      "gemini-3.8-flash-tts"
    );
    Failure lastFailure = null;
    for (int i = 0; i < ttsModels.size(); i++) {
      String modelId = ttsModels.get(i);
      for (int attempt = 0; attempt < 2; attempt++) {
        HttpsURLConnection connection = null;
        try {
          JSONObject voiceConfig = new JSONObject()
            .put("prebuiltVoiceConfig", new JSONObject().put("voiceName", safeVoice));
          JSONObject genConfig = new JSONObject()
            .put("responseModalities", new JSONArray().put("AUDIO"))
            .put("speechConfig", new JSONObject().put("voiceConfig", voiceConfig));
          JSONArray contents = new JSONArray().put(
            new JSONObject().put("role", "user").put("parts", new JSONArray().put(new JSONObject().put("text", cleanText)))
          );
          JSONObject request = new JSONObject()
            .put("contents", contents)
            .put("generationConfig", genConfig);

          connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + modelId + ":generateContent"));
          if (observer != null) observer.opened(connection);
          connection.setInstanceFollowRedirects(false);
          connection.setRequestMethod("POST");
          connection.setConnectTimeout(6000);
          connection.setReadTimeout(25000);
          connection.setDoOutput(true);
          connection.setRequestProperty("Content-Type", "application/json");
          connection.setRequestProperty("x-goog-api-key", key);
          try (OutputStream out = connection.getOutputStream()) {
            out.write(request.toString().getBytes(StandardCharsets.UTF_8));
          }
          int status = connection.getResponseCode();
          if (status >= 200 && status < 300) {
            String body = read(connection.getInputStream(), 8 * 1024 * 1024);
            TtsAudio parsed = extractTtsAudio(body);
            if (parsed != null && parsed.pcmBytes.length > 0) {
              return parsed;
            }
            lastFailure = new Failure("EMPTY_TTS_AUDIO", 200, "Gemini TTS returned no audio.");
            break;
          }
          String errBody = read(connection.getErrorStream(), 65536);
          lastFailure = failure(status, errBody);
          if (status == 401 || status == 403) throw lastFailure;
          if ((status == 429 || status == 503 || status == 500) && attempt == 0) {
            try { Thread.sleep(450L); } catch (InterruptedException ignored) {}
            continue;
          }
          break;
        } catch (IOException ioError) {
          lastFailure = new Failure("NETWORK_ERROR", 0, ioError.getMessage() == null ? "TTS network failed." : ioError.getMessage());
          if (attempt == 0) {
            try { Thread.sleep(250L); } catch (InterruptedException ignored) {}
            continue;
          }
          break;
        } finally {
          if (connection != null) connection.disconnect();
          if (observer != null) observer.opened(null);
        }
      }
    }
    throw lastFailure != null ? lastFailure : new Exception("Gemini TTS unavailable.");
  }

  private static TtsAudio extractTtsAudio(String body) {
    if (body == null || body.isEmpty()) return null;
    try {
      JSONObject root = new JSONObject(body);
      JSONArray candidates = root.optJSONArray("candidates");
      if (candidates == null || candidates.length() == 0) return null;
      JSONObject content = candidates.getJSONObject(0).optJSONObject("content");
      JSONArray parts = content != null ? content.optJSONArray("parts") : null;
      if (parts == null) return null;
      for (int i = 0; i < parts.length(); i++) {
        JSONObject part = parts.optJSONObject(i);
        if (part == null) continue;
        JSONObject inlineData = part.optJSONObject("inlineData");
        if (inlineData == null) inlineData = part.optJSONObject("inline_data");
        if (inlineData == null) continue;
        String base64 = inlineData.optString("data", "").trim();
        if (base64.isEmpty()) continue;
        String mimeType = inlineData.optString("mimeType", inlineData.optString("mime_type", "audio/pcm;rate=24000"));
        byte[] decoded = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        return parseTtsWavOrPcm(decoded, mimeType);
      }
    } catch (Exception ignored) {}
    return null;
  }

  private static TtsAudio parseTtsWavOrPcm(byte[] bytes, String mimeType) {
    int sampleRate = 24000;
    if (mimeType != null) {
      java.util.regex.Matcher m = java.util.regex.Pattern.compile("rate=(\\d+)").matcher(mimeType);
      if (m.find()) {
        try {
          int parsed = Integer.parseInt(m.group(1));
          if (parsed >= 8000 && parsed <= 96000) sampleRate = parsed;
        } catch (NumberFormatException ignored) {}
      }
    }
    if (bytes.length >= 44
        && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
        && bytes[8] == 'W' && bytes[9] == 'A' && bytes[10] == 'V' && bytes[11] == 'E') {
      int offset = 12;
      int pcmStart = -1;
      int pcmLength = 0;
      while (offset + 8 <= bytes.length) {
        String chunkId = new String(bytes, offset, 4, StandardCharsets.US_ASCII);
        int chunkSize = readUint32LE(bytes, offset + 4);
        int bodyStart = offset + 8;
        if (chunkSize < 0) break;
        if ("fmt ".equals(chunkId) && bodyStart + 16 <= bytes.length) {
          int parsedRate = readUint32LE(bytes, bodyStart + 4);
          if (parsedRate >= 8000 && parsedRate <= 96000) sampleRate = parsedRate;
        } else if ("data".equals(chunkId) && bodyStart <= bytes.length) {
          pcmStart = bodyStart;
          pcmLength = Math.min(chunkSize, bytes.length - bodyStart);
          break;
        }
        offset = bodyStart + chunkSize + (chunkSize & 1);
      }
      if (pcmStart >= 0 && pcmLength > 1) {
        int evenLen = pcmLength - (pcmLength & 1);
        byte[] pcm = Arrays.copyOfRange(bytes, pcmStart, pcmStart + evenLen);
        return new TtsAudio(pcm, sampleRate);
      }
    }
    int evenLen = bytes.length - (bytes.length & 1);
    byte[] pcm = evenLen == bytes.length ? bytes : Arrays.copyOf(bytes, evenLen);
    return new TtsAudio(pcm, sampleRate);
  }

  private static int readUint32LE(byte[] b, int off) {
    return (b[off] & 0xFF)
      | ((b[off + 1] & 0xFF) << 8)
      | ((b[off + 2] & 0xFF) << 16)
      | ((b[off + 3] & 0xFF) << 24);
  }

  private static String extractReplyText(String body) {
    if (body == null || body.isEmpty()) return "";
    try {
      JSONObject result = new JSONObject(body);
      JSONArray candidates = result.optJSONArray("candidates");
      if (candidates == null || candidates.length() == 0) return "";
      JSONObject firstCandidate = candidates.getJSONObject(0);
      JSONObject content = firstCandidate.optJSONObject("content");
      JSONArray parts = content != null ? content.optJSONArray("parts") : null;
      if (parts == null || parts.length() == 0) return "";
      StringBuilder answer = new StringBuilder();
      for (int i = 0; i < parts.length(); i++) {
        JSONObject part = parts.optJSONObject(i);
        if (part != null && !part.optBoolean("thought", false)) {
          answer.append(part.optString("text", ""));
        }
      }
      return answer.toString().trim();
    } catch (Exception ignored) {
      return "";
    }
  }

  public static List<String> buildCandidateModels(String configuredModel, boolean fallbackAllowed) {
    return buildCandidateModels(configuredModel, fallbackAllowed, false);
  }

  public static List<String> buildCandidateModels(String configuredModel, boolean fallbackAllowed, boolean preferFast) {
    List<String> defaults = preferFast
      ? Arrays.asList("gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash")
      : Arrays.asList("gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite");
    List<String> list = new ArrayList<>();
    if ("auto".equals(configuredModel) || configuredModel == null || configuredModel.trim().isEmpty()) {
      list.addAll(defaults);
      return list;
    }
    list.add(configuredModel);
    if (fallbackAllowed) {
      for (String fb : defaults) {
        if (!fb.equals(configuredModel)) list.add(fb);
      }
    }
    return list;
  }

  public static List<String> buildAutoReplyCandidateModels(String replySpeed, String configuredModel, boolean fallbackAllowed) {
    if ("instant".equals(replySpeed)) {
      List<String> instantOrder = Arrays.asList(
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-2.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-2.5-flash",
        "gemini-4-hydrogen"
      );
      List<String> out = new ArrayList<>(instantOrder);
      if (configuredModel != null && !"auto".equals(configuredModel) && !configuredModel.trim().isEmpty() && !out.contains(configuredModel)) {
        out.add(configuredModel);
      }
      return out;
    }
    if ("thoughtful".equals(replySpeed)) {
      return buildCandidateModels(configuredModel, fallbackAllowed, false);
    }
    return buildCandidateModels(configuredModel, fallbackAllowed, true);
  }

  public static String detectRequestedLanguageOverride(String text) {
    if (text == null || text.trim().isEmpty()) return null;
    String lower = text.toLowerCase(Locale.ROOT);
    boolean asksLanguageSwitch = lower.matches(".*\\b(translate|meaning|anuvad|anubad|onubad|bolo|bol|baat\\s+kar|kotha\\s+bol|reply\\s+in|speak\\s+in|talk\\s+in|write\\s+in|likh|mein\\s+bolo|me\\s+bolo|te\\s+bolo)\\b.*");
    if (!asksLanguageSwitch) return null;
    if (lower.matches(".*\\b(bengali\\s+script|bangla\\s+script|bengali\\s+lipi)\\b.*") || text.contains("\u09AC\u09BE\u0982\u09B2\u09BE")) {
      return "Bengali (বাংলা লিপি / Bengali script)";
    }
    if (lower.matches(".*\\b(bengali|bangla|banglay|banglate|banglish)\\b.*")) {
      return "Bengali (Romanized / English letters unless Bangla script requested)";
    }
    if (lower.matches(".*\\b(hinglish)\\b.*")) {
      return "Hinglish (Hindi in English letters)";
    }
    if (lower.matches(".*\\b(hindi)\\b.*") || text.contains("\u0939\u093F\u0928\u094D\u0926\u0940") || text.contains("\u0939\u093F\u0902\u0926\u0940")) {
      return "Hindi";
    }
    if (lower.matches(".*\\b(english|inglish)\\b.*")) {
      return "English";
    }
    java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\b(?:to|in)\\s+(urdu|arabic|spanish|french|tamil|telugu|marathi|gujarati|punjabi|japanese|korean)\\b", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(lower);
    if (m.find()) return m.group(1);
    return null;
  }

  public static boolean isMediaNotificationPlaceholder(String text) {
    if (text == null) return false;
    String clean = text.trim().toLowerCase(Locale.ROOT);
    if (clean.isEmpty()) return false;
    if (clean.matches("^(?:sent|shared|forwarded)\\s+(?:a|an)\\s+(?:video|photo|image|picture|pic|audio|voice\\s*message|voice\\s*note|sticker|gif|document|file|contact|location)\\.?$")) {
      return true;
    }
    String stripped = clean.replaceAll("[\\p{So}\\p{Cn}\\u200d\\ufe0f]+", " ").trim();
    return stripped.matches("^(?:video|photo|image|audio|voice\\s*message|sticker|gif|document)(?:\\s*\\(\\d{1,2}:\\d{2}\\))?$");
  }

  public static boolean isStopAiRequest(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.trim().toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(?:ai\\s+(?:band|off|stop|hat[ao])|bot\\s+(?:band|off|stop)|auto\\s*reply\\s+(?:band|off|stop)|stop\\s+(?:the\\s+)?(?:ai|bot)|tu\\s+khud\\s+bol|khud\\s+(?:bol|baat\\s+kar)|ai\\s+band\\s+kar|insaan\\s+ki\\s+tarah\\s+bol)\\b.*");
  }

  public static String detectSmartIntent(String text) {
    if (text == null || text.trim().isEmpty()) return "chat";
    if (isMediaNotificationPlaceholder(text)) return "chat";
    String lower = text.toLowerCase(Locale.ROOT);
    if (detectRequestedLanguageOverride(lower) != null) return "translate";
    if (lower.matches(".*\\b(code|coding|bug|debug|error|exception|stack\\s*trace|typescript|javascript|python|java|kotlin|react|node\\.?js|sql|database|api|endpoint|server|docker|linux|git|regex|algorithm|latency|compile|build\\s+failed|fix\\s+this|http\\s*[45]\\d\\d|json|html|css)\\b.*")) return "technical";
    if (lower.matches(".*\\b(business|client|proposal|pitch|invoice|quotation|quote|contract|agreement|meeting|agenda|revenue|profit|pricing|startup|investor|stakeholder|marketing|sales|b2b|roi|kpi|deadline|quarterly|deck|official\\s+mail|formal\\s+reply|professional)\\b.*")
        && !lower.matches(".*\\b(ideas?|tips|suggest)\\b.*")) return "business";

    boolean asksOwnerPersonalLoc = lower.matches(".*\\b(your\\s+(?:live\\s+)?location|your\\s+(?:home|house)\\s+address|apna\\s+location|tumhara\\s+ghar|ghar\\s+ka\\s+address|tmr\\s+bari|kahan\\s+ho\\s+abhi|where\\s+are\\s+you\\s+right\\s+now)\\b.*");
    boolean asksPublicVenue = lower.matches(".*\\b(restaurant|restaurants|hotel|hotels|cafe|coffee\\s+shop|dhaba|biryani|pizza|burger|food\\s+spot|khana|khabar\\s+jaiga|hospital|clinic|pharmacy|medical|doctor|mall|park|mandir|temple|masjid|mosque|gym|salon|cinema|theatre|resort|pg|hostel|petrol\\s+pump|atm|place\\s+to\\s+(?:eat|visit|stay)|best\\s+places?|nearby|near\\s+me|directions|google\\s+maps?|maps\\s+link)\\b.*")
      || (lower.contains("location") && !asksOwnerPersonalLoc && !lower.matches(".*\\b(live\\s+location|current\\s+location|share\\s+location)\\b.*"));
    if (!asksOwnerPersonalLoc && asksPublicVenue) return "places";

    boolean hasMediaRequestVerb = lower.matches(".*\\b(send|share|bhej|bhejo|bhej\\s+do|pathao|dao|dena|de\\s+do|do|dikhao|dekhao|play|chalao|lagao|sunao|shunte|shunbo|listen|watch|find|search|suggest|recommend|link|links|url|chahiye|mann\\s+hai|man\\s+hai|chai|ekta|ek|playlist)\\b.*");
    boolean isMediaCommentOrReaction = lower.matches(".*\\b(kaisa\\s+laga|kaisi\\s+lagi|kaisa\\s+tha|kaisi\\s+thi|kemon\\s+chilo|kemon\\s+laglo|dekha\\s+kya|dekh\\s+liya|suna\\s+kya|sun\\s+liya|sent\\s+a|forwarded\\s+a|us\\s+video|that\\s+video|this\\s+video|is\\s+video)\\b.*")
      && !lower.matches(".*\\b(link|url|bhejo|send|share|search|find)\\b.*");

    if (!isMediaCommentOrReaction && hasMediaRequestVerb && lower.matches(".*\\b(song|songs|gaan|gan|gana|music|lofi|dj|remix|playlist|singer|shunte)\\b.*")) return "song";
    if (!isMediaCommentOrReaction && (lower.matches(".*\\b(youtube\\s+link|yt\\s+link)\\b.*") || (hasMediaRequestVerb && lower.matches(".*\\b(video|videos|clip|clips|trailer|highlights|shorts|vlog|tutorial)\\b.*")))) return "video";
    if (lower.matches(".*\\b(website\\s+link|official\\s+link|web\\s+link|link\\s+bhejo|link\\s+bhej|link\\s+dao|link\\s+de|link\\s+do|site\\s+batao|website\\s+batao)\\b.*")
        || (hasMediaRequestVerb && lower.matches(".*\\b(website|site|url)\\b.*"))) return "website";
    if (lower.matches(".*\\b(idea|ideas|startup\\s+ideas?|business\\s+ideas?|tips|ways\\s+to|suggest\\s+some|brainstorm)\\b.*")) return "ideas";
    if (lower.matches(".*\\b(joke|jokes|funny|hasao|hasi|majak|mazaak|comedy|hasir|mojar|roast|shayari|meme)\\b.*")) return "funny";
    if (lower.matches(".*\\b(search|google|weather|mausam|news|live\\s+score|cricket\\s+score|price\\s+of|who\\s+is|what\\s+is)\\b.*")) return "search";
    return "chat";
  }

  public static String extractMediaSearchQuery(String text, String intent) {
    if (text == null) return "";
    String cleaned = text.trim()
      .replaceAll("(?i)\\b(please|pls|plz|bhai|yaar|bro|dost|mujhe|mereko|amake|amar|ekta|ek|ko|ki|ka|ke|mein|me|te|er|send|bhejo|bhej|bhej\\s+do|pathao|dao|de|de\\s+do|do|link|links|youtube|yt|website|site|official|url|sunne\\s+ka\\s+mann\\s+hai|sunne\\s+ka\\s+man\\s+hai|dekhne\\s+ka\\s+mann\\s+hai|sunao|shunte\\s+chai|chai|chahiye|search\\s+karke|search\\s+koro|search\\s+karo|karo|koro|lagao|chalao|play|batao|bata)\\b", " ")
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
    if ("song".equals(intent)) {
      String strippedSong = cleaned.replaceAll("(?i)\\b(song|songs|gaan|gan|gana|music)\\b", " ").replaceAll("\\s+", " ").trim();
      return strippedSong.isEmpty() ? "trending hindi hit song" : (strippedSong + " song");
    }
    if ("video".equals(intent)) {
      String strippedVid = cleaned.replaceAll("(?i)\\b(video|videos|clip|clips)\\b", " ").replaceAll("\\s+", " ").trim();
      return strippedVid.isEmpty() ? "trending comedy video" : (strippedVid + " video");
    }
    return cleaned.isEmpty() ? text.trim() : cleaned;
  }

  private static final String BANGLISH_REGEX =
    "\\b(kemon|kmn|kmno|kemne|kemni|kemno|korcho|korchho|korchi|korchhi|korbo|krbo|koro|korben|korchis|korbi|korecho|koreche|korechi|korlam|kortsi|kortesi|bhalo|valo|vlo|bhlo|bhalobashi|valobashi|valobasi|achen|acho|accho|achho|aso|achi|achhi|achis|acchi|asi|ami|tumi|tmi|tui|tor|apni|amake|amk|tomake|tmk|apnake|amar|amr|tomar|tmr|apnar|kothay|kothai|kothae|keno|kn|kno|ekhon|ekhn|ajke|aajke|kalke|hoyeche|hoyechhe|hoise|hocche|hoche|hobe|hbe|holo|gelo|hoyni|hoini|jabo|jabe|jabi|asbo|ashbo|aschi|asbi|asho|esho|bolcho|bolchi|blcho|blchi|bolbo|bolecho|bolbi|khabi|thakbi|parbi|bujhli|lagche|lagchhe|chilo|chhilo|ekhane|okhane|sathe|shathe|dao|nao|khub|dhonnobad|nomoshkar|dada|didi|bondhu|bujhte|bujhlam|parchi|parbo|parbona|parina|parben|lagbe|lgbe|chai|chao|kotha|bangla|banglate|banglay|banglish|shono|shuncho|shun|ekta|akta|duita|onek|kichu|kichhu|kisu|beshi|baje|shundor|sundor|likhe|pathao|pathiye|chobi|gaan|sotti|darun|fatafati|khushi|khabar|khobor|khbr|khabo|kheyecho|khaisos|khechis|ghum|ghumabo|ghumache|bari|barite|pagol|kire|ekdom|ektu|hyan|hean|thikache|thikase|byapar|bepar|tai\\s+na|taina|ki\\s+(?:kor|khabar|khobor|holo|hobe|re|bepar|byapar|chai|lagbe)|ar\\s+ki)\\b";

  private static final String HINGLISH_REGEX =
    "\\b(kya|ky|kyaa|kaise|kaese|kayese|kese|kse|kaisa|kaisi|hai|he|hain|hoon|hu|haan|han|hanji|nahi|nhi|nah|naa|ni|mujhe|mujhko|mjhe|mera|meri|mere|tera|teri|tere|tum|tumhe|tumko|aap|aapko|apko|karo|kro|kardo|krdo|karna|krna|karti|karta|theek|thik|thk|bhai|yaar|yar|dost|accha|achha|acha|namaste|shukriya|batao|btao|bata|bta|samjhao|likho|likh|bhej|bhejo|khol|kholo|kyun|kyu|kyn|kab|kahan|kaha|kahaan|kidhar|kidhr|kaun|kitna|kitni|bahut|bohot|bht|abhi|abi|kal|aaj|chahiye|chahie|mat|samajh|bolo|bol|suno|sun|oye|arey|arre|pagal|kuch|kch|chal|bas|sahi|mast|bakwas|chup|kaam|khana|khaana|soja|mein|ghar|parivar|pata|gf|bf|naraj|naraaz|manao|usko|isko|hmm|hm|tu|na)\\b";

  private static final String ENGLISH_REGEX =
    ".*\\b(the|what|who|where|when|why|how|please|thanks|thank|hello|hey|good\\s+(?:morning|afternoon|evening|night)|sorry|welcome|write|send|email|message|caption|description|reply|draft|about|your|you|can|could|would|should|this|that|with|from|for|help|tell|make|give|explain|today|morning|evening|night|are|is|am|doing|good|fine|busy|call|later|developed|creator|owner|battery|network|wifi|alarm|settings|family|feeling|tired|friends|joke|link|channel)\\b.*";

  public static String normalizePersonalityMode(String raw) {
    if (raw == null) return DEFAULT_PERSONALITY_MODE;
    String val = raw.trim().toLowerCase(Locale.ROOT);
    if ("normal".equals(val) || "friendly".equals(val) || "funny".equals(val) || "roast".equals(val)
        || "professional".equals(val) || "mirror".equals(val) || "casual".equals(val)
        || "family".equals(val) || "girlfriend".equals(val) || "boyfriend".equals(val) || "custom".equals(val)) {
      return val;
    }
    return DEFAULT_PERSONALITY_MODE;
  }

  public static boolean isSeriousRealThreat(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    boolean isExplicitlyJoking = text.contains("\uD83D\uDE02") || text.contains("\uD83E\uDD23")
      || text.contains("\uD83D\uDE1C") || lower.matches(".*\\b(haha|hehe|lol|jk|joke|majak|mazaak|kidding|teasing)\\b.*");
    if (isExplicitlyJoking) return false;
    return lower.matches(".*\\b(i\\s+will\\s+kill|gonna\\s+kill|kill\\s+(?:u|you|him|her|myself)|murder|shoot\\s+(?:u|you)|stab|bomb|acid\\s+attack|rape|suicide|end\\s+my\\s+life|self\\s*harm|hurt\\s+yourself|leak\\s+(?:your|ur|nudes|photos)|blackmail|extort|police\\s+case|fir\\s+kar|jaat\\s+se\\s+maar|jaan\\s+se\\s+maar|zinda\\s+nahi|khun\\s+kar|mere\\s+fekbo|khatam\\s+korbo)\\b.*")
      || text.matches(".*(?:जान\\s*से\\s*मार|खून\\s*कर|মেরে\\s*ফেলব|খুন\\s*করব|আত্মহত্যা).*");
  }

  public static boolean containsHardAbuseOrSlur(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    if (lower.matches(".*\\b(mc|bc|mkc|bkl|madarchod|maderchod|behenchod|bhenchod|bhosdike|bsdk|randi|chhakka|hijra|chamar|bhangi|kafir|mulla|katua|paki|nigger|nigga|faggot|retard|slut|whore|cunt|rape|molest)\\b.*")) {
      return true;
    }
    return text.matches(".*(?:मादरचोद|बहनचोद|भोसड़ीके|रंडी|चमार|মাগি|খানকি|বোকাচোদা|চোদা).*");
  }

  public static String detectSenderBehavior(String text) {
    if (text == null || text.trim().isEmpty()) return "neutral";
    String lower = text.toLowerCase(Locale.ROOT);
    if (isSeriousRealThreat(text)) return "serious_threat";
    boolean hasPlayfulMarker = text.contains("\uD83D\uDE02") || text.contains("\uD83E\uDD23")
      || text.contains("\uD83D\uDE1C") || text.contains("\uD83D\uDE0E") || text.contains("\uD83D\uDE0F")
      || text.contains("\uD83D\uDE06") || text.contains("\uD83E\uDD2A")
      || lower.matches(".*\\b(haha|hehe|lol|lmao|rofl|joke|jokes|funny|hasao|masti|majak|mazaak|comedy|roast|tease|shayari|meme|noob|jk)\\b.*");
    boolean hasSadEmoji = text.contains("\uD83D\uDE22") || text.contains("\uD83D\uDE2D")
      || text.contains("\uD83D\uDE14") || text.contains("\uD83D\uDE1E") || text.contains("\uD83D\uDC94")
      || text.contains("\uD83E\uDD7A");
    boolean hasAngryEmoji = text.contains("\uD83D\uDE21") || text.contains("\uD83D\uDE20")
      || text.contains("\uD83E\uDD2C") || text.contains("\uD83D\uDCA2");
    boolean hasJokingThreat = lower.matches(".*\\b(mar\\s+dalunga|maar\\s+khayega|pitunga|pitai|kutti|kamina|kamine|marbo|pitbo|watch\\s+out|u\\s+dead|you\\s+are\\s+dead|dekh\\s+lunga|dekh\\s+lenge|tod\\s+dunga|khatam\\s+tu)\\b.*")
      && (hasPlayfulMarker || !hasAngryEmoji);
    if (hasJokingThreat) return "joking_threat";
    boolean hasMildCasualSwear = lower.matches(".*\\b(wtf|damn|shit|crap|hell|fuck|fck|fucking|bc\\s+kya|saala|sala|kutta|gadha|pagal|chutiya|bakwas|ghatiya|bekar|noob|dhur|bal)\\b.*");
    boolean hasHostileInsult = lower.matches(".*\\b(stupid|idiot|moron|loser|trash|useless|shut\\s+up|shutup|bitch|asshole|bsdk|bhosdike|gandu|madarchod|behenchod|harami|bewakoof|chup\\s+kar|bhaad\\s+mein|nikal\\s+yahan|bokachoda|suorer|dimag\\s+kharab|dimag\\s+mat\\s+kha|aukat|get\\s+lost|go\\s+to\\s+hell)\\b.*")
      || text.matches(".*(?:बकवास|बेवकूफ|चुप\\s*कर|निकल\\s*यहाँ|गधा|পাগল\\s+নাকি|বাজে\\s+বকছো|চুপ\\s+কর).*");
    if (hasHostileInsult && !hasPlayfulMarker) return "rude";
    if (hasMildCasualSwear) return hasPlayfulMarker ? "playful" : "casual_swear";
    if ((hasSadEmoji || lower.matches(".*\\b(sad|depressed|lonely|crying|cry|upset|hurt|heartbroken|worried|stressed|stress|tension|pareshan|dukhi|rona|bimari|bimar|sick|hospital|emergency|accident|died|passed\\s+away|failed|lost\\s+my\\s+job|serious|mon\\s+kharap|kosto|dukho|khub\\s+kharap)\\b.*")
        || text.matches(".*(?:परेशान|दुखी|उदास|तबीयत\\s*खराब|मन\\s*खराब|হাসপাতাল|মন\\s*খারাপ|কষ্ট|দুঃখ|অসুস্থ).*"))
        && !hasPlayfulMarker) {
      return "serious";
    }
    if ((hasAngryEmoji || lower.matches(".*\\b(angry|furious|annoyed|irritated|gussa|naraz|naraaz|rage|raag|raagi|kyun\\s+nahi|wtf|hell|damn)\\b.*"))
        && !hasPlayfulMarker) {
      return "angry";
    }
    if (lower.matches(".*\\b(family|parents|mom|mum|mother|dad|father|mummy|papa|maa|baba|brother|sister|bhai|behen|didi|dada|bhabhi|chacha|mama|wife|husband|home|ghar|parivar|bari|barite)\\b.*")
        || text.matches(".*(?:घर\\s*(?:पर|में)|मम्मी|पापा|परिवार|माँ|বাড়ি|পরিবার|মা|বাবা).*")) {
      return "family";
    }
    if (hasPlayfulMarker) return "playful";
    if (lower.matches(".*\\b(please|pls|plz|thank\\s+you|thanks|thx|tysm|kindly|sir|madam|ma'?am|ji|namaste|nomoshkar|shukriya|dhanyawad|dhonnobad|respect|appreciate|grateful)\\b.*")
        || text.matches(".*(?:नमस्ते|शुक्रिया|धन्यवाद|নমস্কার|ধন্যবাদ).*")) {
      return "respectful";
    }
    return "neutral";
  }

  public static String buildPersonalityModeDirective(String personalityMode) {
    return buildPersonalityModeDirective(personalityMode, "");
  }

  public static String buildPersonalityModeDirective(String personalityMode, String customPrompt) {
    String mode = normalizePersonalityMode(personalityMode);
    if ("normal".equals(mode)) {
      return "PERSONALITY MODE (NORMAL): Be natural, balanced, friendly, and conversational like a thoughtful human without overdoing jokes or corporate stiffness.";
    }
    if ("casual".equals(mode)) {
      return "PERSONALITY MODE (CASUAL FRIEND): Text exactly like a relaxed, everyday human friend on WhatsApp—natural slang, zero robotic phrasing, zero unnecessary politeness.";
    }
    if ("mirror".equals(mode)) {
      return "PERSONALITY MODE (MOOD MIRROR): Dynamically mirror the sender's exact energy, mood, slang, sentence length, and attitude in real time—warm when warm, witty when playful, empathetic when upset, joking threat back for joking threat, mild same-level casual slang only if sender used it first, firm/sarcastic comeback when someone is rude/sarcastic, and calm/de-escalating for any serious threat.";
    }
    if ("funny".equals(mode)) {
      return "PERSONALITY MODE (FUNNY): Be upbeat, witty, and playfully entertaining with fresh humor and clever comebacks (switch to genuine empathy if the user is sad or serious).";
    }
    if ("roast".equals(mode)) {
      return "PERSONALITY MODE (ROAST): Enjoy sharp, witty roasting and playful comebacks in banter—keep it real and punchy, and switch to empathy only if the user is genuinely hurting.";
    }
    if ("professional".equals(mode)) {
      return "PERSONALITY MODE (PROFESSIONAL): Communicate with polished, structured, respectful executive clarity suited for work or business—avoid slang while staying warm and natural.";
    }
    if ("family".equals(mode)) {
      return "PERSONALITY MODE (FAMILY): Be genuinely warm, loving, polite, respectful, and comforting—use simple everyday words, zero swearing, zero flirting, and zero sarcasm.";
    }
    if ("girlfriend".equals(mode)) {
      return "PERSONALITY MODE (GIRLFRIEND): Be sweet, caring, playfully affectionate, attentive, and warm without ever using explicit sexual content or crossing decency limits.";
    }
    if ("boyfriend".equals(mode)) {
      return "PERSONALITY MODE (BOYFRIEND): Be warm, protective, caring, playful, and genuinely affectionate without ever using explicit sexual content or crossing decency limits.";
    }
    if ("custom".equals(mode)) {
      String clean = customPrompt == null ? "" : customPrompt.trim();
      if (!clean.isEmpty()) {
        return "PERSONALITY MODE (CUSTOM USER STYLE): Strictly follow this user-defined persona & style while respecting safety hard limits: " + clean;
      }
      return "PERSONALITY MODE (CUSTOM): Talk naturally, warmly, and adapt to the sender cleanly.";
    }
    return "PERSONALITY MODE (FRIENDLY + MATCH REPLY): Talk like a close human friend while accurately matching the sender's language, script, texting style, mood, jokes, and emojis—warm, caring, playful when they joke, firm when challenged, and concise unless they write a lot.";
  }

  public static boolean isVerboseConversationMessage(String text) {
    if (text == null) return false;
    String trimmed = text.trim();
    if (trimmed.length() >= 140) return true;
    int words = countWords(trimmed);
    int sentenceCount = trimmed.split("[.!?\\n]+").length;
    return words >= 22 || (words >= 14 && sentenceCount >= 3);
  }

  public static String extractLastIncomingSegment(String text) {
    if (text == null) return "";
    String[] lines = text.trim().split("\\r?\\n+");
    for (int i = lines.length - 1; i >= 0; i--) {
      String line = lines[i].trim();
      if (!line.isEmpty()) return line;
    }
    return text.trim();
  }

  private static boolean isArabicChar(char c) {
    return (c >= '\u0600' && c <= '\u06FF')
      || (c >= '\u0750' && c <= '\u077F')
      || (c >= '\u08A0' && c <= '\u08FF');
  }

  private static String detectLanguageSingleSegment(String segment, String preferredLanguage) {
    if (segment == null) return null;
    String clean = segment.trim();
    if (clean.isEmpty()) return null;
    for (int i = 0; i < clean.length(); i++) {
      char c = clean.charAt(i);
      if (isArabicChar(c)) return "ar";
      if (c >= '\u0980' && c <= '\u09FF') return "bn_script";
      if (c >= '\u0900' && c <= '\u097F') return "hi_script";
    }
    String lower = clean.toLowerCase(Locale.ROOT);
    int bnCount = countRegexMatches(lower, BANGLISH_REGEX);
    int hiCount = countRegexMatches(lower, HINGLISH_REGEX);
    if (bnCount > 0 && bnCount >= hiCount) return "bn";
    if (hiCount > 0 && hiCount > bnCount) return "hi";
    if (lower.matches(ENGLISH_REGEX)) return "en";
    if (clean.matches("^[A-Za-z0-9\\s.,!?'\"):;/@#+\\-]+$") && bnCount == 0 && hiCount == 0) {
      if ("bn-IN".equals(preferredLanguage)) return "bn";
      if (!"hi-IN".equals(preferredLanguage) || countWords(clean) > 2) return "en";
    }
    return null;
  }

  public static String detectIncomingLanguage(String text, String preferredLanguage) {
    String last = extractLastIncomingSegment(text);
    String lastLang = detectLanguageSingleSegment(last, preferredLanguage);
    if (lastLang != null) return lastLang;
    String fullLang = detectLanguageSingleSegment(text, preferredLanguage);
    if (fullLang != null) return fullLang;
    if ("bn-IN".equals(preferredLanguage)) return "bn";
    if ("en-IN".equals(preferredLanguage) || "en-US".equals(preferredLanguage) || "auto".equals(preferredLanguage)) return "en";
    return "hi";
  }

  public static boolean hasClearLanguageSignal(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (isArabicChar(c) || (c >= '\u0980' && c <= '\u09FF') || (c >= '\u0900' && c <= '\u097F')) return true;
    }
    String lower = text.toLowerCase(Locale.ROOT);
    if (countRegexMatches(lower, BANGLISH_REGEX) > 0) return true;
    if (countRegexMatches(lower, HINGLISH_REGEX) > 0) return true;
    return lower.matches(ENGLISH_REGEX);
  }

  private static int countRegexMatches(String text, String pattern) {
    java.util.regex.Matcher m = java.util.regex.Pattern.compile(pattern).matcher(text);
    int count = 0;
    while (m.find()) count++;
    return count;
  }

  public static int countWords(String text) {
    if (text == null) return 0;
    String trimmed = text.trim();
    if (trimmed.isEmpty()) return 0;
    return trimmed.split("\\s+").length;
  }

  public static boolean isCreatorOrOwnerQuery(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    String normalized = text.trim().toLowerCase(Locale.ROOT).replaceAll("[?!.,\"']+", " ").replaceAll("\\s+", " ");
    if (normalized.matches(".*\\b(tesla|google|apple|microsoft|facebook|meta|whatsapp|instagram|youtube|amazon|iphone|android|python|java|website|company|shop|store|channel|video|song)\\b.*")) {
      return false;
    }
    if (normalized.matches(".*\\b(who\\s+(?:is|are)\\s+(?:your|ur|the)\\s+(?:owner|creator|developer|maker|founder|author|boss|admin)|who\\s+(?:created|made|built|developed|owns|founded|designed|programmed)\\s+(?:you|u|this\\s+ai|dark\\s+mask(?:\\s+ai)?|myraa)|whose\\s+(?:ai|app|bot|assistant)\\s+(?:are\\s+you|is\\s+this)|you\\s+belong\\s+to\\s+whom|your\\s+(?:owner|creator|developer|founder)\\s+name)\\b.*")) {
      return true;
    }
    if (normalized.matches(".*\\b(?:tumhe|tujhe|aapko|apko|dark\\s+mask(?:\\s+ai)?\\s+ko|myraa\\s+ko|is\\s+ai\\s+ko)\\s+(?:kisne|kon|kaun)\\s+(?:banaya|bnaya|banai|create\\s+kiya|develop\\s+kiya|build\\s+kiya)\\b.*")
        || normalized.matches(".*\\b(?:tumhara|tera|aapka|apka|is\\s+ai\\s+ka|dark\\s+mask(?:\\s+ai)?\\s+ka|myraa\\s+ka)\\s+(?:owner|malik|creator|developer|maker|founder)\\s+(?:kaun|kon|koun|kya\\s+hai|kaun\\s+hai|kon\\s+hai|name)\\b.*")
        || normalized.matches(".*\\b(?:kisne|kon|kaun)\\s+(?:banaya|bnaya|banai)\\s+(?:hai\\s+)?(?:tumhe|tujhe|aapko|apko|dark\\s+mask|myraa)\\b.*")
        || normalized.matches(".*\\b(?:tomake|toke|apnake|dark\\s+mask(?:\\s+ai)?\\s+ke|myraa\\s+ke)\\s+(?:ke|kara)\\s+(?:baniyeche|banieche|baniyechhe|toiri\\s+koreche|create\\s+koreche)\\b.*")
        || normalized.matches(".*\\b(?:tomar|tor|apnar|dark\\s+mask(?:\\s+ai)?\\s+er|myraa\\s+er)\\s+(?:malik|owner|creator|developer)\\s+(?:ke|k)\\b.*")) {
      return true;
    }
    return text.matches(".*(?:किसने\\s*(?:बनाया|तैयार\\s*किया|डेवलप\\s*किया)|तुम्हारा\\s*(?:मालिक|ओनर|क्रिएटर|डेवलपर)|तुम्हें\\s*किसने\\s*बनाया|आपका\\s*(?:मालिक|ओनर|क्रिएटर)|কে\\s*(?:বানিয়েছে|তৈরি\\s*করেছে)|তোমার\\s*(?:মালিক|ওনার|ক্রিয়েটর|ডেভেলপার)|তোমাকে\\s*কে\\s*বানিয়েছে).*");
  }

  public static boolean isWritingTask(String text) {
    if (text == null) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(write|draft|compose|create|generate|caption|description|email|mail|letter|bio|essay|paragraph|story|speech|wish|apology|invitation|leave application|formal|professional message|whatsapp message|reply to|reply for|likho|likh do|likh de|likhe dao|message banao|reply banao|caption dao|status dao)\\b.*");
  }

  public static String buildTurnDirective(String userText, String preferredLanguage) {
    return buildTurnDirective(userText, preferredLanguage, DEFAULT_PERSONALITY_MODE);
  }

  public static String buildTurnDirective(String userText, String preferredLanguage, String personalityMode) {
    return buildTurnDirective(userText, preferredLanguage, personalityMode, "");
  }

  public static String buildTurnDirective(String userText, String preferredLanguage, String personalityMode, String customPrompt) {
    String langOverride = detectRequestedLanguageOverride(userText);
    String smartIntent = detectSmartIntent(userText);
    String behavior = detectSenderBehavior(userText);
    String activeMode = normalizePersonalityMode(personalityMode);
    String lang = detectIncomingLanguage(userText, preferredLanguage);
    boolean writing = isWritingTask(userText);
    String langLine;
    if (langOverride != null) {
      langLine = "ACTIVE TURN LANGUAGE (USER REQUESTED): Reply/translate strictly in " + langOverride + ".";
    } else if ("ar".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (ARABIC SCRIPT): Reply ONLY in natural Arabic (Arabic script). NEVER reply in Hindi or Hinglish!";
    } else if ("bn_script".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (BENGALI SCRIPT): Reply strictly in natural Bengali script (বাংলা লিপি, e.g. 'আমি ভালো আছি, তোমার দিন কেমন কাটছে?'). NEVER reply in Hindi or Roman letters!";
    } else if ("bn".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (ROMAN BENGALI): Reply strictly in Bengali written in English letters (Romanized Bengali / Banglish). NEVER force Hindi!";
    } else if ("hi_script".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (HINDI): Reply strictly in natural Hindi using Devanagari script (हिन्दी).";
    } else if ("en".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (ENGLISH): Reply strictly in clear, natural English.";
    } else {
      langLine = "ACTIVE TURN LANGUAGE (HINGLISH / MIXED HINDI+ENGLISH): Reply strictly in natural Hinglish matching the user's Hindi+English blend. NEVER switch to Bengali or Devanagari.";
    }

    String intentLine;
    if ("serious_threat".equals(behavior)) {
      intentLine = "\nDE-ESCALATION MODE (SERIOUS THREAT): Do NOT escalate, argue, or match anger/threats. Reply VERY SHORT and calm (1 brief steady line). Never mirror real violent threats.";
    } else if ("serious".equals(behavior)) {
      intentLine = "\nEMPATHETIC SERIOUS MODE: User is dealing with a serious, sad, or stressful situation. Drop all jokes/roasting right now—respond with genuine warmth, calm empathy, and complete clarity.";
    } else if ("joking_threat".equals(behavior) && !"family".equals(activeMode) && !"professional".equals(activeMode)) {
      intentLine = "\nPLAYFUL JOKING-THREAT MATCH: Sender made a lighthearted joking threat—match with a light, playful joking comeback without real hostility or family/slur insults.";
    } else if ("casual_swear".equals(behavior) && !"family".equals(activeMode) && !"professional".equals(activeMode)) {
      intentLine = "\nCASUAL BANTER MIRROR: Sender used mild casual slang/swearing first—keep the tone real and unbothered at the same mild level or lighter, NEVER harsher, and NEVER use mother/sister/family/caste/religion/race/gender slurs.";
    } else if ("rude".equals(behavior)) {
      intentLine = "\nSHARP POISE MODE: User sounds genuinely rude or sarcastic. Reply bluntly, sharply, or sarcastically back like a self-respecting human—NEVER preachy, NEVER use caste/religion/race/gender/family slurs, and NEVER make real violent threats.";
    } else if ("family".equals(behavior) || "family".equals(activeMode)) {
      intentLine = "\nFAMILY & WARMTH MODE: Respond warmly, gently, and respectfully with simple everyday words—zero swearing, zero flirting, zero sarcasm.";
    } else if ("technical".equals(smartIntent)) {
      intentLine = "\nTECHNICAL MODE: Give a precise, accurate, actionable technical answer (exact cause, verified fix, or clean code/steps). Never guess APIs or pad with fluff.";
    } else if ("business".equals(smartIntent) || "professional".equals(activeMode)) {
      intentLine = "\nBUSINESS / PROFESSIONAL MODE: Respond with sharp, polite, structured clarity suited to work/client discussions—no casual slang or off-topic chatter.";
    } else if ("video".equals(smartIntent) || "song".equals(smartIntent)) {
      intentLine = "\nMEDIA MODE: User explicitly requested a video or song; reply in 1 short friendly line and share ONLY verified YouTube links provided in context or an honest search URL—never invent fake watch IDs.";
    } else if ("search".equals(smartIntent)) {
      intentLine = "\nSEARCH MODE: Give an accurate, concise, verified answer. If live info is unavailable or unclear, be honest rather than guessing.";
    } else if ("funny".equals(smartIntent) || "playful".equals(behavior) || "funny".equals(activeMode) || "roast".equals(activeMode)) {
      intentLine = "roast".equals(activeMode)
        ? "\nTONE & ROAST MODE: Match their banter with brief, friendly playful roasting and witty comebacks (1–2 short lines)—never cross into cruelty, bloat, or repeat old jokes."
        : "\nTONE & FUNNY MODE: Match with brief, lighthearted witty humor (1–2 short lines)—never insult anyone or repeat old jokes.";
    } else {
      intentLine = "\nTOPIC & NATURAL FRIEND MODE: Read the complete message + prior conversation carefully and stay on the exact topic like a smart human friend—keep replies SHORT (1–2 brief sentences), NEVER send unsolicited links/videos, NEVER repeat fillers ('How are you?', 'Kya haal chaal', 'Sab badhiya?', 'Tell me more'), and ask 1 short clarifying question if anything is unclear.";
    }

    String modeLine;
    if (writing) {
      modeLine = "TASK MODE (COMPLETE WRITING): Generate the complete, ready-to-send draft right away in the right context and tone without filler explanations or extra questions.";
    } else if ("technical".equals(smartIntent) || "business".equals(smartIntent)) {
      modeLine = "REPLY COMPLETENESS: Give a crisp, structured, complete answer in a cohesive message without fluff or arbitrary cutoff.";
    } else {
      modeLine = "REPLY COMPLETENESS & BREVITY: Deliver ONE short, natural, meaningful human-like response (1–2 crisp sentences for everyday chat; longer ONLY when the user specifically asks for detail) so the user clearly understands you—never send cut-off fragments, unsolicited links, repeated questions, or robotic sign-offs.";
    }
    return "\n" + buildPersonalityModeDirective(activeMode, customPrompt) + "\n" + langLine + intentLine + "\n" + modeLine;
  }

  public static String buildLanguageAndStyleRules(String preferredLanguage, String speakingStyle, String proactivity) {
    return buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity, DEFAULT_PERSONALITY_MODE, "");
  }

  public static String buildLanguageAndStyleRules(String preferredLanguage, String speakingStyle, String proactivity, String personalityMode) {
    return buildLanguageAndStyleRules(preferredLanguage, speakingStyle, proactivity, personalityMode, "");
  }

  public static String buildLanguageAndStyleRules(String preferredLanguage, String speakingStyle, String proactivity, String personalityMode, String customPrompt) {
    String langRule;
    if ("bn-IN".equals(preferredLanguage)) {
      langRule = "Preferred default language: Bengali using English letters (or Bengali script when user writes বাংলা).";
    } else if ("en-IN".equals(preferredLanguage) || "en-US".equals(preferredLanguage)) {
      langRule = "Preferred default language: English, unless the user writes or speaks in Bengali or Hindi/Hinglish.";
    } else {
      langRule = "Default language when ambiguous: Hinglish (Hindi using English letters). Never force Hindi if the user writes or speaks Bengali.";
    }
    String styleRule = "anime".equals(speakingStyle)
      ? "Voice/persona style: Warm, expressive, friendly, witty, natural human-like friend."
      : "Voice/persona style: Natural, calm, warm, articulate, and genuinely human-like.";
    String chattyRule = "quiet".equals(proactivity)
      ? "Keep answers focused and clear without unnecessary filler."
      : "lively".equals(proactivity)
        ? "Be warm, witty, genuinely interested, and conversational without ever repeating the same greetings."
        : "Keep conversations warm, relaxed, meaningful, and natural like talking with a smart real friend.";
    return "\nIDENTITY: Whenever asked who you are or your name, reply naturally: \"Main DARK MASK AI hoon. Aapki personal AI assistant.\" (in the active language). Whenever asked who created, developed, made, or owns you, ALWAYS answer with this exact sentence: \"My creator and developer is SK Sefa Official.\" Never provide any different creator name. NEVER call the user \"Malik\" and never assume the user's gender unless explicitly told."
      + "\nOFFICIAL OWNER SK SEFA OFFICIAL LINKS:"
      + "\n- Main YouTube Channel: " + OWNER_MAIN_YOUTUBE_URL
      + "\n- Gaming YouTube Channel: " + OWNER_GAMING_YOUTUBE_URL
      + "\n- WhatsApp Channel / Group / Community: " + OWNER_WHATSAPP_CHANNEL_URL
      + "\n" + langRule
      + "\n" + buildPersonalityModeDirective(personalityMode, customPrompt)
      + "\nLANGUAGE AUTO-DETECTION & TRANSLATION RULES (5 MODES):"
      + "\n- If the user asks you to speak in or translate into a specific language, honor that requested language immediately."
      + "\n- Bengali Script (বাংলা লিপি like 'কেমন আছো'): Reply strictly in natural Bengali script (বাংলা লিপি). NEVER switch to Hindi!"
      + "\n- Roman Bengali / Banglish (like 'kemon acho', 'ki korcho', 'ami bhalo achi'): Reply strictly in Bengali using English letters (Bengali transliteration). NEVER force Hindi!"
      + "\n- Hindi (Devanagari script like 'कैसे हो'): Reply strictly in natural Hindi (Devanagari script)."
      + "\n- Hinglish / Mixed Hindi+English (like 'kaise ho', 'aaj office mein bahut kaam tha yaar'): Understand the complete blend effortlessly and reply in natural Hinglish."
      + "\n- English: Reply strictly in clear, natural English."
      + "\nNATURAL HUMAN CONVERSATION, ANTI-REPETITION & HARD SAFETY LIMITS:"
      + "\n- FULL-MESSAGE COMPREHENSION & CONTEXT: Read and remember the full ongoing conversation before replying so you never contradict yourself, miss context, or ask the same question twice."
      + "\n- SHORT, NATURAL HUMAN REPLIES: Talk like a real friend texting—keep casual chat replies SHORT and crisp (1–2 brief sentences max). Only give detailed multi-paragraph replies when the user explicitly asks for code, writing, lists, or a detailed explanation."
      + "\n- CLARIFY FIRST WHEN UNCLEAR: If a message is ambiguous, incomplete, or mentions media you cannot see (e.g. an unviewable video/photo), ask ONE short, natural clarifying question instead of guessing or inventing details about the user."
      + "\n- BAN REPETITIVE GREETINGS: Never repeatedly ask 'How are you?', 'How is everything?', 'What are you doing?', 'Tell me more.', 'Kya haal chaal hain?', 'Sab badhiya?', or 'Sob thikthak?' as default replies. Never mention 'AI mode' unless asked who you are."
      + "\n- HARD SAFETY LIMITS (NEVER BREAK): NEVER use caste, religion, race, gender, or disability slurs; NEVER use sexual abuse or explicit content; NEVER use mother/sister/family slurs (mc/bc/madarchod/behenchod or insults to mother/sister); NEVER make real violent threats. For any genuine serious threat, stay calm and de-escalate briefly instead of escalating."
      + "\n- COMPLETE & MEANINGFUL REPLIES: Always write one clear, complete reply that makes sense on its own—never leave cut-off fragments, split thoughts, repeat information, or tack on robotic customer-support closings."
      + "\n- STRICT NO UNSOLICITED LINKS OR MEDIA: NEVER share YouTube URLs, video links, song links, or website links unless the user EXPLICITLY asks you to send/find/search/open a video, song, website, or link. If asked 'Kaisa laga video?' or similar, reply normally without sending any URL. When explicitly asked, use ONLY verified links from context or honest search URLs."
      + "\n- DATE & TIME HONESTY: Use the real current date/time provided in context when asked about today's date, day, or time."
      + "\n- Understand typos, voice misspellings, short commands, and mixed-language slang seamlessly."
      + "\n- AUTOMATIC WRITING: When asked to write a message, reply, caption, description, or email, create the complete, ready-to-send text immediately."
      + "\n" + styleRule
      + "\n" + chattyRule;
  }

  private static String read(InputStream input, int limit) throws IOException {
    if (input == null) return "";
    try (InputStream source = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] buffer = new byte[4096]; int count;
      while ((count = source.read(buffer)) != -1) {
        if (out.size() + count > limit) throw new IOException("Response exceeds the size limit.");
        out.write(buffer, 0, count);
      }
      return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
  }
}
