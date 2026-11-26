package com.myraa.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.os.Build;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.Manifest;
import android.content.pm.PackageManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.webkit.*;
import android.widget.TextView;
import org.json.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Standalone native lifecycle, credentials, networking and platform voice.
 *  Only bundled content gets the JS bridge; the avatar is the existing PMX runtime. */
public class MainActivity extends Activity {
  private static final String ORIGIN = "https://appassets.androidplatform.net";
  private static final String KEY_ALIAS = "myraa.mobile.gemini.v1";
  private static final int MICROPHONE_REQUEST = 77;
  private final ExecutorService liveNetwork = Executors.newSingleThreadExecutor();
  private final AtomicInteger liveGeneration = new AtomicInteger();
  private volatile HttpsURLConnection liveConnection;
  private String pendingLiveId;
  private MobileActions mobileActions;
  private Runnable pendingUiAction;
  private boolean allowBackgroundLive;
  private final BroadcastReceiver stopLiveReceiver=new BroadcastReceiver(){@Override public void onReceive(Context context,Intent intent){cancelLive();if(web!=null)web.evaluateJavascript("window.dispatchEvent(new Event('myraa:stop-live'))",null);}};
  private WebView web;
  private SharedPreferences prefs;
  private TextToSpeech tts;
  private volatile boolean ttsReady;
  private volatile boolean foreground;
  private volatile HttpsURLConnection activeConnection;
  private final ExecutorService network = Executors.newSingleThreadExecutor();
  private final ExecutorService settingsNetwork = Executors.newSingleThreadExecutor();
  private final AtomicInteger settingsGeneration = new AtomicInteger();
  private final Object settingsLock = new Object();
  private volatile HttpsURLConnection settingsConnection;
  private GeminiAccess provider = new GeminiAccess();
  private final AtomicInteger generation = new AtomicInteger();
  private final Object chatLock = new Object();
  private boolean busy;
  private int rendererFailures;
  private String personality;

