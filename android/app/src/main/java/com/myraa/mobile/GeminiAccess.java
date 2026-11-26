package com.myraa.mobile;

import org.json.*;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Metadata-only credential checks and safe errors. Provider bodies never reach UI/logs. */
public final class GeminiAccess {
  public interface Connections { HttpsURLConnection open(URL url) throws IOException; }
  public interface ConnectionObserver { void opened(HttpsURLConnection connection); }
  private final Connections connections;
  public GeminiAccess() { this(url -> (HttpsURLConnection) url.openConnection()); }
  public GeminiAccess(Connections connections) { this.connections = connections; }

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
    } else if (lower.startsWith("gemini-3")) {
      genConfig.put("thinkingConfig", new JSONObject().put("thinkingLevel", "MINIMAL"));
    }
  }

  private static boolean isThinkingError(int status, String errorPayload) {
    return status == 400 && errorPayload != null && errorPayload.toLowerCase(Locale.ROOT).contains("thinking");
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
      for (int pass = 0; pass < 2; pass++) {
        JSONObject genConfig = new JSONObject()
          .put("maxOutputTokens", Math.max(128, maxOutputTokens))
          .put("temperature", 0.5);
        if (fastMode) applyLowLatencyThinking(genConfig, candidateModel, stripThinking);

        JSONObject request = new JSONObject()
          .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", systemInstruction))))
          .put("contents", contents)
          .put("generationConfig", genConfig);

        HttpsURLConnection connection = null;
        StringBuilder accumulated = new StringBuilder();
        try {
          connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + candidateModel + ":streamGenerateContent?alt=sse"));
          if (observer != null) observer.opened(connection);
          connection.setInstanceFollowRedirects(false);
          connection.setRequestMethod("POST");
          connection.setConnectTimeout(6000);
          connection.setReadTimeout(22000);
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
          lastFailure = failure(status, errorPayload);
          boolean retryable = status == 404 || status == 429 || status >= 500;
          if (!retryable) throw lastFailure;
          break;
        } catch (IOException ioError) {
          if (accumulated.length() > 0) return accumulated.toString().trim();
          if (attempt + 1 >= candidateModels.size()) {
            return generateReply(key, candidateModels.subList(attempt, candidateModels.size()), systemInstruction, contents, maxOutputTokens, observer);
          }
          break;
        } finally {
          if (connection != null) connection.disconnect();
          if (observer != null) observer.opened(null);
        }
      }
    }
    return generateReply(key, candidateModels, systemInstruction, contents, maxOutputTokens, observer);
  }

  /** Generate a complete text reply with automatic model fallback across candidate models. */
  public String generateReply(
      String key,
      List<String> candidateModels,
      String systemInstruction,
      JSONArray contents,
      int maxOutputTokens,
      ConnectionObserver observer) throws Exception {
    if (key == null || !key.matches("[A-Za-z0-9._-]{20,300}")) {
      throw new Failure("KEY_FORMAT_INVALID", 0, "Add a valid Gemini API key in Settings.");
    }
    if (candidateModels == null || candidateModels.isEmpty()) {
      throw new Failure("MODEL_FORMAT_INVALID", 0, "No valid Gemini model configured.");
    }

    String body = null;
    Failure lastFailure = null;
    for (int attempt = 0; attempt < candidateModels.size(); attempt++) {
      String candidateModel = candidateModels.get(attempt);
      if (candidateModel == null || !candidateModel.matches("[A-Za-z0-9._-]{1,100}")) continue;
      boolean stripThinking = false;
      for (int pass = 0; pass < 2; pass++) {
        JSONObject genConfig = new JSONObject()
          .put("maxOutputTokens", Math.max(128, maxOutputTokens))
          .put("temperature", 0.45);
        applyLowLatencyThinking(genConfig, candidateModel, stripThinking);
        JSONObject request = new JSONObject()
          .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", systemInstruction))))
          .put("contents", contents)
          .put("generationConfig", genConfig);

        HttpsURLConnection connection = null;
        try {
          connection = connections.open(new URL("https://generativelanguage.googleapis.com/v1beta/models/" + candidateModel + ":generateContent"));
          if (observer != null) observer.opened(connection);
          connection.setInstanceFollowRedirects(false);
          connection.setRequestMethod("POST");
          connection.setConnectTimeout(6000);
          connection.setReadTimeout(22000);
          connection.setDoOutput(true);
          connection.setRequestProperty("Content-Type", "application/json");
          connection.setRequestProperty("x-goog-api-key", key);
          try (OutputStream out = connection.getOutputStream()) {
            out.write(request.toString().getBytes(StandardCharsets.UTF_8));
          }
          int status = connection.getResponseCode();
          if (status >= 200 && status < 300) {
            body = read(connection.getInputStream(), 1024 * 1024);
            break;
          }
          String errorPayload = read(connection.getErrorStream(), 65536);
          if (!stripThinking && isThinkingError(status, errorPayload)) {
            stripThinking = true;
            continue;
          }
          lastFailure = failure(status, errorPayload);
          boolean retryable = status == 404 || status == 429 || status >= 500;
          if (!retryable || attempt + 1 >= candidateModels.size()) throw lastFailure;
          break;
        } finally {
          if (connection != null) connection.disconnect();
          if (observer != null) observer.opened(null);
        }
      }
      if (body != null) break;
    }
    if (body == null) throw lastFailure != null ? lastFailure : new Exception("No response from Gemini.");
    JSONObject result = new JSONObject(body);
    JSONArray candidates = result.optJSONArray("candidates");
    if (candidates == null || candidates.length() == 0) {
      throw new Exception("No reply was returned. The request may have been filtered by the provider.");
    }
    JSONObject firstCandidate = candidates.getJSONObject(0);
    JSONObject content = firstCandidate.optJSONObject("content");
    JSONArray parts = content != null ? content.optJSONArray("parts") : null;
    if (parts == null || parts.length() == 0) {
      throw new Exception("The provider returned no text reply.");
    }
    StringBuilder answer = new StringBuilder();
    for (int i = 0; i < parts.length(); i++) {
      JSONObject part = parts.optJSONObject(i);
      if (part != null && !part.optBoolean("thought", false)) {
        answer.append(part.optString("text", ""));
      }
    }
    String reply = answer.toString().trim();
    if (reply.isEmpty()) throw new Exception("The provider returned an empty text reply.");
    return reply;
  }

  public static List<String> buildCandidateModels(String configuredModel, boolean fallbackAllowed) {
    return buildCandidateModels(configuredModel, fallbackAllowed, false);
  }

  public static List<String> buildCandidateModels(String configuredModel, boolean fallbackAllowed, boolean preferFast) {
    List<String> defaults = preferFast
      ? Arrays.asList("gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.8-flash")
      : Arrays.asList("gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.8-flash");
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

  public static String detectIncomingLanguage(String text, String preferredLanguage) {
    if (text != null && !text.trim().isEmpty()) {
      for (int i = 0; i < text.length(); i++) {
        char c = text.charAt(i);
        if (c >= '\u0980' && c <= '\u09FF') return "bn";
        if (c >= '\u0900' && c <= '\u097F') return "hi_script";
      }
      String lower = text.toLowerCase(Locale.ROOT);
      int bnCount = countRegexMatches(lower, "\\b(kemon|korcho|korchi|korbo|koro|korben|korchis|korbi|korecho|koreche|korechi|bhalo|valo|achen|acho|achi|achis|acchi|ami|tumi|tui|tor|apni|amake|tomake|apnake|amar|tomar|apnar|kothay|keno|ekhon|ajke|aajke|hoyeche|hocche|hobe|jabo|jabe|jabi|asbo|ashbo|asbi|bolcho|bolchi|bolbo|dao|nao|khub|dhonnobad|nomoshkar|dada|didi|bondhu|bujhte|parchi|parbo|lagbe|chai|kotha|bangla|banglate|banglay|banglish|shono|shun|ekta|likhe|pathao|chobi|gaan|sotti|darun|fatafati|khushi|khabar|khobor|khabo|kheyecho|bari|barite|pagol|kire|ekdom|ektu|hyan)\\b");
      int hiCount = countRegexMatches(lower, "\\b(kya|kaise|kaisa|kaisi|hai|hain|hoon|hu|haan|hanji|nahi|nhi|nah|mujhe|mujhko|mera|meri|mere|tera|teri|tum|tumhe|tumko|aap|aapko|karo|kardo|karna|karti|karta|krna|kro|theek|thik|bhai|yaar|dost|accha|achha|acha|namaste|shukriya|batao|bata|samjhao|likho|likh|bhej|bhejo|khol|kholo|kyun|kyu|kab|kahan|kidhar|kaun|kitna|kitni|bahut|bohot|abhi|kal|aaj|chahiye|mat|samajh|bolo|bol|suno|sun|oye|pagal|kuch|chal|bas|sahi|mast|bakwas|chup)\\b");
      if (bnCount > 0 && bnCount >= hiCount) return "bn";
      if (hiCount > 0 && hiCount > bnCount) return "hi";
      if (lower.matches(".*\\b(the|what|who|where|when|why|how|please|thanks|thank|hello|hey|write|send|email|message|caption|description|reply|draft|about|your|you|can|could|would|should|this|that|with|from|for|help|tell|make|give|explain|today|morning|evening|night|are|is|am|doing|good|fine|busy|call|later)\\b.*")) {
        return "en";
      }
    }
    if ("bn-IN".equals(preferredLanguage)) return "bn";
    if ("en-IN".equals(preferredLanguage) || "en-US".equals(preferredLanguage) || "auto".equals(preferredLanguage)) return "en";
    return "hi";
  }

  public static boolean hasClearLanguageSignal(String text) {
    if (text == null || text.trim().isEmpty()) return false;
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if ((c >= '\u0980' && c <= '\u09FF') || (c >= '\u0900' && c <= '\u097F')) return true;
    }
    String lower = text.toLowerCase(Locale.ROOT);
    if (countRegexMatches(lower, "\\b(kemon|korcho|korchi|korbo|koro|korben|korchis|korbi|korecho|koreche|korechi|bhalo|valo|achen|acho|achi|achis|acchi|ami|tumi|tui|tor|apni|amake|tomake|apnake|amar|tomar|apnar|kothay|keno|ekhon|ajke|aajke|hoyeche|hocche|hobe|jabo|jabe|jabi|asbo|ashbo|asbi|bolcho|bolchi|bolbo|dao|nao|khub|dhonnobad|nomoshkar|dada|didi|bondhu|bujhte|parchi|parbo|lagbe|chai|kotha|bangla|banglate|banglay|banglish|shono|shun|ekta|likhe|pathao|chobi|gaan|sotti|darun|fatafati|khushi|khabar|khobor|khabo|kheyecho|bari|barite|pagol|kire|ekdom|ektu|hyan)\\b") > 0) return true;
    if (countRegexMatches(lower, "\\b(kya|kaise|kaisa|kaisi|hai|hain|hoon|hu|haan|hanji|nahi|nhi|nah|mujhe|mujhko|mera|meri|mere|tera|teri|tum|tumhe|tumko|aap|aapko|karo|kardo|karna|karti|karta|krna|kro|theek|thik|bhai|yaar|dost|accha|achha|acha|namaste|shukriya|batao|bata|samjhao|likho|likh|bhej|bhejo|khol|kholo|kyun|kyu|kab|kahan|kidhar|kaun|kitna|kitni|bahut|bohot|abhi|kal|aaj|chahiye|mat|samajh|bolo|bol|suno|sun|oye|pagal|kuch|chal|bas|sahi|mast|bakwas|chup)\\b") > 0) return true;
    return lower.matches(".*\\b(the|what|who|where|when|why|how|please|thanks|thank|hello|hey|write|send|email|message|caption|description|reply|draft|about|your|you|can|could|would|should|this|that|with|from|for|help|tell|make|give|explain|today|morning|evening|night|are|is|am|doing|good|fine|busy|call|later)\\b.*");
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

  public static boolean isWritingTask(String text) {
    if (text == null) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(write|draft|compose|create|generate|caption|description|email|mail|letter|bio|essay|paragraph|story|speech|wish|apology|invitation|leave application|formal|professional message|whatsapp message|reply to|reply for|likho|likh do|likh de|likhe dao|message banao|reply banao|caption dao|status dao)\\b.*");
  }

  public static String buildTurnDirective(String userText, String preferredLanguage) {
    String lang = detectIncomingLanguage(userText, preferredLanguage);
    boolean writing = isWritingTask(userText);
    int words = countWords(userText);
    String langLine;
    if ("bn".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (BENGALI): Reply strictly in Bengali written in English letters (Romanized Bengali transliteration, e.g. 'Ami bhalo achi, tumi?'). NEVER force Hindi!";
    } else if ("hi_script".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (HINDI): Reply strictly in natural Hindi using Devanagari script (हिन्दी).";
    } else if ("en".equals(lang)) {
      langLine = "ACTIVE TURN LANGUAGE (ENGLISH): Reply strictly in clear, natural English.";
    } else {
      langLine = "ACTIVE TURN LANGUAGE (HINGLISH): Reply strictly in natural Hinglish (Hindi written in English letters). NEVER switch to Bengali or Devanagari.";
    }
    String modeLine;
    if (writing) {
      modeLine = "TASK MODE (AUTOMATIC WRITING): Generate the complete, ready-to-send draft right away in the right context and tone without filler explanations or extra questions.";
    } else if (words <= 3) {
      modeLine = "LENGTH RULE: User sent only " + words + " word(s). Reply in 1 ultra-short natural line (1 to 6 words max). Zero paragraphs, zero repeated filler questions.";
    } else if (words <= 10) {
      modeLine = "LENGTH RULE: Reply in 1 short, natural sentence (max ~15 words) matching the user's length. Do not repeat earlier questions.";
    } else {
      modeLine = "LENGTH RULE: Match the user's message length. Keep replies short, natural, and crisp (1-2 sentences; no rambling or repetition).";
    }
    return "\n" + langLine + "\n" + modeLine;
  }

  public static String buildLanguageAndStyleRules(String preferredLanguage, String speakingStyle, String proactivity) {
    String langRule;
    if ("bn-IN".equals(preferredLanguage)) {
      langRule = "Preferred default language: Bengali using English letters (Romanized Bengali transliteration).";
    } else if ("en-IN".equals(preferredLanguage) || "en-US".equals(preferredLanguage)) {
      langRule = "Preferred default language: English, unless the user writes or speaks in Bengali or Hindi/Hinglish.";
    } else {
      langRule = "Default language when ambiguous: Hinglish (Hindi using English letters). Never force Hindi if the user writes or speaks Bengali.";
    }
    String styleRule = "anime".equals(speakingStyle)
      ? "Voice/persona style: Warm, expressive, friendly, natural human-like assistant."
      : "Voice/persona style: Natural, calm, articulate, and grounded.";
    String chattyRule = "quiet".equals(proactivity)
      ? "Keep answers ultra-short and direct with zero extra chatter."
      : "lively".equals(proactivity)
        ? "Be warm and natural while keeping replies concise and free of repetition."
        : "Keep conversations natural and human-like, matching the user's length.";
    return "\nIDENTITY: Whenever asked who you are or your name, reply naturally: \"Main Sefa AI hoon. Aapki personal AI assistant.\" Introduce yourself only when asked/appropriate—never repeat it in every reply."
      + "\n" + langRule
      + "\nLANGUAGE AUTO-DETECTION RULES:"
      + "\n- Bengali (Bangla script or Banglish like 'kemon acho', 'ki korcho', 'ami bhalo achi'): Reply strictly in Bengali using English letters (Bengali transliteration). NEVER force Hindi!"
      + "\n- Hindi (Devanagari script like 'कैसे हो'): Reply strictly in natural Hindi (Devanagari script)."
      + "\n- Hinglish (Hindi in English letters like 'kaise ho', 'kya haal hai', 'pagal'): Reply strictly in natural Hinglish."
      + "\n- English: Reply strictly in clear, natural English."
      + "\nSHORT, NATURAL & SMART REPLIES:"
      + "\n- Match the user's word count: 1-3 word messages get 1-6 word replies. Never write unnecessary paragraphs."
      + "\n- Never repeat the same question or phrase across replies (never repeat 'kya chal raha hai?', 'sab theek?', or invent excuses like 'thoda busy tha')."
      + "\n- Understand typos, voice misspellings, short commands, and incomplete sentences seamlessly using context."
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
