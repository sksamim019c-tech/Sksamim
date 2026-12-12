package com.myraa.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Environment;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/**
 * Live verified Place/Restaurant/Map & YouTube Data v3 search helper using user API keys
 * stored encrypted in KeyVault, with clean honest fallbacks and missing-key diagnostics.
 */
public final class PlaceAndMediaSearch {
  public static final class PlaceResult {
    public final String name;
    public final String area;
    public final double rating;
    public final int reviewCount;
    public final boolean openKnown;
    public final boolean openNow;
    public final String reason;
    public final String mapsUrl;
    public final String provider;

    public PlaceResult(
        String name,
        String area,
        double rating,
        int reviewCount,
        boolean openKnown,
        boolean openNow,
        String reason,
        String mapsUrl,
        String provider) {
      this.name = name == null ? "" : name.trim();
      this.area = area == null ? "" : area.trim();
      this.rating = rating;
      this.reviewCount = reviewCount;
      this.openKnown = openKnown;
      this.openNow = openNow;
      this.reason = reason == null ? "" : reason.trim();
      this.mapsUrl = mapsUrl == null ? "" : mapsUrl.trim();
      this.provider = provider == null ? "" : provider.trim();
    }
  }

  public static final class PlaceSearchOutcome {
    public final List<PlaceResult> places;
    public final String missingKeyService;
    public final String note;

    public PlaceSearchOutcome(List<PlaceResult> places, String missingKeyService, String note) {
      this.places = places == null ? Collections.<PlaceResult>emptyList() : places;
      this.missingKeyService = missingKeyService == null ? "" : missingKeyService;
      this.note = note == null ? "" : note;
    }
  }

  public static final class VideoSearchOutcome {
    public final boolean isDirectVideo;
    public final File localMp4File;
    public final String youtubeUrl;
    public final String title;
    public final String source;
    public final String clipPageUrl;
    public final String missingKeyNote;
    public final String dedupItemKey;

    public VideoSearchOutcome(
        boolean isDirectVideo,
        File localMp4File,
        String youtubeUrl,
        String title,
        String source,
        String clipPageUrl,
        String missingKeyNote,
        String dedupItemKey) {
      this.isDirectVideo = isDirectVideo;
      this.localMp4File = localMp4File;
      this.youtubeUrl = youtubeUrl == null ? "" : youtubeUrl.trim();
      this.title = title == null ? "" : title.trim();
      this.source = source == null ? "" : source.trim();
      this.clipPageUrl = clipPageUrl == null ? "" : clipPageUrl.trim();
      this.missingKeyNote = missingKeyNote == null ? "" : missingKeyNote.trim();
      this.dedupItemKey = dedupItemKey == null ? "" : dedupItemKey.trim();
    }

    public String formatLogNote() {
      StringBuilder sb = new StringBuilder();
      if (!title.isEmpty() || !source.isEmpty()) {
        sb.append("Video sent: ").append(title.isEmpty() ? "clip" : title).append(", ").append(source.isEmpty() ? "YouTube" : source);
      }
      if (!missingKeyNote.isEmpty()) {
        if (sb.length() > 0) sb.append(" · ");
        sb.append(missingKeyNote);
      }
      return sb.toString();
    }
  }

  private static final String KEY_SENT_VIDEOS_JSON = "wa_sent_videos_v1";
  private static final long VIDEO_DEDUPE_TTL_MS = 30L * 24L * 60L * 60L * 1000L;
  private static final long MAX_WHATSAPP_MP4_BYTES = 16L * 1024L * 1024L;
  private static final int MAX_CLIP_DURATION_SEC = 60;
  private static final Object VIDEO_DEDUPE_LOCK = new Object();

  private PlaceAndMediaSearch() {}

  public static boolean wantsMultiplePlaceOptions(String text) {
    if (text == null) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(options|choices|list|top\\s*\\d|best\\s*\\d|2\\s*-?\\s*3|three|couple\\s+of|some\\s+(?:good\\s+)?(?:places|restaurants|cafes|hotels)|kuch|koekta|koyekta)\\b.*");
  }