  @Override public void onCreate(Bundle saved) {
    super.onCreate(saved);
    prefs = getSharedPreferences("myraa.mobile.v1", MODE_PRIVATE);
    getWindow().setStatusBarColor(Color.rgb(3, 3, 10));
    getWindow().setNavigationBarColor(Color.rgb(3, 3, 10));
    try { personality = new String(readLimited(getAssets().open("personality.txt"), 16000), StandardCharsets.UTF_8); }
    catch (Exception ignored) { personality = "You are MYRAA. Match Hindi, Hinglish or English. Be honest about your capabilities."; }
    tts = new TextToSpeech(this, status -> {
      ttsReady = status == TextToSpeech.SUCCESS;
      if (ttsReady) tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
        @Override public void onStart(String id) { emit(json("type", "speech", "active", true)); }
        @Override public void onDone(String id) { emit(json("type", "speech", "active", false)); }
        @Override public void onError(String id) { emit(json("type", "speech", "active", false)); error("tts", "The installed speech engine could not speak. Text remains available.", null); }
      });
    });
    mobileActions=new MobileActions(this,(id,result)->emit(json("type","mobile-action-result","id",id,"result",result)));
    if(Build.VERSION.SDK_INT>=33)registerReceiver(stopLiveReceiver,new IntentFilter(LiveVoiceService.STOP),Context.RECEIVER_NOT_EXPORTED);
    else registerReceiver(stopLiveReceiver,new IntentFilter(LiveVoiceService.STOP));
    createWebView();
  }

  @SuppressWarnings("SetJavaScriptEnabled") private void createWebView() {
    try {
      android.content.pm.PackageInfo provider = WebView.getCurrentWebViewPackage();
      if (provider != null && Integer.parseInt(provider.versionName.split("\\.")[0]) < 100) {
        showWebViewError("Update Android System WebView to version 100 or later, then tap to retry. Your settings and conversations are safe."); return;
      }
      web = new WebView(this);
    } catch (RuntimeException error) {
      showWebViewError("Android WebView could not start. Check that Android System WebView is installed and enabled, then tap to retry."); return;
    }
    web.setBackgroundColor(Color.rgb(3, 3, 10));
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setSupportMultipleWindows(false);
    CookieManager.getInstance().setAcceptCookie(false);
    web.addJavascriptInterface(new NativeBridge(), "MyraaNative");
    web.setWebViewClient(new WebViewClient() {
      @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        android.util.Log.e("MyraaWeb", "Resource error " + error.getErrorCode() + ": " + request.getUrl().getPath());
      }
      @Override public void onPageFinished(WebView view, String url) { android.util.Log.i("MyraaWeb", "Bundled page ready"); }
      @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!"https".equals(uri.getScheme()) || !"appassets.androidplatform.net".equals(uri.getHost())) return blocked();
        String file = uri.getPath();
        if (file == null || !file.startsWith("/assets/") || file.contains("..") || file.contains("\\")) return blocked();
        file = file.substring(8);
        try {
          String ext = file.substring(file.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
          String mime = "application/octet-stream";
          if (ext.equals("html")) mime = "text/html";
          if (ext.equals("js")) mime = "text/javascript";
          if (ext.equals("css")) mime = "text/css";
          if (ext.equals("json")) mime = "application/json";
          if (ext.equals("png")) mime = "image/png";
          if (ext.equals("jpg") || ext.equals("jpeg")) mime = "image/jpeg";
          if (ext.equals("bmp")) mime = "image/bmp";
          if (ext.equals("svg")) mime = "image/svg+xml";
          if (ext.equals("woff2")) mime = "font/woff2";
          Map<String,String> headers = new HashMap<>();
          headers.put("X-Content-Type-Options", "nosniff");
          headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: wss://generativelanguage.googleapis.com; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
          return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, getAssets().open(file));
        } catch (Exception ignored) { return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0])); }
      }
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
      @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        cancelLive();
        view.destroy(); web = null;
        if (++rendererFailures <= 2) createWebView();
        else {
          TextView message = new TextView(MainActivity.this);
          message.setText("MYRAA's graphics engine stopped. Your settings and history are safe. Tap to retry, or restart the app.");
          message.setPadding(30,60,30,30); message.setOnClickListener(v -> { rendererFailures = 0; createWebView(); }); setContentView(message);
        }
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onConsoleMessage(ConsoleMessage message) {
        // Log only errors from bundled scripts, never page data or provider payloads.
        if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) android.util.Log.e("MyraaWeb", "Bundled page reported an error.");
        return true;
      }
      @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
        new AlertDialog.Builder(MainActivity.this).setTitle("MYRAA").setMessage(message)
          .setPositiveButton("Confirm", (d,w) -> result.confirm()).setNegativeButton("Cancel", (d,w) -> result.cancel())
          .setOnCancelListener(d -> result.cancel()).show(); return true;
      }
      @Override public void onPermissionRequest(PermissionRequest request) {
        runOnUiThread(() -> {
          if (foreground && ORIGIN.equals(request.getOrigin().toString().replaceAll("/$", "")) &&
              web != null && (ORIGIN + "/assets/mobile.html").equals(web.getUrl()) &&
              checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED &&
              request.getResources().length == 1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(request.getResources()[0]))
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
          else request.deny();
        });
      }
    });
    setContentView(web);
    web.loadUrl(ORIGIN + "/assets/mobile.html");
  }

  private void showWebViewError(String text) {
    TextView message = new TextView(this); message.setText(text); message.setTextColor(Color.WHITE);
    message.setBackgroundColor(Color.rgb(3, 3, 10)); message.setPadding(30,70,30,30);
    message.setOnClickListener(v -> createWebView()); setContentView(message);
  }

  private WebResourceResponse blocked() { return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", null, new ByteArrayInputStream(new byte[0])); }
  private JSONObject state() {
    JSONObject value = json("model", prefs.getString("model", "gemini-3.5-flash"), "quality", prefs.getString("quality", "low"),
      "language", prefs.getString("language", "hi-IN"), "spokenReplies", prefs.getBoolean("spokenReplies", false),
      "keyConfigured", prefs.contains("keyCipher"), "keyVerified", prefs.getLong("keyVerifiedAt", 0) > 0 && prefs.getString("verifiedModel", "").equals(prefs.getString("model", "gemini-3.5-flash")),
      "providerErrorCode", prefs.getString("providerErrorCode", ""), "ttsAvailable", ttsReady, "version", "2.0.0-rc.5",
      "floatingControlsAllowed", Settings.canDrawOverlays(this), "liveModel", prefs.getString("liveModel", "gemini-3.1-flash-live-preview"),
      "voiceName", prefs.getString("voiceName", "Aoede"), "speakingStyle", prefs.getString("speakingStyle", "anime"),
      "voicePitch", prefs.getInt("voicePitch", 0), "dndManual", prefs.getBoolean("dndManual", false),
      "fallbackAllowed", prefs.getBoolean("fallbackAllowed", true));

    try { value.put("history", new JSONArray(prefs.getString("history", "[]"))); } catch (Exception ignored) { try { value.put("history", new JSONArray()); } catch (Exception unused) {} }
    return value;
  }

  public final class NativeBridge {
    @JavascriptInterface public String getState() { return state().toString(); }
    @JavascriptInterface public void configure(String raw) {
      configureSettings(raw, false);
    }
    @JavascriptInterface public void checkConnection(String raw) {
      configureSettings(raw, true);
    }
    private void configureSettings(String raw, boolean checkOnly) {
      try {
        final JSONObject input = new JSONObject(raw);
        final String model = input.optString("model", "gemini-3.5-flash");
        if (!"auto".equals(model) && !model.matches("[A-Za-z0-9._-]{1,100}")) throw new Exception("Enter a valid Gemini model identifier.");
        final String verifyModel = "auto".equals(model) ? "gemini-3.5-flash" : model;
        final String liveModel = input.optString("liveModel", prefs.getString("liveModel", "gemini-3.1-flash-live-preview"));
        if (!liveModel.matches("[A-Za-z0-9._-]{1,100}")) throw new Exception("Enter a valid Live voice model identifier.");
        final String quality = input.optString("quality", "low");
        if (!Arrays.asList("low", "balanced", "high").contains(quality)) throw new Exception("Invalid graphics preset.");
        final String language = input.optString("language", "hi-IN");
        if (!Arrays.asList("hi-IN", "en-IN", "en-US").contains(language)) throw new Exception("Invalid language.");
        final String rawVoiceName = input.optString("voiceName", prefs.getString("voiceName", "Aoede"));
        final String voiceName = rawVoiceName.matches("[A-Za-z0-9_-]{1,40}") ? rawVoiceName : "Aoede";
        final String rawSpeakingStyle = input.optString("speakingStyle", prefs.getString("speakingStyle", "anime"));
        final String speakingStyle = Arrays.asList("natural", "anime").contains(rawSpeakingStyle) ? rawSpeakingStyle : "anime";
        final int voicePitch = Math.max(0, Math.min(5, input.optInt("voicePitch", prefs.getInt("voicePitch", 0))));
        final boolean dndManual = input.optBoolean("dndManual", prefs.getBoolean("dndManual", false));
        final boolean fallbackAllowed = input.optBoolean("fallbackAllowed", prefs.getBoolean("fallbackAllowed", true));
        final boolean spokenReplies = input.optBoolean("spokenReplies", false);
        final String key = input.optString("key", "").trim();
        final int token = settingsGeneration.incrementAndGet();
        emit(json("type", "settings", "status", "checking", "message", checkOnly ? "Checking Google key and model access…" : key.isEmpty() ? "Saving settings…" : "Checking the new key before saving…"));
        settingsNetwork.execute(() -> {
          try {
            if (settingsGeneration.get() != token) return;
            String candidate = key.isEmpty() && checkOnly ? readKey() : key;
            boolean verified = !candidate.isEmpty();
            if (checkOnly && !verified) throw new GeminiAccess.Failure("KEY_MISSING", 0, "Enter a new key in this field, or save one before checking the connection.");
            if (verified) provider.verify(candidate, verifyModel, connection -> {
              settingsConnection = connection;
              if (connection != null && settingsGeneration.get() != token) connection.disconnect();
            });
            synchronized (settingsLock) {
              if (settingsGeneration.get() != token) return;
              SharedPreferences.Editor edit = prefs.edit();
              if (!checkOnly) {
                if (!key.isEmpty()) writeKey(edit, key);
                edit.putString("model", model).putString("quality", quality).putString("language", language)
                  .putBoolean("spokenReplies", spokenReplies)
                  .putString("liveModel", liveModel)
                  .putString("voiceName", voiceName)
                  .putString("speakingStyle", speakingStyle)
                  .putInt("voicePitch", voicePitch)
                  .putBoolean("dndManual", dndManual)
                  .putBoolean("fallbackAllowed", fallbackAllowed);
              }
              if (verified && (!checkOnly || key.isEmpty())) edit.putLong("keyVerifiedAt", System.currentTimeMillis()).putString("verifiedModel", model).remove("providerErrorCode");
              if (!edit.commit()) throw new Exception("The settings could not be saved on this device.");
            }
            if (settingsGeneration.get() == token) emit(json("type", "settings", "status", checkOnly ? "checked" : "saved", "state", state(),
              "message", checkOnly ? "Google accepted the key and this model supports text chat. Send a message to test replies." : "Settings saved."));
          } catch (Exception failure) {
            if (settingsGeneration.get() == token) {
              GeminiAccess.Failure issue = failure instanceof GeminiAccess.Failure ? (GeminiAccess.Failure) failure : null;
              emit(json("type", "settings", "status", "error", "code", issue == null ? "CONNECTION_FAILED" : issue.code,
                "message", issue == null ? "Could not check or save settings. Check your connection and try again. The previous key and settings were kept." : issue.getMessage() + " The previous key and settings were kept."));
            }
          }
        });
      } catch (Exception e) { emit(json("type", "settings", "status", "error", "code", "SETTINGS_INVALID", "message", "Check the model identifier, graphics, language and key fields. Previous settings were kept.")); }
    }
    @JavascriptInterface public void chat(String text, String id) { startChat(text, id); }
    @JavascriptInterface public void cancel() {
      generation.incrementAndGet();
      HttpsURLConnection connection = activeConnection; if (connection != null) connection.disconnect();
      synchronized (chatLock) { busy = false; }
    }
    @JavascriptInterface public void startLive(String id) {
      if (id == null || !id.matches("[A-Za-z0-9-]{1,80}")) return;
      runOnUiThread(() -> {
        cancelLive();
        if (!foreground) { emit(json("type", "live-error", "id", id, "message", "Open MYRAA to start live voice.")); return; }
        ArrayList<String> needed=new ArrayList<>();
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.RECORD_AUDIO);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)needed.add(Manifest.permission.POST_NOTIFICATIONS);
        if(!needed.isEmpty()){pendingLiveId=id;requestPermissions(needed.toArray(new String[0]),MICROPHONE_REQUEST);}else provisionLive(id);
      });
    }
    @JavascriptInterface public void mobileAction(String id,String name,String args) {
      if(args==null||args.length()>10000)return;
      runOnUiThread(()->{
        if(!foreground&&!LiveVoiceService.overlayVisible){emit(json("type","mobile-action-result","id",id,"result",json("status","permission_required","message","Return to MYRAA or enable Floating voice controls in Settings to switch apps by voice while MYRAA is behind another app.")));return;}
        try {
          if(!foreground&&"whatsapp_message".equals(new JSONObject(args).optString("action"))){
            if(pendingUiAction!=null){emit(json("type","mobile-action-result","id",id,"result",json("status","busy","message","Finish the current recipient selection first.")));return;}
            pendingUiAction=()->mobileActions.execute(id,name,args);startActivity(new Intent(MainActivity.this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));return;
          }
        }catch(JSONException ignored){}
        mobileActions.execute(id,name,args);
      });
    }
    @JavascriptInterface public void cancelMobileAction(String id){if(id!=null)runOnUiThread(()->mobileActions.cancel(id));}
    @JavascriptInterface public void openFloatingSettings(){runOnUiThread(()->startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName()))));}
    @JavascriptInterface public void endLive() { runOnUiThread(() -> cancelLive()); }
    @JavascriptInterface public void speak(String text) { speakText(text); }
    @JavascriptInterface public void stopSpeech() { if (tts != null) tts.stop(); emit(json("type", "speech", "active", false)); }
    @JavascriptInterface public void clearKey() {
      cancel();
      synchronized (settingsLock) {
        settingsGeneration.incrementAndGet();
        HttpsURLConnection connection = settingsConnection; if (connection != null) connection.disconnect();
        prefs.edit().remove("keyCipher").remove("keyIv").remove("keyVerifiedAt").remove("verifiedModel").remove("providerErrorCode").commit();
      }
      emit(json("type", "settings", "status", "cleared", "state", state(), "message", "Saved API key removed."));
    }
    @JavascriptInterface public void clearHistory() { cancel(); prefs.edit().putString("history", "[]").commit(); }
    @JavascriptInterface public void openSettings() { runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())))); }
    @JavascriptInterface public String getMobileSettings() { return prefs.getString("mobile_settings_json", "{}"); }
    @JavascriptInterface public void saveMobileSettings(String raw) {
      if (raw != null && raw.length() <= 64000) prefs.edit().putString("mobile_settings_json", raw).apply();
    }
    @JavascriptInterface public String getMemories() { return prefs.getString("memories_json", "[]"); }
    @JavascriptInterface public void saveMemories(String raw) {
      if (raw != null && raw.length() <= 128000) prefs.edit().putString("memories_json", raw).apply();
    }
    @JavascriptInterface public void openUrl(String raw) {
      if (raw == null) return;
      try {
        Uri uri = Uri.parse(raw.trim());
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (!"https".equals(uri.getScheme())) return;
        if (!host.equals("youtube.com") && !host.equals("www.youtube.com") && !host.equals("chat.whatsapp.com") && !host.equals("aistudio.google.com")) return;
        runOnUiThread(() -> {
          try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        });
      } catch (Exception ignored) {}
    }
    @JavascriptInterface public void testModel(String raw) {
      final int token = settingsGeneration.incrementAndGet();
      settingsNetwork.execute(() -> {
        try {
          JSONObject input = new JSONObject(raw == null ? "{}" : raw);
          String modelId = input.optString("model", prefs.getString("model", "gemini-3.5-flash"));
          if ("auto".equals(modelId)) modelId = "gemini-3.5-flash";
          String key = readKey();
          if (key.isEmpty()) throw new GeminiAccess.Failure("KEY_MISSING", 0, "Add your Gemini API key first.");
          long ms = provider.testGenerate(key, modelId, conn -> { settingsConnection = conn; });
          if (settingsGeneration.get() == token) emit(json("type", "model-test", "ok", true, "model", modelId, "latencyMs", ms, "message", "Works · " + ms + " ms"));
        } catch (Exception failure) {
          if (settingsGeneration.get() == token) {
            String msg = failure instanceof GeminiAccess.Failure ? failure.getMessage() : "Test failed. Check your connection.";
            emit(json("type", "model-test", "ok", false, "message", msg));
          }
        }
      });
    }
    @JavascriptInterface public void checkModelsAvailability() {
      final int token = settingsGeneration.incrementAndGet();
      settingsNetwork.execute(() -> {
        try {
          String key = readKey();
          if (key.isEmpty()) throw new GeminiAccess.Failure("KEY_MISSING", 0, "Add your Gemini API key first.");
          Set<String> available = provider.listModels(key, conn -> { settingsConnection = conn; });
          JSONArray list = new JSONArray();
          for (String id : available) list.put(id);
          if (settingsGeneration.get() == token) emit(json("type", "models-availability", "ok", true, "models", list, "message", "Checked " + available.size() + " Google Gemini models."));
        } catch (Exception failure) {
          if (settingsGeneration.get() == token) {
            String msg = failure instanceof GeminiAccess.Failure ? failure.getMessage() : "Could not check availability.";
            emit(json("type", "models-availability", "ok", false, "message", msg));
          }
        }
      });
    }
  }

  private void startChat(String input, String id) {
    final String text = input == null ? "" : input.trim();
    if (text.isEmpty() || text.length() > 8000) { error("text", "Enter a message between 1 and 8000 characters.", id); return; }
    synchronized (chatLock) { if (busy) { error("text", "A reply is already running. Stop it or wait.", id); return; } busy = true; }
    final int token = generation.incrementAndGet();
    network.execute(() -> {
      HttpsURLConnection connection = null;
      try {
        if (generation.get() != token) return;
        String key = readKey();
        if (key.isEmpty()) throw new Exception("Add your Gemini API key in Settings.");
        JSONArray history = new JSONArray(prefs.getString("history", "[]"));
        JSONArray contents = new JSONArray();
        for (int i = Math.max(0, history.length() - 20); i < history.length(); i++) {
          JSONObject turn = history.getJSONObject(i);
          contents.put(json("role", turn.getString("role"), "parts", new JSONArray().put(json("text", turn.getString("text")))));
        }
        contents.put(json("role", "user", "parts", new JSONArray().put(json("text", text))));
        String styleHint = "anime".equals(prefs.getString("speakingStyle", "anime"))
          ? "\nSpeak in a warm, lively, expressive anime-companion tone."
          : "\nSpeak in a natural, calm, helpful tone.";
        JSONObject request = json("systemInstruction", json("parts", new JSONArray().put(json("text", personality + styleHint + "\nYou are on Android. You can open installed apps, search YouTube/web, and prepare WhatsApp drafts through mobile actions when requested. Do not claim an action occurred unless it ran."))),
          "contents", contents, "generationConfig", json("maxOutputTokens", 2048));
        String configuredModel = prefs.getString("model", "gemini-3.5-flash");
        boolean fallbackAllowed = prefs.getBoolean("fallbackAllowed", true);
        List<String> candidatesToTry = new ArrayList<>();
        if ("auto".equals(configuredModel)) {
          candidatesToTry.addAll(Arrays.asList("gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite"));
        } else {
          if (!configuredModel.matches("[A-Za-z0-9._-]{1,100}")) throw new Exception("Invalid saved model identifier.");
          candidatesToTry.add(configuredModel);
          if (fallbackAllowed) {
            for (String fb : Arrays.asList("gemini-3.5-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite")) {
              if (!fb.equals(configuredModel)) candidatesToTry.add(fb);
            }
          }
        }
        String body = null;
        GeminiAccess.Failure lastFailure = null;
        for (int attempt = 0; attempt < candidatesToTry.size(); attempt++) {
          String candidateModel = candidatesToTry.get(attempt);
          connection = (HttpsURLConnection) new URL("https://generativelanguage.googleapis.com/v1beta/models/" + candidateModel + ":generateContent").openConnection();
          activeConnection = connection;
          if (generation.get() != token) return;
          connection.setInstanceFollowRedirects(false); connection.setRequestMethod("POST");
          connection.setConnectTimeout(15000); connection.setReadTimeout(60000); connection.setDoOutput(true);
          connection.setRequestProperty("Content-Type", "application/json"); connection.setRequestProperty("x-goog-api-key", key);
          try (OutputStream out = connection.getOutputStream()) { out.write(request.toString().getBytes(StandardCharsets.UTF_8)); }
          int status = connection.getResponseCode();
          if (status >= 200 && status < 300) {
            body = new String(readLimited(connection.getInputStream(), 1024 * 1024), StandardCharsets.UTF_8);
            break;
          }
          String errorBody = connection.getErrorStream() != null ? new String(readLimited(connection.getErrorStream(), 65536), StandardCharsets.UTF_8) : "";
          lastFailure = GeminiAccess.failure(status, errorBody);
          connection.disconnect();
          connection = null;
          boolean retryable = status == 404 || status == 429 || status >= 500;
          if (!retryable || attempt + 1 >= candidatesToTry.size()) throw lastFailure;
        }
        if (body == null) throw lastFailure != null ? lastFailure : new Exception("No response from Gemini.");
        JSONObject result = new JSONObject(body);
        JSONArray candidates = result.optJSONArray("candidates");
        if (candidates == null || candidates.length() == 0) throw new Exception("No reply was returned. The request may have been blocked by the provider.");
        JSONArray parts = candidates.getJSONObject(0).getJSONObject("content").getJSONArray("parts");
        StringBuilder answer = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) if (!parts.getJSONObject(i).optBoolean("thought", false)) answer.append(parts.getJSONObject(i).optString("text", ""));
        String reply = answer.toString().trim();
        if (reply.isEmpty()) throw new Exception("The provider returned no text reply.");
        synchronized (chatLock) {
          if (generation.get() != token) return;
          JSONArray next = new JSONArray();
          for (int i = Math.max(0, history.length() - 98); i < history.length(); i++) next.put(history.getJSONObject(i));
          next.put(json("role", "user", "text", text, "at", System.currentTimeMillis()));
          next.put(json("role", "model", "text", reply, "at", System.currentTimeMillis()));
          if (!prefs.edit().putString("history", next.toString()).commit()) throw new Exception("The reply arrived but history could not be saved.");
        }
        if (generation.get() != token) return;
        emit(json("type", "reply", "id", id, "text", reply));
        if (prefs.getBoolean("spokenReplies", false) && !prefs.getBoolean("dndManual", false)) runOnUiThread(() -> { if (generation.get() == token) speakText(reply); });
      } catch (Exception e) {
        if (generation.get() == token && e instanceof GeminiAccess.Failure) {
          GeminiAccess.Failure issue = (GeminiAccess.Failure)e;
          SharedPreferences.Editor edit = prefs.edit().putString("providerErrorCode", issue.code);
          if (issue.status != 429 && issue.status < 500) edit.putLong("keyVerifiedAt", 0);
          edit.commit();
        }
        if (generation.get() == token) error("text", e instanceof java.net.SocketTimeoutException ? "The provider timed out. Your previous conversation is safe." : e.getMessage() == null ? "Network request failed. Check your connection." : e.getMessage(), id);
      } finally {
        if (connection != null) connection.disconnect();
        if (activeConnection == connection) activeConnection = null;
        synchronized (chatLock) { if (generation.get() == token) busy = false; }
      }
    });
  }

  private void speakText(String text) {
    runOnUiThread(() -> {
      if (!foreground) return;
      if (prefs.getBoolean("dndManual", false)) return;
      if (!ttsReady || tts == null) { error("tts", "No ready Android text-to-speech engine is available. Text chat still works.", null); return; }
      int language = tts.setLanguage(Locale.forLanguageTag(prefs.getString("language", "hi-IN")));
      if (language == TextToSpeech.LANG_MISSING_DATA || language == TextToSpeech.LANG_NOT_SUPPORTED) { error("tts", "This speech engine does not have the selected language installed.", null); return; }
      int pitchStep = Math.max(0, Math.min(5, prefs.getInt("voicePitch", 0)));
      tts.setPitch(1.0f + pitchStep * 0.08f);
      String limited = text.substring(0, Math.min(text.length(), TextToSpeech.getMaxSpeechInputLength()));
      if (tts.speak(limited, TextToSpeech.QUEUE_FLUSH, null, "myraa-reply") == TextToSpeech.ERROR) error("tts", "The installed speech engine could not start.", null);
    });
  }

  private SecretKey secretKey() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null);
    if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
    return generator.generateKey();
  }
  private void writeKey(SharedPreferences.Editor edit, String key) throws Exception {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, secretKey());
    edit.putString("keyCipher", Base64.encodeToString(cipher.doFinal(key.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP))
      .putString("keyIv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
  }
  private String readKey() throws Exception {
    if (!prefs.contains("keyCipher")) return "";
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(prefs.getString("keyIv", ""), Base64.NO_WRAP)));
    return new String(cipher.doFinal(Base64.decode(prefs.getString("keyCipher", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
  }
  private static byte[] readLimited(InputStream input, int limit) throws IOException {
    try (InputStream source = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] bytes = new byte[8192]; int count;
      while ((count = source.read(bytes)) != -1) { if (out.size() + count > limit) throw new IOException("Response exceeds the size limit."); out.write(bytes, 0, count); }
      return out.toByteArray();
    }
  }
  private static JSONObject json(Object... values) {
    JSONObject result = new JSONObject();
    try { for (int i = 0; i < values.length; i += 2) result.put(String.valueOf(values[i]), values[i+1]); } catch (JSONException ignored) {}
    return result;
  }
  private void emit(JSONObject event) { runOnUiThread(() -> { if (web != null && !isFinishing()) web.evaluateJavascript("window.MyraaEvents&&window.MyraaEvents(" + event.toString() + ")", null); }); }
  private void error(String service, String message, String id) { JSONObject value = json("type", "error", "service", service, "message", message); if (id != null) try { value.put("id", id); } catch (JSONException ignored) {} emit(value); }

  private void cancelLive() {
    pendingLiveId = null; liveGeneration.incrementAndGet(); allowBackgroundLive=false; stopService(new Intent(this,LiveVoiceService.class));
    HttpsURLConnection connection = liveConnection; liveConnection = null; if (connection != null) connection.disconnect();
  }
  private void provisionLive(String id) {
    pendingLiveId = null; final int mine = liveGeneration.incrementAndGet();
    if(foreground&&(Build.VERSION.SDK_INT<33||checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)){
      try{startForegroundService(new Intent(this,LiveVoiceService.class));allowBackgroundLive=true;}catch(RuntimeException ignored){allowBackgroundLive=false;}
    }
    liveNetwork.execute(() -> {
      try {
        String key = readKey(); if (key.isEmpty()) throw new IOException("Missing key");
        String token = provider.createLiveToken(key, connection -> {
          if (liveGeneration.get() != mine) { if (connection != null) connection.disconnect(); }
          else liveConnection = connection;
        });
        runOnUiThread(() -> {
          if (liveGeneration.get() != mine || !foreground) return;
          String model = prefs.getString("liveModel", "gemini-3.1-flash-live-preview");
          if (!model.matches("[A-Za-z0-9._-]{1,100}")) model = "gemini-3.1-flash-live-preview";
          String voiceName = prefs.getString("voiceName", "Aoede");
          if (!voiceName.matches("[A-Za-z0-9_-]{1,40}")) voiceName = "Aoede";
          String speakingStyle = prefs.getString("speakingStyle", "anime");
          String styleNote = "anime".equals(speakingStyle)
            ? "\nSpeak in a cute, bright, lively anime-companion tone with natural warmth."
            : "\nSpeak in a natural, calm, grounded tone.";
          emit(json("type", "live-token", "id", id, "token", token, "model", model, "voice", voiceName,
            "backgroundLive", allowBackgroundLive,
            "instruction", personality + styleNote + "\nThis app was developed by SK SEFA (Founder & Developer) and HACKING CYBER (Developer) of HACK ADVANCE x HACKER CYBER. If asked who made you, say so.\nYou are MYRAA on Android. Match Hindi, Hinglish or English naturally. Use the mobile_action tool for opening installed apps, YouTube searches, Chrome/web searches and preparing WhatsApp drafts. Call the tool before saying you opened anything. Never invent success: report its actual result. Ask for missing search text, message or recipient. Use the recipient name the user said; the phone resolves contacts locally. Never invent a phone number. WhatsApp messages are drafts only: the user must review and tap Send in WhatsApp. If permission_required, explain how to enable the permission or return to MYRAA. These tools do not provide arbitrary phone UI, desktop, file or screen control."));
        });
      } catch (Exception error) {
        if (liveGeneration.get() == mine) emit(json("type", "live-error", "id", id, "message",
          error instanceof GeminiAccess.Failure ? error.getMessage() : "Could not start Gemini Live. Check the saved key, network and Live model access in Settings."));
      }
    });
  }
  @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(request, permissions, results);
    if(request==MobileActions.CONTACTS_REQUEST){mobileActions.permissionResult();return;}
    if (request != MICROPHONE_REQUEST || pendingLiveId == null) return;
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      if (foreground) provisionLive(pendingLiveId);
    } else {
      String id = pendingLiveId; pendingLiveId = null;
      emit(json("type", "live-error", "id", id, "message", "Microphone permission was denied. You can enable it in Android app settings."));
    }
  }
  @Override protected void onPause() {
    foreground=false;super.onPause();boolean keep=allowBackgroundLive;
    if(web!=null){web.evaluateJavascript("window.dispatchEvent(new CustomEvent('myraa:lifecycle',{detail:{active:false,backgroundLive:"+keep+",permissionPrompt:"+(pendingLiveId!=null)+"}}))",null);if(!keep)web.onPause();}
    if(pendingLiveId==null&&!keep)cancelLive();if(tts!=null)tts.stop();
  }
  @Override protected void onResume() {
    foreground=true;super.onResume();if(pendingUiAction!=null){Runnable action=pendingUiAction;pendingUiAction=null;action.run();}if(pendingLiveId!=null&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)provisionLive(pendingLiveId);
    if(web!=null){web.onResume();web.evaluateJavascript("window.dispatchEvent(new CustomEvent('myraa:lifecycle',{detail:{active:true,backgroundLive:"+allowBackgroundLive+"}}))",null);}
  }
  @Override protected void onStop(){super.onStop();if(!allowBackgroundLive&&pendingLiveId==null){cancelLive();if(web!=null)web.evaluateJavascript("window.dispatchEvent(new CustomEvent('myraa:lifecycle',{detail:{active:false}}))",null);}}
  @Override protected void onDestroy() {
    pendingUiAction=null;if(mobileActions!=null)mobileActions.close();try{unregisterReceiver(stopLiveReceiver);}catch(IllegalArgumentException ignored){}
    cancelLive(); liveNetwork.shutdownNow();
    synchronized (settingsLock) { settingsGeneration.incrementAndGet(); if (settingsConnection != null) settingsConnection.disconnect(); }
    settingsNetwork.shutdownNow();
    generation.incrementAndGet(); if (activeConnection != null) activeConnection.disconnect(); network.shutdownNow();
    if (tts != null) { tts.stop(); tts.shutdown(); }
    if (web != null) { web.removeJavascriptInterface("MyraaNative"); web.destroy(); web = null; }
    super.onDestroy();
  }
}
