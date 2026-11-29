package com.myraa.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Live foreground location intelligence helper for Android APK.
 * Queries OpenStreetMap Nominatim (reverse geocoding), Overpass API (nearby POIs),
 * and OSRM (turn-by-turn directions) directly over HTTPS with zero mock data.
 */
public final class LocationAccess {
  private static final String USER_AGENT = "DARK-MASK-AI-Android/2.0 (https://github.com/myraa)";

  private LocationAccess() {}

  public static long haversineMeters(double lat1, double lng1, double lat2, double lng2) {
    final double R = 6371000.0;
    double dLat = Math.toRadians(lat2 - lat1);
    double dLng = Math.toRadians(lng2 - lng1);
    double a = Math.sin(dLat / 2.0) * Math.sin(dLat / 2.0)
      + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
      * Math.sin(dLng / 2.0) * Math.sin(dLng / 2.0);
    double c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    return Math.round(R * c);
  }

  public static String formatDistance(long meters) {
    if (meters < 0) return "Distance unavailable";
    if (meters < 1000) return Math.max(1L, meters) + " m";
    double km = meters / 1000.0;
    String raw = km >= 10.0 ? String.format(Locale.US, "%.1f", km) : String.format(Locale.US, "%.2f", km);
    raw = raw.replaceAll("\\.0+$", "").replaceAll("(\\.\\d)0$", "$1");
    return raw + " km";
  }

  public static String buildGoogleMapsDirectionsUrl(double oLat, double oLng, double dLat, double dLng) {
    try {
      return "https://www.google.com/maps/dir/?api=1&origin="
        + URLEncoder.encode(oLat + "," + oLng, "UTF-8")
        + "&destination="
        + URLEncoder.encode(dLat + "," + dLng, "UTF-8");
    } catch (Exception ignored) {
      return "https://www.google.com/maps/dir/?api=1&origin=" + oLat + "," + oLng + "&destination=" + dLat + "," + dLng;
    }
  }

  public static String buildGoogleMapsPlaceUrl(double lat, double lng) {
    return "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng;
  }

  public static JSONObject handleQuery(String requestId, String payloadJson, String geminiKey, GeminiAccess gemini) {
    try {
      JSONObject payload = new JSONObject(payloadJson == null ? "{}" : payloadJson);
      String action = payload.optString("action", "nearby");
      if ("reverse".equals(action)) {
        double lat = payload.getDouble("lat");
        double lng = payload.getDouble("lng");
        JSONObject geo = reverseGeocode(lat, lng);
        geo.put("ok", true);
        geo.put("requestId", requestId);
        return geo;
      }
      if ("nearby".equals(action)) {
        double lat = payload.getDouble("lat");
        double lng = payload.getDouble("lng");
        String category = payload.optString("category", "all");
        int radius = Math.max(500, Math.min(15000, payload.optInt("radiusMeters", 5000)));
        String query = payload.optString("query", "");
        JSONObject res = fetchNearbyPlaces(lat, lng, category, radius, query);
        res.put("ok", true);
        res.put("requestId", requestId);
        return res;
      }
      if ("directions".equals(action)) {
        double oLat = payload.getDouble("originLat");
        double oLng = payload.getDouble("originLng");
        double dLat = payload.getDouble("destLat");
        double dLng = payload.getDouble("destLng");
        String destName = payload.optString("destinationName", "Destination");
        String mode = "walking".equals(payload.optString("mode")) ? "walking" : "driving";
        JSONObject directions = fetchDirections(oLat, oLng, dLat, dLng, destName, mode);
        return new JSONObject()
          .put("ok", true)
          .put("requestId", requestId)
          .put("directions", directions);
      }
      if ("ask".equals(action)) {
        double lat = payload.getDouble("lat");
        double lng = payload.getDouble("lng");
        String question = payload.optString("question", "");
        String category = payload.optString("category", inferCategory(question));
        JSONObject res = askLocationAssistant(lat, lng, question, category, geminiKey, gemini);
        res.put("ok", true);
        res.put("requestId", requestId);
        return res;
      }
      return new JSONObject().put("ok", false).put("requestId", requestId).put("error", "Unsupported location action.");
    } catch (Exception e) {
      JSONObject err = new JSONObject();
      try {
        err.put("ok", false);
        err.put("requestId", requestId);
        err.put("error", e.getMessage() == null ? "Location service unavailable." : e.getMessage());
      } catch (JSONException ignored) {}
      return err;
    }
  }