  public static PlaceSearchOutcome searchVerifiedPlaces(SharedPreferences prefs, String rawQuery) {
    long deadlineMs = System.currentTimeMillis() + 7800L;
    String query = cleanPlaceSearchQuery(rawQuery);
    if (query.isEmpty()) query = "good restaurant";
    int desiredCount = wantsMultiplePlaceOptions(rawQuery) ? 3 : 1;

    String missingNote = "";
    String placesKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_GOOGLE_PLACES);
    if (!placesKey.isEmpty()) {
      List<PlaceResult> googlePlaces = queryGooglePlaces(placesKey, query, deadlineMs);
      if (!googlePlaces.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GOOGLE_PLACES, false);
        return new PlaceSearchOutcome(rankAndLimitPlaces(googlePlaces, desiredCount), "", "");
      }
    } else {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GOOGLE_PLACES, true);
      missingNote = "key missing: " + KeyVault.SERVICE_GOOGLE_PLACES;
    }

    String fsqKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_FOURSQUARE);
    if (!fsqKey.isEmpty() && System.currentTimeMillis() < deadlineMs) {
      List<PlaceResult> fsqPlaces = queryFoursquarePlaces(fsqKey, query, deadlineMs);
      if (!fsqPlaces.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_FOURSQUARE, false);
        return new PlaceSearchOutcome(rankAndLimitPlaces(fsqPlaces, desiredCount), missingNote.isEmpty() ? "" : KeyVault.SERVICE_GOOGLE_PLACES, missingNote);
      }
    } else if (fsqKey.isEmpty()) {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_FOURSQUARE, true);
      if (missingNote.isEmpty()) missingNote = "key missing: " + KeyVault.SERVICE_FOURSQUARE;
    }

    // Real open-data fallback: OpenStreetMap Nominatim returns real existing venues & verified coordinates for Google Maps links.
    if (System.currentTimeMillis() < deadlineMs + 1500L) {
      List<PlaceResult> osmPlaces = queryNominatimPlaces(query);
      if (!osmPlaces.isEmpty()) {
        return new PlaceSearchOutcome(
          rankAndLimitPlaces(osmPlaces, desiredCount),
          placesKey.isEmpty() ? KeyVault.SERVICE_GOOGLE_PLACES : "",
          missingNote
        );
      }
    }

    return new PlaceSearchOutcome(
      Collections.<PlaceResult>emptyList(),
      placesKey.isEmpty() ? KeyVault.SERVICE_GOOGLE_PLACES : (fsqKey.isEmpty() ? KeyVault.SERVICE_FOURSQUARE : ""),
      missingNote
    );
  }

  public static AutoReplyBrain.VerifiedYouTubeResult searchYouTubeWithOptionalApi(SharedPreferences prefs, String rawQuery) {
    String query = (rawQuery == null || rawQuery.trim().isEmpty()) ? "trending comedy video" : rawQuery.trim();
    String ytKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_YOUTUBE_DATA);
    if (!ytKey.isEmpty()) {
      AutoReplyBrain.VerifiedYouTubeResult apiRes = queryYouTubeDataApiV3(ytKey, query);
      if (apiRes != null && apiRes.verified) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_YOUTUBE_DATA, false);
        return apiRes;
      }
    } else {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_YOUTUBE_DATA, true);
    }
    return AutoReplyBrain.searchYouTubeVerified(query);
  }

  public static boolean isDirectFunnyClipRequest(String smartIntent, String query, String rawText) {
    if ("song".equals(smartIntent)) return false;
    String combined = ((query == null ? "" : query) + " " + (rawText == null ? "" : rawText)).toLowerCase(Locale.ROOT);
    if (combined.matches(".*\\b(song|songs|gaana|gana|music|lyrics|trailer|teaser|scene|movie|film|tutorial|course|lecture|lesson|guide|how\\s+to|episode|full\\s+video|documentary|podcast|interview|highlights|news|review|recipe|youtube|yt\\s+link)\\b.*")) {
      return false;
    }
    return combined.matches(".*\\b(funny|comedy|meme|memes|gif|gifs|laugh|lol|haha|joke|jokes|prank|fail|cute|cat|dog|reaction|clip|clips|short|reel|reels|mazedaar|hasi|hasane|moja|mojar)\\b.*")
      || combined.matches(".*(?:send|bhejo|bhej|pathao|show|give)\\s+(?:me\\s+)?(?:a\\s+)?(?:video|clip|ek\\s+video|ekta\\s+video).*");
  }

  public static VideoSearchOutcome resolveVideoForReply(
      Context context,
      SharedPreferences prefs,
      String recipientRaw,
      String smartIntent,
      String queryRaw,
      String rawIncoming) {
    long deadlineMs = System.currentTimeMillis() + 4500L;
    cleanupStaleCachedVideos(context);
    String query = (queryRaw == null || queryRaw.trim().isEmpty()) ? "funny meme clip" : queryRaw.trim();
    String recipientNorm = AutoReplyBrain.extractNormalizedPhoneLast10(recipientRaw);
    if (recipientNorm.isEmpty()) recipientNorm = recipientRaw == null ? "" : recipientRaw.trim().toLowerCase(Locale.ROOT);
    StringBuilder missingNotes = new StringBuilder();

    boolean wantDirectClip = context != null && isDirectFunnyClipRequest(smartIntent, query, rawIncoming);
    if (wantDirectClip) {
      // 1. User-curated Movies/DarkMask Videos folder (never read non-DarkMask gallery folders).
      VideoSearchOutcome localMatch = searchLocalDarkMaskVideoFolder(context, prefs, recipientNorm, query);
      if (localMatch != null) {
        markVideoSentForRecipient(prefs, recipientNorm, localMatch.dedupItemKey);
        return localMatch;
      }

      // 2. GIPHY MP4 clip.
      String giphyKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_GIPHY);
      if (!giphyKey.isEmpty() && System.currentTimeMillis() < deadlineMs) {
        VideoSearchOutcome giphyRes = queryGiphyMp4Clip(context, prefs, recipientNorm, giphyKey, query);
        if (giphyRes != null) {
          KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GIPHY, false);
          markVideoSentForRecipient(prefs, recipientNorm, giphyRes.dedupItemKey);
          return giphyRes;
        }
      } else if (giphyKey.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GIPHY, true);
        appendNote(missingNotes, "key missing: " + KeyVault.SERVICE_GIPHY);
      }

      // 3. Tenor MP4 clip.
      String tenorKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_TENOR);
      if (!tenorKey.isEmpty() && System.currentTimeMillis() < deadlineMs) {
        VideoSearchOutcome tenorRes = queryTenorMp4Clip(context, prefs, recipientNorm, tenorKey, query);
        if (tenorRes != null) {
          KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_TENOR, false);
          markVideoSentForRecipient(prefs, recipientNorm, tenorRes.dedupItemKey);
          return tenorRes;
        }
      } else if (tenorKey.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_TENOR, true);
        appendNote(missingNotes, "key missing: " + KeyVault.SERVICE_TENOR);
      }

      // 4. Pexels Video MP4 (<= 60s, <= 16MB).
      String pexelsKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_PEXELS);
      if (!pexelsKey.isEmpty() && System.currentTimeMillis() < deadlineMs) {
        VideoSearchOutcome pexelsRes = queryPexelsMp4Clip(context, prefs, recipientNorm, pexelsKey, query);
        if (pexelsRes != null) {
          KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_PEXELS, false);
          markVideoSentForRecipient(prefs, recipientNorm, pexelsRes.dedupItemKey);
          return pexelsRes;
        }
      }

      // 5. Pixabay Video MP4 (safeSearch, <= 60s, <= 16MB).
      String pixabayKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_PIXABAY);
      if (!pixabayKey.isEmpty() && System.currentTimeMillis() < deadlineMs) {
        VideoSearchOutcome pixabayRes = queryPixabayMp4Clip(context, prefs, recipientNorm, pixabayKey, query);
        if (pixabayRes != null) {
          KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_PIXABAY, false);
          markVideoSentForRecipient(prefs, recipientNorm, pixabayRes.dedupItemKey);
          return pixabayRes;
        }
      }
    }

    // YouTube Data API v3 (safeSearch=strict) link + title ONLY (never rip/download YouTube videos).
    String ytKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_YOUTUBE_DATA);
    AutoReplyBrain.VerifiedYouTubeResult yt = null;
    if (!ytKey.isEmpty()) {
      yt = queryYouTubeDataApiV3Unseen(prefs, recipientNorm, ytKey, query);
      if (yt != null && yt.verified) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_YOUTUBE_DATA, false);
      }
    } else {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_YOUTUBE_DATA, true);
      if (!wantDirectClip) {
        appendNote(missingNotes, "key missing: " + KeyVault.SERVICE_YOUTUBE_DATA);
      }
    }
    if (yt == null || !yt.verified) {
      yt = AutoReplyBrain.searchYouTubeVerified(query);
    }
    if (yt != null && yt.verified) {
      markVideoSentForRecipient(prefs, recipientNorm, yt.url);
    }
    String title = yt != null && !yt.title.isEmpty() ? yt.title : query;
    String url = yt != null ? yt.url : ("https://www.youtube.com/results?search_query=" + urlEncode(query));
    return new VideoSearchOutcome(
      false,
      null,
      url,
      title,
      yt != null && yt.verified ? "YouTube" : "YouTube search",
      url,
      missingNotes.toString(),
      url
    );
  }

  private static void appendNote(StringBuilder sb, String note) {
    if (note == null || note.trim().isEmpty()) return;
    if (sb.length() > 0) sb.append(" · ");
    sb.append(note.trim());
  }

  private static void cleanupStaleCachedVideos(Context context) {
    if (context == null) return;
    try {
      File dir = MediaShareProvider.getVideoCacheDir(context);
      File[] files = dir.listFiles();
      if (files == null) return;
      long cutoff = System.currentTimeMillis() - 10L * 60L * 1000L;
      for (int i = 0; i < files.length; i++) {
        File f = files[i];
        if (f != null && f.isFile() && f.lastModified() < cutoff) {
          f.delete();
        }
      }
    } catch (Exception ignored) {}
  }

  public static File getDarkMaskVideosDirectory() {
    File moviesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
    File dmDir = new File(moviesDir, "DarkMask Videos");
    if (!dmDir.exists()) {
      dmDir.mkdirs();
    }
    return dmDir;
  }

  private static VideoSearchOutcome searchLocalDarkMaskVideoFolder(
      Context context,
      SharedPreferences prefs,
      String recipientNorm,
      String query) {
    try {
      File dmDir = getDarkMaskVideosDirectory();
      File[] files = dmDir.listFiles();
      if (files == null || files.length == 0) return null;
      String[] qTokens = query.toLowerCase(Locale.ROOT).split("[^a-z0-9]+");
      File bestUnseen = null;
      int bestScore = -1;
      for (int i = 0; i < files.length; i++) {
        File f = files[i];
        if (f == null || !f.isFile() || f.length() <= 0L || f.length() > MAX_WHATSAPP_MP4_BYTES) continue;
        String lowerName = f.getName().toLowerCase(Locale.ROOT);
        if (!lowerName.endsWith(".mp4")) continue;
        String dedupId = "local:" + f.getName().toLowerCase(Locale.ROOT);
        if (wasVideoSentRecently(prefs, recipientNorm, dedupId)) continue;
        int score = 1;
        for (int t = 0; t < qTokens.length; t++) {
          String tok = qTokens[t];
          if (tok.length() >= 3 && lowerName.contains(tok)) score += 10;
        }
        if (score > bestScore) {
          bestScore = score;
          bestUnseen = f;
        }
      }
      if (bestUnseen == null) return null;
      File out = new File(MediaShareProvider.getVideoCacheDir(context), "dm_" + System.currentTimeMillis() + ".mp4");
      try (FileInputStream fis = new FileInputStream(bestUnseen); FileOutputStream fos = new FileOutputStream(out)) {
        byte[] buf = new byte[16384];
        int n;
        while ((n = fis.read(buf)) != -1) {
          fos.write(buf, 0, n);
        }
      }
      if (!out.exists() || out.length() == 0L) return null;
      String cleanTitle = bestUnseen.getName().replaceAll("(?i)\\.mp4$", "").replace('_', ' ').trim();
      return new VideoSearchOutcome(
        true,
        out,
        "",
        cleanTitle.isEmpty() ? "DarkMask clip" : cleanTitle,
        "Movies/DarkMask Videos",
        "",
        "",
        "local:" + bestUnseen.getName().toLowerCase(Locale.ROOT)
      );
    } catch (Exception ignored) {
      return null;
    }
  }

  private static VideoSearchOutcome queryGiphyMp4Clip(
      Context context,
      SharedPreferences prefs,
      String recipientNorm,
      String apiKey,
      String query) {
    HttpsURLConnection conn = null;
    try {
      String cleanQ = cleanVideoSearchQuery(query);
      String endpoint = cleanQ.isEmpty()
        ? ("https://api.giphy.com/v1/gifs/trending?api_key=" + urlEncode(apiKey) + "&limit=10&rating=pg")
        : ("https://api.giphy.com/v1/gifs/search?api_key=" + urlEncode(apiKey) + "&q=" + urlEncode(cleanQ) + "&limit=10&rating=pg&lang=en");
      URL url = new URL(endpoint);
      conn = (HttpsURLConnection) url.openConnection();
      conn.setConnectTimeout(1500);
      conn.setReadTimeout(2200);
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
      JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
      JSONArray data = root.optJSONArray("data");
      if (data == null) return null;
      for (int i = 0; i < data.length(); i++) {
        JSONObject item = data.optJSONObject(i);
        if (item == null) continue;
        String id = item.optString("id", "").trim();
        String dedupId = id.isEmpty() ? item.optString("url", "") : ("giphy:" + id);
        if (!dedupId.isEmpty() && wasVideoSentRecently(prefs, recipientNorm, dedupId)) continue;
        JSONObject images = item.optJSONObject("images");
        if (images == null) continue;
        JSONObject variant = images.optJSONObject("original");
        if (variant == null || variant.optString("mp4", "").trim().isEmpty()) {
          variant = images.optJSONObject("downsized_small");
        }
        if (variant == null) continue;
        String mp4Url = variant.optString("mp4", "").trim();
        long mp4Size = variant.optLong("mp4_size", 0L);
        if (mp4Url.isEmpty() || mp4Size > MAX_WHATSAPP_MP4_BYTES) continue;
        File downloaded = downloadMp4ToCache(context, mp4Url, "giphy_" + (id.isEmpty() ? String.valueOf(i) : id));
        if (downloaded != null) {
          String title = item.optString("title", "").trim();
          String pageUrl = item.optString("url", "").trim();
          return new VideoSearchOutcome(true, downloaded, pageUrl, title.isEmpty() ? query : title, "GIPHY", pageUrl, "", dedupId);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private static VideoSearchOutcome queryTenorMp4Clip(
      Context context,
      SharedPreferences prefs,
      String recipientNorm,
      String apiKey,
      String query) {
    HttpsURLConnection conn = null;
    try {
      String cleanQ = cleanVideoSearchQuery(query);
      if (cleanQ.isEmpty()) cleanQ = "funny comedy";
      URL url = new URL(
        "https://tenor.googleapis.com/v2/search?q=" + urlEncode(cleanQ)
          + "&key=" + urlEncode(apiKey)
          + "&limit=10&contentfilter=high&media_filter=mp4");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setConnectTimeout(1500);
      conn.setReadTimeout(2200);
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
      JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
      JSONArray results = root.optJSONArray("results");
      if (results == null) return null;
      for (int i = 0; i < results.length(); i++) {
        JSONObject item = results.optJSONObject(i);
        if (item == null) continue;
        String id = item.optString("id", "").trim();
        String dedupId = id.isEmpty() ? item.optString("itemurl", "") : ("tenor:" + id);
        if (!dedupId.isEmpty() && wasVideoSentRecently(prefs, recipientNorm, dedupId)) continue;
        JSONObject media = item.optJSONObject("media_formats");
        if (media == null) continue;
        JSONObject mp4Obj = media.optJSONObject("mp4");
        if (mp4Obj == null || mp4Obj.optString("url", "").trim().isEmpty()) {
          mp4Obj = media.optJSONObject("nanomp4");
        }
        if (mp4Obj == null) continue;
        String mp4Url = mp4Obj.optString("url", "").trim();
        long size = mp4Obj.optLong("size", 0L);
        if (mp4Url.isEmpty() || size > MAX_WHATSAPP_MP4_BYTES) continue;
        File downloaded = downloadMp4ToCache(context, mp4Url, "tenor_" + (id.isEmpty() ? String.valueOf(i) : id));
        if (downloaded != null) {
          String title = item.optString("content_description", "").trim();
          String pageUrl = item.optString("itemurl", "").trim();
          return new VideoSearchOutcome(true, downloaded, pageUrl, title.isEmpty() ? query : title, "Tenor", pageUrl, "", dedupId);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private static VideoSearchOutcome queryPexelsMp4Clip(
      Context context,
      SharedPreferences prefs,
      String recipientNorm,
      String apiKey,
      String query) {
    HttpsURLConnection conn = null;
    try {
      String cleanQ = cleanVideoSearchQuery(query);
      if (cleanQ.isEmpty()) cleanQ = "funny laugh";
      URL url = new URL("https://api.pexels.com/videos/search?query=" + urlEncode(cleanQ) + "&per_page=8");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setConnectTimeout(1500);
      conn.setReadTimeout(2200);
      conn.setRequestProperty("Authorization", apiKey);
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
      JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
      JSONArray videos = root.optJSONArray("videos");
      if (videos == null) return null;
      for (int i = 0; i < videos.length(); i++) {
        JSONObject vid = videos.optJSONObject(i);
        if (vid == null) continue;
        int dur = vid.optInt("duration", 0);
        if (dur > MAX_CLIP_DURATION_SEC) continue;
        String id = String.valueOf(vid.optLong("id", i));
        String dedupId = "pexels:" + id;
        if (wasVideoSentRecently(prefs, recipientNorm, dedupId)) continue;
        JSONArray files = vid.optJSONArray("video_files");
        if (files == null) continue;
        String chosenUrl = "";
        int bestWidth = 0;
        for (int f = 0; f < files.length(); f++) {
          JSONObject vf = files.optJSONObject(f);
          if (vf == null) continue;
          if (!"video/mp4".equalsIgnoreCase(vf.optString("file_type", ""))) continue;
          int w = vf.optInt("width", 0);
          String link = vf.optString("link", "").trim();
          if (link.isEmpty()) continue;
          if (chosenUrl.isEmpty() || (w >= 360 && w <= 720 && (bestWidth > 720 || w > bestWidth))) {
            chosenUrl = link;
            bestWidth = w;
          }
        }
        if (chosenUrl.isEmpty()) continue;
        File downloaded = downloadMp4ToCache(context, chosenUrl, "pexels_" + id);
        if (downloaded != null) {
          String pageUrl = vid.optString("url", "").trim();
          return new VideoSearchOutcome(true, downloaded, pageUrl, cleanQ + " clip", "Pexels", pageUrl, "", dedupId);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private static VideoSearchOutcome queryPixabayMp4Clip(
      Context context,
      SharedPreferences prefs,
      String recipientNorm,
      String apiKey,
      String query) {
    HttpsURLConnection conn = null;
    try {
      String cleanQ = cleanVideoSearchQuery(query);
      if (cleanQ.isEmpty()) cleanQ = "funny comedy";
      URL url = new URL("https://pixabay.com/api/videos/?key=" + urlEncode(apiKey) + "&q=" + urlEncode(cleanQ) + "&safesearch=true&per_page=8");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setConnectTimeout(1500);
      conn.setReadTimeout(2200);
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
      JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
      JSONArray hits = root.optJSONArray("hits");
      if (hits == null) return null;
      for (int i = 0; i < hits.length(); i++) {
        JSONObject hit = hits.optJSONObject(i);
        if (hit == null) continue;
        int dur = hit.optInt("duration", 0);
        if (dur > MAX_CLIP_DURATION_SEC) continue;
        String id = String.valueOf(hit.optLong("id", i));
        String dedupId = "pixabay:" + id;
        if (wasVideoSentRecently(prefs, recipientNorm, dedupId)) continue;
        JSONObject videos = hit.optJSONObject("videos");
        if (videos == null) continue;
        JSONObject variant = videos.optJSONObject("medium");
        if (variant == null || variant.optString("url", "").trim().isEmpty() || variant.optLong("size", 0L) > MAX_WHATSAPP_MP4_BYTES) {
          variant = videos.optJSONObject("small");
        }
        if (variant == null) continue;
        String mp4Url = variant.optString("url", "").trim();
        long size = variant.optLong("size", 0L);
        if (mp4Url.isEmpty() || size > MAX_WHATSAPP_MP4_BYTES) continue;
        File downloaded = downloadMp4ToCache(context, mp4Url, "pixabay_" + id);
        if (downloaded != null) {
          String title = hit.optString("tags", cleanQ).trim();
          String pageUrl = hit.optString("pageURL", "").trim();
          return new VideoSearchOutcome(true, downloaded, pageUrl, title.isEmpty() ? cleanQ : title, "Pixabay", pageUrl, "", dedupId);
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private static File downloadMp4ToCache(Context context, String mp4Url, String prefix) {
    if (context == null || mp4Url == null || !mp4Url.startsWith("https://")) return null;
    HttpsURLConnection conn = null;
    try {
      URL url = new URL(mp4Url);
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(3400);
      int status = conn.getResponseCode();
      if (status < 200 || status >= 300) return null;
      long contentLen = conn.getContentLengthLong();
      if (contentLen > MAX_WHATSAPP_MP4_BYTES) return null;
      File out = new File(MediaShareProvider.getVideoCacheDir(context),
        prefix.replaceAll("[^a-zA-Z0-9_-]", "_") + "_" + (System.currentTimeMillis() % 100000L) + ".mp4");
      try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
        byte[] buf = new byte[16384];
        long total = 0L;
        int n;
        while ((n = is.read(buf)) != -1) {
          total += n;
          if (total > MAX_WHATSAPP_MP4_BYTES) {
            fos.close();
            out.delete();
            return null;
          }
          fos.write(buf, 0, n);
        }
      }
      if (!out.exists() || out.length() < 1024L) {
        if (out.exists()) out.delete();
        return null;
      }
      return out;
    } catch (Exception ignored) {
      return null;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private static String cleanVideoSearchQuery(String text) {
    if (text == null) return "";
    return text.trim()
      .replaceAll("(?i)\\b(please|pls|plz|bhai|yaar|bro|dost|ekta|ek|send|bhejo|bhej|bhej\\s+do|pathao|dao|de\\s+do|share|video|clip|clips|status|reel)\\b", " ")
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
  }

  private static boolean wasVideoSentRecently(SharedPreferences prefs, String recipientNorm, String itemKey) {
    if (prefs == null || recipientNorm == null || recipientNorm.isEmpty() || itemKey == null || itemKey.isEmpty()) return false;
    long now = System.currentTimeMillis();
    synchronized (VIDEO_DEDUPE_LOCK) {
      try {
        String raw = prefs.getString(KEY_SENT_VIDEOS_JSON, "{}");
        JSONObject obj = new JSONObject(raw == null || raw.isEmpty() ? "{}" : raw);
        long ts = obj.optLong(recipientNorm + "|" + itemKey, 0L);
        return ts > 0L && (now - ts) < VIDEO_DEDUPE_TTL_MS;
      } catch (Exception ignored) {
        return false;
      }
    }
  }

  public static void markVideoSentForRecipient(SharedPreferences prefs, String recipientNorm, String itemKey) {
    if (prefs == null || recipientNorm == null || recipientNorm.isEmpty() || itemKey == null || itemKey.isEmpty()) return;
    long now = System.currentTimeMillis();
    synchronized (VIDEO_DEDUPE_LOCK) {
      try {
        String raw = prefs.getString(KEY_SENT_VIDEOS_JSON, "{}");
        JSONObject obj = new JSONObject(raw == null || raw.isEmpty() ? "{}" : raw);
        JSONObject pruned = new JSONObject();
        Iterator<String> keys = obj.keys();
        int count = 0;
        while (keys.hasNext() && count < 290) {
          String k = keys.next();
          long ts = obj.optLong(k, 0L);
          if (ts > 0L && (now - ts) < VIDEO_DEDUPE_TTL_MS) {
            pruned.put(k, ts);
            count++;
          }
        }
        pruned.put(recipientNorm + "|" + itemKey, now);
        prefs.edit().putString(KEY_SENT_VIDEOS_JSON, pruned.toString()).apply();
      } catch (Exception ignored) {}
    }
  }

  private static AutoReplyBrain.VerifiedYouTubeResult queryYouTubeDataApiV3Unseen(
      SharedPreferences prefs,
      String recipientNorm,
      String apiKey,
      String query) {
    HttpsURLConnection conn = null;
    try {
      URL url = new URL(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=6&safeSearch=strict&q="
          + urlEncode(query)
          + "&key=" + urlEncode(apiKey)
      );
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2600);
      conn.setRequestProperty("Accept", "application/json");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
        JSONArray items = root.optJSONArray("items");
        if (items != null) {
          AutoReplyBrain.VerifiedYouTubeResult firstValid = null;
          for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            JSONObject idObj = item.optJSONObject("id");
            String videoId = idObj == null ? "" : idObj.optString("videoId", "").trim();
            if (videoId.length() != 11) continue;
            JSONObject snippet = item.optJSONObject("snippet");
            String title = snippet == null ? "" : snippet.optString("title", "").trim();
            String channel = snippet == null ? "" : snippet.optString("channelTitle", "").trim();
            String watchUrl = "https://www.youtube.com/watch?v=" + videoId;
            if (!title.isEmpty()) {
              AutoReplyBrain.VerifiedYouTubeResult candidate = new AutoReplyBrain.VerifiedYouTubeResult(true, watchUrl, title, channel);
              if (firstValid == null) firstValid = candidate;
              if (!wasVideoSentRecently(prefs, recipientNorm, watchUrl)) {
                return candidate;
              }
            }
          }
          return firstValid;
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  private static String cleanPlaceSearchQuery(String text) {
    if (text == null) return "";
    String cleaned = text.trim()
      .replaceAll("(?i)\\b(please|pls|plz|bhai|yaar|bro|dost|ekta|ek|mein|me|te|send|bhejo|bhej|bhej\\s+do|pathao|dao|de|de\\s+do|do|share|suggest|recommend|find|search|batao|bata|location|map|google\\s+maps?|link|links|url|chahiye|chai|near)\\b", " ")
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
    return cleaned.isEmpty() ? text.trim() : cleaned;
  }

  private static List<PlaceResult> queryGooglePlaces(String apiKey, String query, long deadlineMs) {
    List<PlaceResult> results = queryGooglePlacesNew(apiKey, query);
    if (!results.isEmpty() || System.currentTimeMillis() >= deadlineMs) return results;
    return queryGooglePlacesLegacy(apiKey, query);
  }

  private static List<PlaceResult> queryGooglePlacesNew(String apiKey, String query) {
    List<PlaceResult> out = new ArrayList<>();
    HttpsURLConnection conn = null;
    try {
      URL url = new URL("https://places.googleapis.com/v1/places:searchText");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2600);
      conn.setDoOutput(true);
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setRequestProperty("X-Goog-Api-Key", apiKey);
      conn.setRequestProperty("X-Goog-FieldMask",
        "places.displayName,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.googleMapsUri,places.currentOpeningHours.openNow,places.primaryTypeDisplayName");

      JSONObject body = new JSONObject()
        .put("textQuery", query)
        .put("maxResultCount", 6);
      try (OutputStream os = conn.getOutputStream()) {
        os.write(body.toString().getBytes(StandardCharsets.UTF_8));
      }
      int status = conn.getResponseCode();
      if (status >= 200 && status < 300) {
        JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
        JSONArray places = root.optJSONArray("places");
        if (places != null) {
          for (int i = 0; i < places.length(); i++) {
            JSONObject p = places.optJSONObject(i);
            if (p == null) continue;
            JSONObject disp = p.optJSONObject("displayName");
            String name = disp == null ? "" : disp.optString("text", "").trim();
            if (name.isEmpty()) continue;
            String area = p.optString("shortFormattedAddress", "").trim();
            if (area.isEmpty()) area = p.optString("formattedAddress", "").trim();
            double rating = p.optDouble("rating", 0.0);
            int reviews = p.optInt("userRatingCount", 0);
            JSONObject hours = p.optJSONObject("currentOpeningHours");
            boolean openKnown = hours != null && hours.has("openNow");
            boolean openNow = openKnown && hours.optBoolean("openNow", false);
            JSONObject typeObj = p.optJSONObject("primaryTypeDisplayName");
            String typeLabel = typeObj == null ? "" : typeObj.optString("text", "").trim();
            String mapsUrl = p.optString("googleMapsUri", "").trim();
            if (mapsUrl.isEmpty()) {
              mapsUrl = "https://www.google.com/maps/search/?api=1&query=" + urlEncode(name + (area.isEmpty() ? "" : ", " + area));
            }
            String reason = (openKnown && openNow ? "Open now" : (!typeLabel.isEmpty() ? typeLabel : "Popular well-reviewed spot"));
            if (!typeLabel.isEmpty() && openKnown && openNow) {
              reason = typeLabel + ", open now";
            }
            out.add(new PlaceResult(name, compactArea(area), rating, reviews, openKnown, openNow, reason, mapsUrl, "Google Places"));
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return out;
  }

  private static List<PlaceResult> queryGooglePlacesLegacy(String apiKey, String query) {
    List<PlaceResult> out = new ArrayList<>();
    HttpsURLConnection conn = null;
    try {
      URL url = new URL("https://maps.googleapis.com/maps/api/place/textsearch/json?query=" + urlEncode(query) + "&key=" + urlEncode(apiKey));
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2600);
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
        JSONArray results = root.optJSONArray("results");
        if (results != null) {
          for (int i = 0; i < Math.min(results.length(), 6); i++) {
            JSONObject p = results.optJSONObject(i);
            if (p == null) continue;
            String name = p.optString("name", "").trim();
            if (name.isEmpty()) continue;
            String area = p.optString("formatted_address", "").trim();
            double rating = p.optDouble("rating", 0.0);
            int reviews = p.optInt("user_ratings_total", 0);
            String placeId = p.optString("place_id", "").trim();
            JSONObject hours = p.optJSONObject("opening_hours");
            boolean openKnown = hours != null && hours.has("open_now");
            boolean openNow = openKnown && hours.optBoolean("open_now", false);
            String mapsUrl = !placeId.isEmpty()
              ? ("https://www.google.com/maps/search/?api=1&query=" + urlEncode(name) + "&query_place_id=" + urlEncode(placeId))
              : ("https://www.google.com/maps/search/?api=1&query=" + urlEncode(name + ", " + area));
            String reason = (openKnown && openNow) ? "Open now & well-rated" : "Top-rated match";
            out.add(new PlaceResult(name, compactArea(area), rating, reviews, openKnown, openNow, reason, mapsUrl, "Google Places"));
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return out;
  }

  private static List<PlaceResult> queryFoursquarePlaces(String apiKey, String query, long deadlineMs) {
    List<PlaceResult> out = new ArrayList<>();
    // Support current Foursquare Service API keys (places-api.foursquare.com + Bearer + version header)
    // as well as legacy v3 keys (api.foursquare.com/v3).
    out = queryFoursquareNew(apiKey, query);
    if (!out.isEmpty() || System.currentTimeMillis() >= deadlineMs) return out;
    return queryFoursquareLegacyV3(apiKey, query);
  }

  private static List<PlaceResult> queryFoursquareNew(String apiKey, String query) {
    List<PlaceResult> out = new ArrayList<>();
    HttpsURLConnection conn = null;
    try {
      URL url = new URL("https://places-api.foursquare.com/places/search?query=" + urlEncode(query) + "&limit=6");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2400);
      conn.setRequestProperty("Accept", "application/json");
      conn.setRequestProperty("Authorization", apiKey.startsWith("Bearer ") ? apiKey : ("Bearer " + apiKey));
      conn.setRequestProperty("X-Places-Api-Version", "2025-06-17");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        parseFoursquareResults(new JSONObject(readUpTo(conn.getInputStream(), 262144)), out);
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return out;
  }

  private static List<PlaceResult> queryFoursquareLegacyV3(String apiKey, String query) {
    List<PlaceResult> out = new ArrayList<>();
    HttpsURLConnection conn = null;
    try {
      URL url = new URL("https://api.foursquare.com/v3/places/search?query=" + urlEncode(query) + "&sort=RATING&limit=6&fields=name,location,rating,stats,categories,hours");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(1800);
      conn.setReadTimeout(2400);
      conn.setRequestProperty("Accept", "application/json");
      conn.setRequestProperty("Authorization", apiKey);
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        parseFoursquareResults(new JSONObject(readUpTo(conn.getInputStream(), 262144)), out);
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return out;
  }

  private static void parseFoursquareResults(JSONObject root, List<PlaceResult> out) {
    JSONArray results = root.optJSONArray("results");
    if (results == null) return;
    for (int i = 0; i < results.length(); i++) {
      JSONObject p = results.optJSONObject(i);
      if (p == null) continue;
      String name = p.optString("name", "").trim();
      if (name.isEmpty()) continue;
      JSONObject loc = p.optJSONObject("location");
      String area = loc != null ? loc.optString("formatted_address", "").trim() : "";
      if (area.isEmpty() && loc != null) {
        area = loc.optString("locality", "").trim();
      }
      double rawRating = p.optDouble("rating", 0.0);
      double rating = rawRating > 5.0 ? (rawRating / 2.0) : rawRating;
      JSONObject stats = p.optJSONObject("stats");
      int reviews = stats != null ? stats.optInt("total_ratings", 0) : 0;
      JSONArray cats = p.optJSONArray("categories");
      String catName = (cats != null && cats.length() > 0 && cats.optJSONObject(0) != null)
        ? cats.optJSONObject(0).optString("name", "").trim()
        : "Recommended place";
      JSONObject hours = p.optJSONObject("hours");
      boolean openKnown = hours != null && hours.has("open_now");
      boolean openNow = openKnown && hours.optBoolean("open_now", false);
      String mapsUrl = "https://www.google.com/maps/search/?api=1&query=" + urlEncode(name + (area.isEmpty() ? "" : ", " + area));
      out.add(new PlaceResult(name, compactArea(area), rating, reviews, openKnown, openNow, catName, mapsUrl, "Foursquare"));
    }
  }

  private static List<PlaceResult> queryNominatimPlaces(String query) {
    List<PlaceResult> out = new ArrayList<>();
    HttpsURLConnection conn = null;
    try {
      URL url = new URL("https://nominatim.openstreetmap.org/search?q=" + urlEncode(query) + "&format=json&addressdetails=1&limit=5");
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(2200);
      conn.setReadTimeout(3500);
      conn.setRequestProperty("User-Agent", "DarkMaskAI-Android/1.0");
      conn.setRequestProperty("Accept", "application/json");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONArray arr = new JSONArray(readUpTo(conn.getInputStream(), 131072));
        for (int i = 0; i < arr.length(); i++) {
          JSONObject item = arr.optJSONObject(i);
          if (item == null) continue;
          String displayName = item.optString("display_name", "").trim();
          String shortName = item.optString("name", "").trim();
          if (shortName.isEmpty() && !displayName.isEmpty()) {
            int comma = displayName.indexOf(',');
            shortName = comma > 0 ? displayName.substring(0, comma).trim() : displayName;
          }
          if (shortName.isEmpty()) continue;
          String type = item.optString("type", "").replace('_', ' ').trim();
          String area = compactArea(displayName);
          String mapsUrl = "https://www.google.com/maps/search/?api=1&query=" + urlEncode(shortName + (area.isEmpty() ? "" : ", " + area));
          String reason = type.isEmpty() ? "Listed on map in this area" : ("Real " + type + " spot in this area");
          out.add(new PlaceResult(shortName, area, 0.0, 0, false, false, reason, mapsUrl, "OpenStreetMap"));
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return out;
  }

  private static List<PlaceResult> rankAndLimitPlaces(List<PlaceResult> list, int limit) {
    List<PlaceResult> sorted = new ArrayList<>(list);
    Collections.sort(sorted, new Comparator<PlaceResult>() {
      @Override
      public int compare(PlaceResult a, PlaceResult b) {
        int scoreA = (a.openKnown && a.openNow ? 1500 : 0) + (int) Math.round(a.rating * 200.0) + Math.min(a.reviewCount, 500);
        int scoreB = (b.openKnown && b.openNow ? 1500 : 0) + (int) Math.round(b.rating * 200.0) + Math.min(b.reviewCount, 500);
        return Integer.compare(scoreB, scoreA);
      }
    });
    if (sorted.size() <= limit) return sorted;
    return sorted.subList(0, limit);
  }

  private static AutoReplyBrain.VerifiedYouTubeResult queryYouTubeDataApiV3(String apiKey, String query) {
    HttpsURLConnection conn = null;
    try {
      URL url = new URL(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&safeSearch=strict&q="
          + urlEncode(query)
          + "&key=" + urlEncode(apiKey)
      );
      conn = (HttpsURLConnection) url.openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("GET");
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(4000);
      conn.setRequestProperty("Accept", "application/json");
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        JSONObject root = new JSONObject(readUpTo(conn.getInputStream(), 262144));
        JSONArray items = root.optJSONArray("items");
        if (items != null) {
          for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            JSONObject idObj = item.optJSONObject("id");
            String videoId = idObj == null ? "" : idObj.optString("videoId", "").trim();
            if (videoId.length() != 11) continue;
            JSONObject snippet = item.optJSONObject("snippet");
            String title = snippet == null ? "" : snippet.optString("title", "").trim();
            String channel = snippet == null ? "" : snippet.optString("channelTitle", "").trim();
            String watchUrl = "https://www.youtube.com/watch?v=" + videoId;
            if (!title.isEmpty()) {
              return new AutoReplyBrain.VerifiedYouTubeResult(true, watchUrl, title, channel);
            }
          }
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  public static String buildPlaceContextBlock(PlaceSearchOutcome outcome, String userQuery) {
    if (outcome == null || outcome.places.isEmpty()) {
      String encoded = urlEncode(cleanPlaceSearchQuery(userQuery));
      return "\nPLACE SEARCH NOTE: No verified live rating data returned"
        + (outcome != null && !outcome.missingKeyService.isEmpty() ? " (optional API key missing: " + outcome.missingKeyService + ")" : "")
        + ".\nShare ONLY an honest Google Maps search link: https://www.google.com/maps/search/?api=1&query=" + encoded
        + " — NEVER invent any fake restaurant name, rating, or address.";
    }
    StringBuilder sb = new StringBuilder("\nVERIFIED REAL PLACES FOUND (DO NOT alter names, ratings, or Maps URLs):");
    for (int i = 0; i < outcome.places.size(); i++) {
      PlaceResult p = outcome.places.get(i);
      sb.append("\n").append(i + 1).append(". Name: ").append(p.name);
      if (!p.area.isEmpty()) sb.append(" | Area: ").append(p.area);
      if (p.rating > 0.0) {
        sb.append(" | Rating: ").append(String.format(Locale.US, "%.1f", p.rating));
        if (p.reviewCount > 0) sb.append(" (").append(p.reviewCount).append(" reviews)");
      }
      if (!p.reason.isEmpty()) sb.append(" | Note: ").append(p.reason);
      sb.append(" | Maps URL: ").append(p.mapsUrl);
    }
    sb.append("\nFormat cleanly as a natural WhatsApp message in the sender's language showing Name, Area, real Rating (only if listed above), 1-line reason, and the exact Google Maps link.");
    return sb.toString();
  }

  private static String compactArea(String raw) {
    if (raw == null) return "";
    String[] parts = raw.split(",");
    if (parts.length <= 2) return raw.trim();
    StringBuilder sb = new StringBuilder();
    for (int i = 1; i < Math.min(parts.length, 4); i++) {
      String seg = parts[i].trim();
      if (seg.isEmpty()) continue;
      if (sb.length() > 0) sb.append(", ");
      sb.append(seg);
    }
    return sb.length() > 0 ? sb.toString() : raw.trim();
  }

  private static String readSafeNamedSecret(SharedPreferences prefs, String service) {
    try {
      return KeyVault.readNamedSecret(prefs, service);
    } catch (Exception ignored) {
      return "";
    }
  }

  private static String urlEncode(String raw) {
    if (raw == null) return "";
    try {
      return URLEncoder.encode(raw.trim(), "UTF-8");
    } catch (Exception ignored) {
      return raw.trim().replace(" ", "+");
    }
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
    } catch (Exception ignored) {
      return "";
    }
  }
}
