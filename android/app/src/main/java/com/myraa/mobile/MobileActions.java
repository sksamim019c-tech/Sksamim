package com.myraa.mobile;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.AlarmClock;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.Settings;
import android.telephony.*;
import org.json.*;
import java.util.*;

/** Bounded Android intents & real device telemetry. No arbitrary shell, blind clicking, or silent sending. */
public final class MobileActions {
  public static final int CONTACTS_REQUEST = 88;
  public interface Result { void complete(String id, JSONObject result); }
  public interface Launcher { boolean installed(String pkg); Intent app(String label); boolean open(Intent intent); }
  public interface Contacts { boolean needsPermission(); List<Recipient> find(String name); }
  public static final class Recipient {
    public final String name, phone;
    public Recipient(String name, String phone) { this.name = name; this.phone = phone; }
  }
  private final Activity activity;
  private final Result result;
  private final Launcher launcher;
  private final Contacts contacts;
  private Runnable pending;
  private String pendingId;
  private AlertDialog chooser;
  private String chooserId;
  private final Map<String, JSONObject> completed = new LinkedHashMap<>();

  public MobileActions(Activity activity, Result result) {
    this(activity, result, new Launcher() {
      public boolean installed(String pkg) {
        try { activity.getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; }
      }
      public Intent app(String label) {
        PackageManager pm = activity.getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo info : pm.queryIntentActivities(main, 0)) {
          if (normalize(info.loadLabel(pm).toString()).equals(normalize(label)) && info.activityInfo.exported) {
            return new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
              .setClassName(info.activityInfo.packageName, info.activityInfo.name);
          }
        }
        return null;
      }
      public boolean open(Intent intent) {
        try { activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; }
        catch (ActivityNotFoundException | SecurityException e) { return false; }
      }
    }, new Contacts() {
      public boolean needsPermission() { return true; }
      public List<Recipient> find(String name) {
        List<Recipient> found = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        String escaped = name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        try (Cursor c = activity.getContentResolver().query(Phone.CONTENT_URI,
            new String[]{Phone.DISPLAY_NAME, Phone.NUMBER, Phone.NORMALIZED_NUMBER},
            Phone.DISPLAY_NAME + " LIKE ? ESCAPE '\\'",
            new String[]{"%" + escaped + "%"},
            Phone.DISPLAY_NAME + " ASC")) {
          if (c != null) {
            while (c.moveToNext() && found.size() < 20) {
              String raw = c.getString(2);
              if (raw == null || raw.isEmpty()) raw = c.getString(1);
              String phone = international(raw, activity);
              if (phone != null && seen.add(phone)) found.add(new Recipient(c.getString(0), phone));
            }
          }
        }
        List<Recipient> exact = new ArrayList<>();
        for (Recipient r : found) if (normalize(r.name).equals(normalize(name))) exact.add(r);
        return exact.isEmpty() ? found : exact;
      }
    });
  }

  public MobileActions(Activity activity, Result result, Launcher launcher, Contacts contacts) {
    this.activity = activity;
    this.result = result;
    this.launcher = launcher;
    this.contacts = contacts;
  }

  public static String normalize(String input) {
    return input == null ? "" : input.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
  }

  private static String international(String raw, Activity activity) {
    if (raw == null) return null;
    String clean = raw.replaceAll("[ ()-]", "");
    if (clean.startsWith("00")) clean = "+" + clean.substring(2);
    if (clean.matches("\\+[1-9][0-9]{7,14}")) return clean.substring(1);
    String country = "";
    try { country = activity.getSystemService(TelephonyManager.class).getNetworkCountryIso(); } catch (Exception ignored) {}
    if (country == null || country.length() != 2) {
      String language = activity.getSharedPreferences("myraa.mobile.v1", 0).getString("language", "hi-IN");
      country = language.endsWith("IN") ? "IN" : "US";
    }
    String e164 = PhoneNumberUtils.formatNumberToE164(raw, country.toUpperCase(Locale.ROOT));
    return e164 == null ? null : e164.substring(1);
  }

  public static Intent search(String target, String query) {
    if (query == null || query.trim().isEmpty() || query.length() > 1000) throw new IllegalArgumentException("Say what you want to search for.");
    Uri uri = "youtube".equals(target)
      ? Uri.parse("https://www.youtube.com/results").buildUpon().appendQueryParameter("search_query", query.trim()).build()
      : Uri.parse("https://www.google.com/search").buildUpon().appendQueryParameter("q", query.trim()).build();
    return new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
  }

  public static Intent draft(String phone, String message, String pkg) {
    if (phone == null || !phone.matches("[1-9][0-9]{7,14}") || message == null || message.trim().isEmpty() || message.length() > 4000)
      throw new IllegalArgumentException("A valid recipient and message are required.");
    return new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + phone).buildUpon().appendQueryParameter("text", message).build()).setPackage(pkg);
  }

  public static JSONObject getDeviceSnapshotJson(Context ctx) {
    JSONObject out = new JSONObject();
    int batteryPct = -1;
    boolean charging = false;
    try {
      BatteryManager bm = ctx.getSystemService(BatteryManager.class);
      if (bm != null) batteryPct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
      Intent batt = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
      if (batt != null) {
        int level = batt.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = batt.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        if (batteryPct < 0 && level >= 0 && scale > 0) batteryPct = Math.round((level * 100f) / scale);
        int status = batt.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
      }
    } catch (Exception ignored) {}

    String networkType = "Offline";
    boolean connected = false;
    try {
      ConnectivityManager cm = ctx.getSystemService(ConnectivityManager.class);
      if (cm != null) {
        Network active = cm.getActiveNetwork();
        NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
        if (caps != null) {
          connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
          if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) networkType = "Wi-Fi";
          else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) networkType = "Mobile Data";
          else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) networkType = "Ethernet";
          else if (connected) networkType = "Connected";
        }
      }
    } catch (Exception ignored) {}

    long freeGb = -1;
    long totalGb = -1;
    try {
      StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
      freeGb = stat.getAvailableBytes() / (1024L * 1024L * 1024L);
      totalGb = stat.getTotalBytes() / (1024L * 1024L * 1024L);
    } catch (Exception ignored) {}

    long freeRamMb = -1;
    long totalRamMb = -1;
    try {
      ActivityManager am = ctx.getSystemService(ActivityManager.class);
      if (am != null) {
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        freeRamMb = mi.availMem / (1024L * 1024L);
        totalRamMb = mi.totalMem / (1024L * 1024L);
      }
    } catch (Exception ignored) {}

    try {
      out.put("batteryPercent", batteryPct);
      out.put("charging", charging);
      out.put("networkType", networkType);
      out.put("connected", connected);
      out.put("storageFreeGb", freeGb);
      out.put("storageTotalGb", totalGb);
      out.put("ramFreeMb", freeRamMb);
      out.put("ramTotalMb", totalRamMb);
      out.put("deviceModel", (Build.MANUFACTURER == null ? "" : Build.MANUFACTURER + " ") + (Build.MODEL == null ? "Android" : Build.MODEL));
      out.put("androidVersion", Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE);
    } catch (JSONException ignored) {}
    return out;
  }

  private JSONObject status(String status, String message) {
    JSONObject value = new JSONObject();
    try { value.put("status", status).put("message", message); } catch (JSONException ignored) {}
    return value;
  }

  private void finish(String id, String status, String message) {
    JSONObject value = status(status, message);
    completed.put(id, value);
    while (completed.size() > 64) completed.remove(completed.keySet().iterator().next());
    result.complete(id, value);
  }

  public void execute(String id, String name, String raw) {
    if (id == null || !id.matches("[A-Za-z0-9-]{1,80}")) return;
    if (completed.containsKey(id)) { result.complete(id, completed.get(id)); return; }
    if (!"mobile_action".equals(name)) { finish(id, "unsupported", "That mobile action is unavailable."); return; }
    try {
      JSONObject args = new JSONObject(raw);
      String action = args.optString("action");
      if ("open_app".equals(action)) { openApp(id, args.optString("app")); return; }
      if ("search_youtube".equals(action) || "search_web".equals(action)) {
        boolean youtube = action.equals("search_youtube");
        Intent intent = search(youtube ? "youtube" : "web", args.optString("query"));
        String pkg = youtube ? "com.google.android.youtube" : "com.android.chrome";
        if (launcher.installed(pkg)) intent.setPackage(pkg);
        else if (youtube && launcher.installed("com.android.chrome")) intent.setPackage("com.android.chrome");
        boolean opened = launcher.open(intent);
        if (!opened && intent.getPackage() != null) opened = launcher.open(new Intent(intent).setPackage(null));
        finish(id, opened ? "opened" : "unavailable",
          opened ? (youtube ? "YouTube" : "Browser") + " search opened." : "No app can open this search on this device.");
        return;
      }
      if ("whatsapp_message".equals(action)) { message(id, args.optString("recipient"), args.optString("message")); return; }
      if ("dial_call".equals(action)) { dialNumber(id, args.optString("recipient", args.optString("phone", ""))); return; }
      if ("device_status".equals(action)) { reportDeviceStatus(id, args.optString("target", "all")); return; }
      if ("set_alarm".equals(action)) { setAlarmOrTimer(id, args); return; }
      if ("open_settings".equals(action)) { openSettingsPanel(id, args.optString("panel", "main")); return; }
      if ("open_url".equals(action)) { openOfficialUrl(id, args); return; }
      finish(id, "unsupported", "Supported actions: open an app, open official links, search YouTube or web, dial a call, check device status, set alarm/timer, open Android settings, and prepare WhatsApp drafts.");
    } catch (IllegalArgumentException e) {
      finish(id, "invalid", e.getMessage());
    } catch (Exception e) {
      finish(id, "failed", "Android could not complete this action. Nothing was sent.");
    }
  }

  private void reportDeviceStatus(String id, String target) {
    JSONObject snap = getDeviceSnapshotJson(activity);
    String t = normalize(target);
    int batt = snap.optInt("batteryPercent", -1);
    boolean charging = snap.optBoolean("charging", false);
    String net = snap.optString("networkType", "Offline");
    long freeGb = snap.optLong("storageFreeGb", -1);
    long totalGb = snap.optLong("storageTotalGb", -1);
    long freeRamMb = snap.optLong("ramFreeMb", -1);
    long totalRamMb = snap.optLong("ramTotalMb", -1);
    String model = snap.optString("deviceModel", "Android device").trim();
    String osVer = snap.optString("androidVersion", "");

    String simNote = "";
    if ("sim".equals(t) || "all".equals(t)) {
      if (activity.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED) {
        try {
          SubscriptionManager sm = activity.getSystemService(SubscriptionManager.class);
          List<SubscriptionInfo> subs = sm != null ? sm.getActiveSubscriptionInfoList() : null;
          int count = subs == null ? 0 : subs.size();
          simNote = count + " active SIM(s)";
        } catch (Exception ignored) { simNote = "SIM status unavailable"; }
      } else if ("sim".equals(t)) {
        finish(id, "permission_required", "Phone permission is required to read active SIM cards.");
        return;
      }
    }

    String summary;
    if ("battery".equals(t)) {
      summary = batt >= 0
        ? "Battery is at " + batt + "%" + (charging ? " (charging)." : " (on battery).")
        : "Battery level could not be read on this device.";
    } else if ("network".equals(t)) {
      summary = "Network status: " + net + ".";
    } else if ("sim".equals(t)) {
      summary = "SIM status: " + simNote + ".";
    } else if ("device".equals(t)) {
      summary = model + (osVer.isEmpty() ? "" : " (Android " + osVer + ")")
        + (totalGb > 0 ? ", Storage free: " + freeGb + " GB / " + totalGb + " GB" : "")
        + (totalRamMb > 0 ? ", RAM free: " + freeRamMb + " MB / " + totalRamMb + " MB" : "") + ".";
    } else {
      StringBuilder sb = new StringBuilder();
      sb.append(model).append(osVer.isEmpty() ? "" : " (Android " + osVer + ")").append(" · ");
      sb.append("Battery: ").append(batt >= 0 ? batt + "%" + (charging ? " charging" : "") : "unknown").append(" · ");
      sb.append("Network: ").append(net);
      if (totalGb > 0) sb.append(" · Storage: ").append(freeGb).append("/").append(totalGb).append(" GB free");
      if (!simNote.isEmpty()) sb.append(" · ").append(simNote);
      summary = sb.toString();
    }

    JSONObject out = status("ok", summary);
    try { out.put("snapshot", snap); } catch (JSONException ignored) {}
    completed.put(id, out);
    while (completed.size() > 64) completed.remove(completed.keySet().iterator().next());
    result.complete(id, out);
  }

  private void setAlarmOrTimer(String id, JSONObject args) {
    String type = normalize(args.optString("type", "alarm"));
    String label = args.optString("label", "DARK MASK").trim();
    if (label.isEmpty()) label = "DARK MASK";
    if ("timer".equals(type)) {
      int seconds = args.optInt("seconds", 0);
      if (seconds < 1 || seconds > 86400) {
        finish(id, "invalid", "Specify timer duration between 1 second and 24 hours.");
        return;
      }
      Intent intent = new Intent(AlarmClock.ACTION_SET_TIMER)
        .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
        .putExtra(AlarmClock.EXTRA_MESSAGE, label)
        .putExtra(AlarmClock.EXTRA_SKIP_UI, false);
      boolean opened = launcher.open(intent);
      finish(id, opened ? "opened" : "unavailable",
        opened ? "Timer prepared for " + seconds + "s (" + label + ")." : "No clock app handles timers on this device.");
      return;
    }

    int hour = args.optInt("hour", -1);
    int minute = args.optInt("minute", 0);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      finish(id, "invalid", "Specify a valid alarm hour (0-23) and minute (0-59).");
      return;
    }
    Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
      .putExtra(AlarmClock.EXTRA_HOUR, hour)
      .putExtra(AlarmClock.EXTRA_MINUTES, minute)
      .putExtra(AlarmClock.EXTRA_MESSAGE, label)
      .putExtra(AlarmClock.EXTRA_SKIP_UI, false);
    boolean opened = launcher.open(intent);
    String formatted = String.format(Locale.US, "%02d:%02d", hour, minute);
    finish(id, opened ? "opened" : "unavailable",
      opened ? "Alarm opened for " + formatted + " (" + label + ")." : "No clock app handles alarms on this device.");
  }

  private void openSettingsPanel(String id, String panel) {
    String p = normalize(panel);
    String action;
    String label;
    if ("wifi".equals(p) || "wi-fi".equals(p)) { action = Settings.ACTION_WIFI_SETTINGS; label = "Wi-Fi"; }
    else if ("bluetooth".equals(p) || "bt".equals(p)) { action = Settings.ACTION_BLUETOOTH_SETTINGS; label = "Bluetooth"; }
    else if ("display".equals(p) || "brightness".equals(p)) { action = Settings.ACTION_DISPLAY_SETTINGS; label = "Display"; }
    else if ("sound".equals(p) || "volume".equals(p) || "audio".equals(p)) { action = Settings.ACTION_SOUND_SETTINGS; label = "Sound"; }
    else if ("battery".equals(p) || "power".equals(p)) { action = Intent.ACTION_POWER_USAGE_SUMMARY; label = "Battery"; }
    else if ("apps".equals(p)) { action = Settings.ACTION_APPLICATION_SETTINGS; label = "Apps"; }
    else if ("notifications".equals(p) || "notification".equals(p)) { action = Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS; label = "Notification access"; }
    else if ("accessibility".equals(p)) { action = Settings.ACTION_ACCESSIBILITY_SETTINGS; label = "Accessibility"; }
    else { action = Settings.ACTION_SETTINGS; label = "Device"; }

    boolean opened = launcher.open(new Intent(action));
    if (!opened && !Settings.ACTION_SETTINGS.equals(action)) {
      opened = launcher.open(new Intent(Settings.ACTION_SETTINGS));
    }
    finish(id, opened ? "opened" : "unavailable",
      opened ? "Opened " + label + " settings." : "Android could not open " + label + " settings.");
  }

  private void dialNumber(String id, String recipientInput) {
    String clean = recipientInput == null ? "" : recipientInput.trim();
    if (clean.isEmpty()) {
      boolean opened = launcher.open(new Intent(Intent.ACTION_DIAL));
      finish(id, opened ? "opened" : "unavailable",
        opened ? "Opened the Phone dialer." : "No phone dialer app is available on this device.");
      return;
    }
    if (clean.length() > 100) {
      finish(id, "invalid", "Specify a valid phone number or contact name to call.");
      return;
    }
    if (clean.matches("\\+?[0-9 ()*#-]{3,32}")) {
      String tel = clean.replaceAll("[ ()-]", "");
      boolean opened = launcher.open(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(tel))));
      finish(id, opened ? "opened" : "unavailable",
        opened ? "Dialer opened for " + tel + ". Confirm and tap Call to start." : "No dialer app available.");
      return;
    }
    if (contacts.needsPermission() && activity.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
      if (pending != null) { finish(id, "busy", "Finish the current contact selection first."); return; }
      pendingId = id;
      pending = () -> dialNumber(id, clean);
      activity.requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, CONTACTS_REQUEST);
      return;
    }
    List<Recipient> matches = contacts.find(clean);
    if (matches.isEmpty()) {
      finish(id, "not_found", "No saved contact matched \"" + clean + "\". Provide a phone number or exact contact name.");
      return;
    }
    if (matches.size() == 1) {
      Recipient r = matches.get(0);
      boolean opened = launcher.open(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode("+" + r.phone))));
      finish(id, opened ? "opened" : "unavailable",
        opened ? "Dialer opened for " + r.name + " (+" + r.phone + ")." : "No dialer app available.");
      return;
    }
    if (chooser != null) { finish(id, "busy", "Choose the contact from the current list first."); return; }
    String[] labels = new String[matches.size()];
    for (int i = 0; i < labels.length; i++) labels[i] = matches.get(i).name + " · +" + matches.get(i).phone;
    chooserId = id;
    chooser = new AlertDialog.Builder(activity).setTitle("Call which " + clean + "?")
      .setItems(labels, (d, index) -> {
        chooser = null;
        Recipient chosen = matches.get(index);
        boolean opened = launcher.open(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode("+" + chosen.phone))));
        finish(id, opened ? "opened" : "unavailable",
          opened ? "Dialer opened for " + chosen.name + " (+" + chosen.phone + ")." : "No dialer app available.");
      })
      .setNegativeButton("Cancel", (d, w) -> { chooser = null; finish(id, "cancelled", "Call cancelled."); })
      .setOnCancelListener(d -> { chooser = null; finish(id, "cancelled", "Call cancelled."); })
      .show();
  }

  private void openOfficialUrl(String id, JSONObject args) {
    String channel = normalize(args.optString("channel", ""));
    List<String> targets = new ArrayList<>();
    if ("subscribe_bundle".equals(channel)) {
      targets.add(GeminiAccess.OWNER_MAIN_YOUTUBE_URL);
      targets.add(GeminiAccess.OWNER_WHATSAPP_CHANNEL_URL);
    } else if ("gaming_youtube".equals(channel)) {
      targets.add(GeminiAccess.OWNER_GAMING_YOUTUBE_URL);
    } else if ("whatsapp".equals(channel)) {
      targets.add(GeminiAccess.OWNER_WHATSAPP_CHANNEL_URL);
    } else if ("main_youtube".equals(channel)) {
      targets.add(GeminiAccess.OWNER_MAIN_YOUTUBE_URL);
    } else {
      String raw = args.optString("url", "").trim();
      if (!raw.isEmpty()) targets.add(raw);
    }
    int openedCount = 0;
    for (String target : targets) {
      Uri uri = Uri.parse(target);
      String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
      if (!"https".equals(uri.getScheme())) continue;
      boolean allowedHost = host.equals("youtube.com") || host.equals("www.youtube.com")
        || host.equals("m.youtube.com") || host.equals("youtu.be")
        || host.equals("whatsapp.com") || host.equals("www.whatsapp.com")
        || host.equals("chat.whatsapp.com") || host.equals("wa.me");
      if (!allowedHost) continue;
      Intent intent = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
      if (launcher.open(intent)) openedCount++;
    }
    finish(id, openedCount > 0 ? "opened" : "invalid",
      openedCount > 0 ? "Opened the official link(s)." : "Only verified official YouTube or WhatsApp links can be opened.");
  }

  private void openApp(String id, String input) {
    String app = normalize(input);
    if (app.isEmpty() || app.length() > 100) { finish(id, "invalid", "Say which app to open."); return; }
    Intent intent = null;
    if (Arrays.asList("wp", "wa", "whats app", "whatsapp", "watsapp", "whatsap", "whatapp", "whtsapp", "व्हाट्सएप").contains(app)) {
      String pkg = whatsapp();
      if (pkg == null) { finish(id, "not_installed", "WhatsApp is not installed on this Android device."); return; }
      intent = activity.getPackageManager().getLaunchIntentForPackage(pkg);
      if (intent == null) intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/")).setPackage(pkg);
    } else if (Arrays.asList("yt", "youtube", "you tube", "utube", "youtub", "ytube", "यूट्यूब").contains(app)) {
      intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com"))
        .setPackage(launcher.installed("com.google.android.youtube") ? "com.google.android.youtube" : launcher.installed("com.android.chrome") ? "com.android.chrome" : null);
    } else if (Arrays.asList("chrome", "google chrome", "chrom", "crome", "gogle", "googl", "browser", "क्रोम").contains(app)) {
      intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com"))
        .setPackage(launcher.installed("com.android.chrome") ? "com.android.chrome" : null);
    } else if (Arrays.asList("settings", "setting", "android settings").contains(app)) {
      intent = new Intent(Settings.ACTION_SETTINGS);
    } else {
      intent = launcher.app(input);
    }
    if (intent == null) { finish(id, "not_installed", "No installed app matches that name."); return; }
    boolean opened = launcher.open(intent);
    finish(id, opened ? "opened" : "unavailable", opened ? "Opened " + input + "." : "Android could not open " + input + ".");
  }

  private String whatsapp() {
    return launcher.installed("com.whatsapp") ? "com.whatsapp" : launcher.installed("com.whatsapp.w4b") ? "com.whatsapp.w4b" : null;
  }

  private void message(String id, String recipient, String text) {
    if (whatsapp() == null) { finish(id, "not_installed", "WhatsApp is not installed on this Android device."); return; }
    if (recipient.trim().isEmpty() || recipient.length() > 100 || text.trim().isEmpty() || text.length() > 4000) {
      finish(id, "invalid", "Tell me the recipient and the complete message."); return;
    }
    if (recipient.trim().matches("\\+?[0-9 ()-]+")) {
      String phone = recipient.replaceAll("[ ()+-]", "");
      if (phone.startsWith("00")) phone = phone.substring(2);
      boolean international = recipient.trim().startsWith("+") || recipient.trim().startsWith("00") || phone.length() >= 11;
      if (!international || !phone.matches("[1-9][0-9]{7,14}")) {
        finish(id, "invalid", "Include the country code in the recipient phone number, for example +91."); return;
      }
      openDraft(id, new Recipient(recipient, phone), text); return;
    }
    if (contacts.needsPermission() && activity.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
      if (pending != null) { finish(id, "busy", "Finish the current contact selection first."); return; }
      pendingId = id;
      pending = () -> message(id, recipient, text);
      activity.requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, CONTACTS_REQUEST);
      return;
    }
    List<Recipient> matches = contacts.find(recipient.trim());
    if (matches.isEmpty()) {
      finish(id, "not_found", "No matching contact with a usable phone number was found. Give the full saved name or an international phone number.");
      return;
    }
    if (matches.size() == 1) { openDraft(id, matches.get(0), text); return; }
    if (chooser != null) { finish(id, "busy", "Choose the recipient from the current list first."); return; }
    String[] labels = new String[matches.size()];
    for (int i = 0; i < labels.length; i++) labels[i] = matches.get(i).name + " · +" + matches.get(i).phone;
    chooserId = id;
    chooser = new AlertDialog.Builder(activity).setTitle("Which " + recipient + "?")
      .setItems(labels, (d, index) -> { chooser = null; openDraft(id, matches.get(index), text); })
      .setNegativeButton("Cancel", (d, w) -> { chooser = null; finish(id, "cancelled", "Message cancelled. Nothing was sent."); })
      .setOnCancelListener(d -> { chooser = null; finish(id, "cancelled", "Message cancelled. Nothing was sent."); })
      .show();
  }

  private void openDraft(String id, Recipient person, String text) {
    boolean opened = launcher.open(draft(person.phone, text, whatsapp()));
    finish(id, opened ? "draft_opened" : "unavailable",
      opened ? "WhatsApp draft opened for " + person.name + ". Review it and tap Send in WhatsApp; DARK MASK AI has not sent it."
        : "WhatsApp could not open this recipient. Nothing was sent.");
  }

  public void permissionResult() {
    Runnable retry = pending;
    String id = pendingId;
    pending = null;
    pendingId = null;
    if (retry == null) return;
    if (activity.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) retry.run();
    else finish(id, "permission_required", "Contacts access was denied. Use a full international phone number or allow Contacts in Android app settings.");
  }

  public void cancel(String id) {
    if (id == null || !id.matches("[A-Za-z0-9-]{1,80}")) return;
    if (completed.containsKey(id)) return;
    if (id.equals(pendingId)) { pending = null; pendingId = null; }
    if (id.equals(chooserId) && chooser != null) { chooser.dismiss(); chooser = null; chooserId = null; }
    finish(id, "cancelled", "Action cancelled. Nothing was sent.");
  }

  public void close() { pending = null; pendingId = null; if (chooser != null) { chooser.dismiss(); chooser = null; } }
}