  public static JSONObject reverseGeocode(double lat, double lng) throws Exception {
    String url = String.format(
      Locale.US,
      "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=%.6f&lon=%.6f&zoom=18&addressdetails=1",
      lat,
      lng
    );
    String raw = httpRequest(url, "GET", null, null, 9000);
    JSONObject data = new JSONObject(raw);
    JSONObject addrObj = data.optJSONObject("address");
    String city = "";
    String area = "";
    if (addrObj != null) {
      city = firstNonEmpty(addrObj.optString("city"), addrObj.optString("town"), addrObj.optString("village"), addrObj.optString("state_district"));
      area = firstNonEmpty(addrObj.optString("suburb"), addrObj.optString("neighbourhood"), addrObj.optString("road"), city);
    }
    String displayName = data.optString("display_name", "");
    if (displayName.isEmpty()) {
      displayName = String.format(Locale.US, "%.5f, %.5f", lat, lng);
    }
    return new JSONObject()
      .put("address", displayName)
      .put("city", city)
      .put("area", area)
      .put("provider", "OpenStreetMap Nominatim");
  }

  public static JSONObject fetchNearbyPlaces(double lat, double lng, String category, int radiusMeters, String queryText) throws Exception {
    String cat = category == null ? "all" : category.toLowerCase(Locale.ROOT);
    int r = Math.max(500, Math.min(15000, radiusMeters));
    StringBuilder filter = new StringBuilder();
    if ("mall".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"shop\"~\"mall|department_store\"](around:%d,%.6f,%.6f);", r, lat, lng));
      filter.append(String.format(Locale.US, "nwr[\"building\"=\"mall\"](around:%d,%.6f,%.6f);", r, lat, lng));
      filter.append(String.format(Locale.US, "nwr[\"amenity\"=\"marketplace\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else if ("shop".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"shop\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else if ("restaurant".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"amenity\"~\"restaurant|cafe|fast_food|bakery\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else if ("hospital".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"amenity\"~\"hospital|clinic|doctors\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else if ("pharmacy".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"amenity\"=\"pharmacy\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else if ("atm".equals(cat)) {
      filter.append(String.format(Locale.US, "nwr[\"amenity\"~\"atm|bank\"](around:%d,%.6f,%.6f);", r, lat, lng));
    } else {
      filter.append(String.format(Locale.US, "nwr[\"shop\"~\"mall|supermarket|department_store|convenience|electronics|clothes\"](around:%d,%.6f,%.6f);", r, lat, lng));
      filter.append(String.format(Locale.US, "nwr[\"building\"=\"mall\"](around:%d,%.6f,%.6f);", r, lat, lng));
      filter.append(String.format(Locale.US, "nwr[\"amenity\"~\"restaurant|cafe|hospital|clinic|pharmacy|atm|bank|marketplace\"](around:%d,%.6f,%.6f);", r, lat, lng));
    }

    String overpassQuery = "[out:json][timeout:14];(" + filter + ");out center 45;";
    String body = "data=" + URLEncoder.encode(overpassQuery, "UTF-8");
    String raw = null;
    Exception lastErr = null;
    String[] mirrors = new String[] {
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
    };
    for (int m = 0; m < mirrors.length; m++) {
      try {
        raw = httpRequest(mirrors[m], "POST", "application/x-www-form-urlencoded", body, 12000);
        if (raw != null && raw.contains("\"elements\"")) break;
      } catch (Exception err) {
        lastErr = err;
        raw = null;
      }
    }
    if (raw == null) {
      throw lastErr != null ? lastErr : new IOException("Nearby map lookup failed across all mirrors.");
    }

    JSONObject parsed = new JSONObject(raw);
    JSONArray elements = parsed.optJSONArray("elements");
    List<JSONObject> results = new ArrayList<>();
    Set<String> seenKeys = new LinkedHashSet<>();

    if (elements != null) {
      for (int i = 0; i < elements.length(); i++) {
        JSONObject el = elements.optJSONObject(i);
        if (el == null) continue;
        JSONObject tags = el.optJSONObject("tags");
        if (tags == null) continue;
        String name = tags.optString("name", "").trim();
        if (name.isEmpty()) continue;

        double pLat = el.has("lat") ? el.optDouble("lat", Double.NaN)
          : (el.optJSONObject("center") != null ? el.optJSONObject("center").optDouble("lat", Double.NaN) : Double.NaN);
        double pLng = el.has("lon") ? el.optDouble("lon", Double.NaN)
          : (el.optJSONObject("center") != null ? el.optJSONObject("center").optDouble("lon", Double.NaN) : Double.NaN);
        if (Double.isNaN(pLat) || Double.isNaN(pLng)) continue;

        String resolvedCategory = classifyTags(tags);
        String dedupeKey = name.toLowerCase(Locale.ROOT) + ":" + Math.round(pLat * 1000.0) + ":" + Math.round(pLng * 1000.0);
        if (!seenKeys.add(dedupeKey)) continue;

        long distMeters = haversineMeters(lat, lng, pLat, pLng);
        String street = firstNonEmpty(tags.optString("addr:street"), tags.optString("addr:full"), tags.optString("addr:suburb"));
        String house = tags.optString("addr:housenumber", "").trim();
        String city = tags.optString("addr:city", "").trim();
        StringBuilder addrSb = new StringBuilder();
        if (!house.isEmpty()) addrSb.append(house).append(" ");
        if (!street.isEmpty()) addrSb.append(street);
        if (!city.isEmpty()) {
          if (addrSb.length() > 0) addrSb.append(", ");
          addrSb.append(city);
        }
        String addrStr = addrSb.length() > 0 ? addrSb.toString().trim() : categoryLabel(resolvedCategory);

        JSONObject item = new JSONObject()
          .put("id", el.optString("type", "node") + "-" + el.optLong("id", i))
          .put("name", name)
          .put("category", resolvedCategory)
          .put("categoryLabel", categoryLabel(resolvedCategory))
          .put("address", addrStr)
          .put("lat", pLat)
          .put("lng", pLng)
          .put("distanceMeters", distMeters)
          .put("distanceText", formatDistance(distMeters))
          .put("openNow", JSONObject.NULL)
          .put("rating", JSONObject.NULL)
          .put("mapsUrl", buildGoogleMapsPlaceUrl(pLat, pLng))
          .put("directionsUrl", buildGoogleMapsDirectionsUrl(lat, lng, pLat, pLng));
        results.add(item);
      }
    }

    String qLower = queryText == null ? "" : queryText.trim().toLowerCase(Locale.ROOT);
    Collections.sort(results, new Comparator<JSONObject>() {
      @Override public int compare(JSONObject a, JSONObject b) {
        if (!qLower.isEmpty()) {
          boolean aHit = a.optString("name", "").toLowerCase(Locale.ROOT).contains(qLower);
          boolean bHit = b.optString("name", "").toLowerCase(Locale.ROOT).contains(qLower);
          if (aHit != bHit) return aHit ? -1 : 1;
        }
        return Long.compare(a.optLong("distanceMeters"), b.optLong("distanceMeters"));
      }
    });

    JSONArray out = new JSONArray();
    int maxItems = Math.min(20, results.size());
    for (int i = 0; i < maxItems; i++) out.put(results.get(i));

    return new JSONObject()
      .put("places", out)
      .put("provider", "OpenStreetMap Live (Overpass)");
  }

  public static JSONObject fetchDirections(
      double oLat, double oLng, double dLat, double dLng, String destName, String mode) throws Exception {
    String profile = "walking".equals(mode) ? "foot" : "driving";
    String url = String.format(
      Locale.US,
      "https://router.project-osrm.org/route/v1/%s/%.6f,%.6f;%.6f,%.6f?overview=false&steps=true",
      profile, oLng, oLat, dLng, dLat
    );
    String raw = httpRequest(url, "GET", null, null, 10000);
    JSONObject data = new JSONObject(raw);
    JSONArray routes = data.optJSONArray("routes");
    if (routes == null || routes.length() == 0) {
      long straight = haversineMeters(oLat, oLng, dLat, dLng);
      return new JSONObject()
        .put("destinationName", destName)
        .put("destinationLat", dLat)
        .put("destinationLng", dLng)
        .put("distanceMeters", straight)
        .put("distanceText", formatDistance(straight))
        .put("durationMinutes", Math.max(1L, Math.round(straight / ("walking".equals(mode) ? 80.0 : 450.0))))
        .put("durationText", Math.max(1L, Math.round(straight / ("walking".equals(mode) ? 80.0 : 450.0))) + " min")
        .put("mode", mode)
        .put("steps", new JSONArray())
        .put("mapsUrl", buildGoogleMapsDirectionsUrl(oLat, oLng, dLat, dLng))
        .put("provider", "Direct geodesic estimate (routing unavailable)");
    }

    JSONObject route = routes.getJSONObject(0);
    long totalMeters = Math.round(route.optDouble("distance", haversineMeters(oLat, oLng, dLat, dLng)));
    long totalMins = Math.max(1L, Math.round(route.optDouble("duration", 60.0) / 60.0));
    JSONArray stepsOut = new JSONArray();
    JSONArray legs = route.optJSONArray("legs");
    if (legs != null && legs.length() > 0) {
      JSONArray rawSteps = legs.getJSONObject(0).optJSONArray("steps");
      if (rawSteps != null) {
        int lim = Math.min(12, rawSteps.length());
        for (int i = 0; i < lim; i++) {
          JSONObject s = rawSteps.optJSONObject(i);
          if (s == null) continue;
          JSONObject man = s.optJSONObject("maneuver");
          String type = man != null ? man.optString("type", "continue").replace('_', ' ') : "continue";
          String mod = man != null ? man.optString("modifier", "") : "";
          String road = s.optString("name", "").trim();
          StringBuilder inst = new StringBuilder();
          inst.append(Character.toUpperCase(type.charAt(0))).append(type.substring(1));
          if (!mod.isEmpty()) inst.append(" ").append(mod);
          if (!road.isEmpty()) inst.append(" onto ").append(road);
          long stepMeters = Math.round(s.optDouble("distance", 0.0));
          long stepMin = Math.max(1L, Math.round(s.optDouble("duration", 0.0) / 60.0));
          stepsOut.put(new JSONObject()
            .put("instruction", inst.toString().trim())
            .put("distanceMeters", stepMeters)
            .put("distanceText", formatDistance(stepMeters))
            .put("durationMinutes", stepMin));
        }
      }
    }

    return new JSONObject()
      .put("destinationName", destName)
      .put("destinationLat", dLat)
      .put("destinationLng", dLng)
      .put("distanceMeters", totalMeters)
      .put("distanceText", formatDistance(totalMeters))
      .put("durationMinutes", totalMins)
      .put("durationText", totalMins + " min")
      .put("mode", mode)
      .put("steps", stepsOut)
      .put("mapsUrl", buildGoogleMapsDirectionsUrl(oLat, oLng, dLat, dLng))
      .put("provider", "OpenStreetMap OSRM");
  }

  public static JSONObject askLocationAssistant(
      double lat, double lng, String question, String category, String geminiKey, GeminiAccess gemini) throws Exception {
    JSONObject geo = null;
    try {
      geo = reverseGeocode(lat, lng);
    } catch (Exception ignored) {}
    JSONObject nearby = fetchNearbyPlaces(lat, lng, category, 5000, "");
    JSONArray places = nearby.optJSONArray("places");
    String coordLabel = String.format(Locale.US, "%.4f, %.4f", lat, lng);
    String address = geo != null ? firstNonEmpty(geo.optString("address", ""), coordLabel) : coordLabel;
    String city = geo != null ? geo.optString("city", "") : "";
    String dateTimeText = new SimpleDateFormat("EEEE, MMMM d, yyyy, h:mm a z", Locale.US).format(new Date());

    JSONObject directions = null;
    if (places != null && places.length() > 0 && question != null
        && question.toLowerCase(Locale.ROOT).matches(".*\\b(how\\s+far|distance|direction|directions|route|nearest|closest|walk|drive|kitni\\s+door|kitna\\s+dur|koto\\s+dur|rasta)\\b.*")) {
      JSONObject top = places.getJSONObject(0);
      try {
        directions = fetchDirections(lat, lng, top.getDouble("lat"), top.getDouble("lng"), top.getString("name"), "driving");
      } catch (Exception ignored) {}
    }

    StringBuilder groundedAnswer = new StringBuilder();
    if (question != null && question.toLowerCase(Locale.ROOT).matches(".*\\b(where\\s+am\\s+i|my\\s+(?:current\\s+)?location|current\\s+address|kothay\\s+achi|main\\s+kahan|kahan\\s+hoon|kaha\\s+hu)\\b.*")) {
      groundedAnswer.append("You are near ").append(address).append(".");
    } else if (places == null || places.length() == 0) {
      groundedAnswer.append("No matching live places were found within 5 km of ").append(address).append(".");
    } else {
      JSONObject first = places.getJSONObject(0);
      groundedAnswer.append("Near ").append(firstNonEmpty(city, address)).append(", the closest match is ")
        .append(first.getString("name")).append(" (").append(first.getString("distanceText")).append(" away).");
      int more = Math.min(3, places.length());
      if (more > 1) {
        groundedAnswer.append(" Other nearby places: ");
        for (int i = 1; i < more; i++) {
          JSONObject p = places.getJSONObject(i);
          if (i > 1) groundedAnswer.append(", ");
          groundedAnswer.append(p.getString("name")).append(" (").append(p.getString("distanceText")).append(")");
        }
        groundedAnswer.append(".");
      }
      if (directions != null) {
        groundedAnswer.append(" Estimated route: ").append(directions.optString("distanceText"))
          .append(" (").append(directions.optString("durationText")).append(" by drive).");
      }
    }

    String finalAnswer = groundedAnswer.toString();
    if (gemini != null && geminiKey != null && !geminiKey.isEmpty() && question != null && !question.trim().isEmpty()) {
      try {
        StringBuilder context = new StringBuilder();
        context.append("Verified Current Date/Time: ").append(dateTimeText).append("\n");
        context.append("Verified User Address: ").append(address).append("\n");
        context.append("Verified Live Places:\n");
        if (places == null || places.length() == 0) {
          context.append("- None found within 5 km.\n");
        } else {
          for (int i = 0; i < Math.min(8, places.length()); i++) {
            JSONObject p = places.getJSONObject(i);
            context.append("- ").append(p.optString("name"))
              .append(" [").append(p.optString("categoryLabel")).append("]")
              .append(" — ").append(p.optString("distanceText"))
              .append(" (").append(p.optString("address")).append(")\n");
          }
        }
        if (directions != null) {
          context.append("Route to ").append(directions.optString("destinationName")).append(": ")
            .append(directions.optString("distanceText")).append(", ").append(directions.optString("durationText")).append("\n");
        }
        String sys = "You are DARK MASK AI Location Assistant. Answer clearly and concisely using ONLY the verified address, places, distances, and date/time below. Match the user's language (Hindi, Bengali, Hinglish, or English). Never invent any place, address, or distance.";
        JSONArray contents = new JSONArray().put(
          new JSONObject().put("role", "user").put("parts", new JSONArray().put(
            new JSONObject().put("text", context + "\nUser Question: " + question)
          ))
        );
        String aiText = gemini.generateReply(
          geminiKey,
          GeminiAccess.buildCandidateModels("auto", true, true),
          sys,
          contents,
          320,
          false,
          null
        );
        if (aiText != null && !aiText.trim().isEmpty()) {
          finalAnswer = aiText.trim();
        }
      } catch (Exception ignored) {
        // Keep deterministic grounded answer on transient Gemini error
      }
    }

    JSONObject out = new JSONObject()
      .put("answer", finalAnswer)
      .put("address", address)
      .put("city", city)
      .put("places", places != null ? places : new JSONArray())
      .put("dateTimeText", dateTimeText)
      .put("provider", nearby.optString("provider", "OpenStreetMap Live"));
    if (directions != null) out.put("directions", directions);
    return out;
  }

  private static String inferCategory(String question) {
    if (question == null) return "all";
    String lower = question.toLowerCase(Locale.ROOT);
    if (lower.matches(".*\\b(mall|malls|shopping\\s+cent(?:er|re)s?)\\b.*")) return "mall";
    if (lower.matches(".*\\b(hospital|clinic|doctor|emergency|aspatal)\\b.*")) return "hospital";
    if (lower.matches(".*\\b(pharmacy|chemist|medicine|dawai)\\b.*")) return "pharmacy";
    if (lower.matches(".*\\b(atm|bank|cash)\\b.*")) return "atm";
    if (lower.matches(".*\\b(food|restaurant|cafe|coffee|hotel|eat|khana|dhaba)\\b.*")) return "restaurant";
    if (lower.matches(".*\\b(shop|shops|store|market|grocery|supermarket|dukaan|dukan|dokaan|bazaar)\\b.*")) return "shop";
    return "all";
  }

  private static String classifyTags(JSONObject tags) {
    String shop = tags.optString("shop", "").toLowerCase(Locale.ROOT);
    String amenity = tags.optString("amenity", "").toLowerCase(Locale.ROOT);
    if ("mall".equals(shop) || "department_store".equals(shop) || "marketplace".equals(amenity)) return "mall";
    if ("hospital".equals(amenity) || "clinic".equals(amenity) || "doctors".equals(amenity)) return "hospital";
    if ("pharmacy".equals(amenity)) return "pharmacy";
    if ("atm".equals(amenity) || "bank".equals(amenity)) return "atm";
    if ("restaurant".equals(amenity) || "cafe".equals(amenity) || "fast_food".equals(amenity)) return "restaurant";
    if (!shop.isEmpty()) return "shop";
    return "place";
  }

  private static String categoryLabel(String category) {
    if ("mall".equals(category)) return "Shopping Mall";
    if ("shop".equals(category)) return "Shop & Market";
    if ("restaurant".equals(category)) return "Food & Dining";
    if ("hospital".equals(category)) return "Hospital & Clinic";
    if ("pharmacy".equals(category)) return "Pharmacy";
    if ("atm".equals(category)) return "ATM & Bank";
    return "Nearby Place";
  }

  private static String firstNonEmpty(String... values) {
    for (String v : values) {
      if (v != null && !v.trim().isEmpty()) return v.trim();
    }
    return "";
  }

  private static String httpRequest(String urlStr, String method, String contentType, String body, int readTimeoutMs) throws Exception {
    HttpsURLConnection conn = null;
    try {
      conn = (HttpsURLConnection) new URL(urlStr).openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setRequestMethod(method);
      conn.setConnectTimeout(8000);
      conn.setReadTimeout(readTimeoutMs);
      conn.setRequestProperty("User-Agent", USER_AGENT);
      conn.setRequestProperty("Accept", "application/json");
      if (body != null) {
        conn.setDoOutput(true);
        if (contentType != null) conn.setRequestProperty("Content-Type", contentType);
        try (OutputStream out = conn.getOutputStream()) {
          out.write(body.getBytes(StandardCharsets.UTF_8));
        }
      }
      int status = conn.getResponseCode();
      InputStream stream = (status >= 200 && status < 300) ? conn.getInputStream() : conn.getErrorStream();
      String response = readStream(stream, 2 * 1024 * 1024);
      if (status < 200 || status >= 300) {
        throw new IOException("Location service HTTP " + status);
      }
      return response;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private static String readStream(InputStream input, int limit) throws IOException {
    if (input == null) return "";
    try (InputStream src = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] buf = new byte[8192];
      int n;
      while ((n = src.read(buf)) != -1) {
        if (out.size() + n > limit) throw new IOException("Location response exceeded limit.");
        out.write(buf, 0, n);
      }
      return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
  }
}
