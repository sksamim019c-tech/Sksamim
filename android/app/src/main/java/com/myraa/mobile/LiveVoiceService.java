package com.myraa.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.provider.Settings;
import android.graphics.PixelFormat;
import android.view.*;
import android.widget.*;

/** Keeps only an explicitly started Live call available while opening other apps. */
public final class LiveVoiceService extends Service {
  public static final String STOP = "com.myraa.mobile.STOP_LIVE";
  public static final String ACTION_SHOW_OVERLAY = "com.myraa.mobile.SHOW_LIVE_OVERLAY";
  public static final String ACTION_HIDE_OVERLAY = "com.myraa.mobile.HIDE_LIVE_OVERLAY";
  public static final String EXTRA_SHOW_OVERLAY = "showOverlay";
  public static volatile boolean running, overlayVisible;
  private WindowManager windows;
  private LinearLayout chip;

  @Override public IBinder onBind(Intent intent) { return null; }

  @Override public int onStartCommand(Intent intent, int flags, int id) {
    String action = intent != null ? intent.getAction() : null;
    if (STOP.equals(action)) {
      end();
      return START_NOT_STICKY;
    }
    if (ACTION_HIDE_OVERLAY.equals(action)) {
      removeOverlayChip();
      return START_NOT_STICKY;
    }
    ensureForegroundNotification();
    running = true;
    boolean explicitShow = ACTION_SHOW_OVERLAY.equals(action)
      || (intent != null && intent.getBooleanExtra(EXTRA_SHOW_OVERLAY, false));
    if (explicitShow && !MainActivity.isAppForeground()) {
      showOverlayChip();
    } else {
      removeOverlayChip();
    }
    return START_NOT_STICKY;
  }

  private void ensureForegroundNotification() {
    NotificationManager manager = getSystemService(NotificationManager.class);
    manager.createNotificationChannel(new NotificationChannel("live_voice", "DARK MASK AI Live voice", NotificationManager.IMPORTANCE_LOW));
    PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, LiveVoiceService.class).setAction(STOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    Notification notification = new Notification.Builder(this, "live_voice").setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle("DARK MASK AI · Live voice").setContentText("Speak while using other apps. Stop ends the call.")
      .setContentIntent(open).setOngoing(true).setCategory(Notification.CATEGORY_CALL)
      .addAction(new Notification.Action.Builder(null, "Stop", stop).build()).build();
    if (Build.VERSION.SDK_INT >= 30) startForeground(42, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    else startForeground(42, notification);
  }

  private void showOverlayChip() {
    if (MainActivity.isAppForeground() || !Settings.canDrawOverlays(this) || chip != null) return;
    try {
      windows = getSystemService(WindowManager.class);
      if (windows == null) return;
      chip = new LinearLayout(this);
      chip.setPadding(10, 6, 10, 6);
      chip.setBackgroundColor(0xe6090b16);
      Button back = new Button(this);
      back.setText("DARK MASK · live");
      back.setTextSize(11);
      back.setTextColor(0xff67e8f9);
      back.setBackgroundColor(0x00000000);
      back.setOnClickListener(v -> startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)));
      Button end = new Button(this);
      end.setText("Stop");
      end.setTextSize(11);
      end.setTextColor(0xfffda4af);
      end.setBackgroundColor(0x00000000);
      end.setOnClickListener(v -> end());
      chip.addView(back);
      chip.addView(end);
      WindowManager.LayoutParams layout = new WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
        PixelFormat.TRANSLUCENT
      );
      layout.gravity = Gravity.TOP | Gravity.END;
      layout.y = 70;
      windows.addView(chip, layout);
      overlayVisible = true;
    } catch (RuntimeException ignored) {
      chip = null;
      overlayVisible = false;
    }
  }

  private void removeOverlayChip() {
    if (chip != null && windows != null) {
      try { windows.removeView(chip); } catch (RuntimeException ignored) {}
    }
    chip = null;
    overlayVisible = false;
  }

  private void end() {
    running = false;
    removeOverlayChip();
    sendBroadcast(new Intent(STOP).setPackage(getPackageName()));
    stopForeground(true);
    stopSelf();
  }

  @Override public void onTaskRemoved(Intent root) { end(); }

  @Override public void onDestroy() {
    removeOverlayChip();
    running = false;
    super.onDestroy();
  }
}
