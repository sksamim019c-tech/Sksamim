package com.myraa.mobile;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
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

  private PlaceAndMediaSearch() {}

  public static boolean wantsMultiplePlaceOptions(String text) {
    if (text == null) return false;
    String lower = text.toLowerCase(Locale.ROOT);
    return lower.matches(".*\\b(options|choices|list|top\\s*\\d|best\\s*\\d|2\\s*-?\\s*3|three|couple\\s+of|some\\s+(?:good\\s+)?(?:places|restaurants|cafes|hotels)|kuch|koekta|koyekta)\\b.*");
  }

  public static PlaceSearchOutcome searchVerifiedPlaces(SharedPreferences prefs, String rawQuery) {
    String query = cleanPlaceSearchQuery(rawQuery);
    if (query.isEmpty()) query = "good restaurant";
    int desiredCount = wantsMultiplePlaceOptions(rawQuery) ? 3 : 1;

    String missingNote = "";
    String placesKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_GOOGLE_PLACES);
    if (!placesKey.isEmpty()) {
      List<PlaceResult> googlePlaces = queryGooglePlaces(placesKey, query);
      if (!googlePlaces.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GOOGLE_PLACES, false);
        return new PlaceSearchOutcome(rankAndLimitPlaces(googlePlaces, desiredCount), "", "");
      }
    } else {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_GOOGLE_PLACES, true);
      missingNote = "key missing: " + KeyVault.SERVICE_GOOGLE_PLACES;
    }

    String fsqKey = readSafeNamedSecret(prefs, KeyVault.SERVICE_FOURSQUARE);
    if (!fsqKey.isEmpty()) {
      List<PlaceResult> fsqPlaces = queryFoursquarePlaces(fsqKey, query);
      if (!fsqPlaces.isEmpty()) {
        KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_FOURSQUARE, false);
        return new PlaceSearchOutcome(rankAndLimitPlaces(fsqPlaces, desiredCount), missingNote.isEmpty() ? "" : KeyVault.SERVICE_GOOGLE_PLACES, missingNote);
      }
    } else {
      KeyVault.setServiceNeeded(prefs, KeyVault.SERVICE_FOURSQUARE, true);
      if (missingNote.isEmpty()) missingNote = "key missing: " + KeyVault.SERVICE_FOURSQUARE;
    }

    // Real open-data fallback: OpenStreetMap Nominatim returns real existing venues & verified coordinates for Google Maps links.
    List<PlaceResult> osmPlaces = queryNominatimPlaces(query);
    if (!osmPlaces.isEmpty()) {
      return new PlaceSearchOutcome(
        rankAndLimitPlaces(osmPlaces, desiredCount),
        placesKey.isEmpty() ? KeyVault.SERVICE_GOOGLE_PLACES : "",
        missingNote
      );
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

  private static String cleanPlaceSearchQuery(String text) {
    if (text == null) return "";
    String cleaned = text.trim()
      .replaceAll("(?i)\\b(please|pls|plz|bhai|yaar|bro|dost|ekta|ek|mein|me|te|send|bhejo|bhej|bhej\\s+do|pathao|dao|de|de\\s+do|do|share|suggest|recommend|find|search|batao|bata|location|map|google\\s+maps?|link|links|url|chahiye|chai|near)\\b", " ")
      .replaceAll("[?!.,\"']+", " ")
      .replaceAll("\\s+", " ")
      .trim();
    return cleaned.isEmpty() ? text.trim() : cleaned;
  }

  private static List<PlaceResult> queryGooglePlaces(String apiKey, String query) {
    List<PlaceResult> results = queryGooglePlacesNew(apiKey, query);
    if (!results.isEmpty()) return results;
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
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(4500);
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
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(4500);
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

  private static List<PlaceResult> queryFoursquarePlaces(String apiKey, String query) {
    List<PlaceResult> out = new ArrayList<>();
    // Support current Foursquare Service API keys (places-api.foursquare.com + Bearer + version header)
    // as well as legacy v3 keys (api.foursquare.com/v3).
    out = queryFoursquareNew(apiKey, query);
    if (!out.isEmpty()) return out;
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
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(4000);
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
      conn.setConnectTimeout(2500);
      conn.setReadTimeout(4000);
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
