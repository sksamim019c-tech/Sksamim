package com.myraa.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Foreground Service keeping background WhatsApp Auto-Reply responsive when MYRAA is minimized.
 * Immediately stops itself and clears its notification when Auto-Reply is switched OFF.
 */
public final class AutoReplyForegroundService extends Service {
  public static final String ACTION_STOP = "com.myraa.mobile.STOP_AUTOREPLY";
  public static final String ACTION_STATE_CHANGED = "com.myraa.mobile.AUTOREPLY_FG_CHANGED";
  private static final String CHANNEL_ID = "myraa_autoreply_fg";
  private static final int NOTIFICATION_ID = 73;

  public static volatile boolean running;

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    final SharedPreferences prefs = getSharedPreferences(AutoReplyBrain.PREFS_NAME, MODE_PRIVATE);

    if (intent != null && ACTION_STOP.equals(intent.getAction())) {
      prefs.edit()
        .putBoolean("whatsappAutoReplyEnabled", false)
        .putBoolean(AutoReplyBrain.KEY_VOICE_AUTOREPLY_ENABLED, false)
        .commit();
      stopImmediately();
      return START_NOT_STICKY;
    }

    final boolean anyReplyEnabled = prefs.getBoolean("whatsappAutoReplyEnabled", true)
      || AutoReplyBrain.isVoiceAutoReplyEnabled(prefs);
    if (!anyReplyEnabled || !AutoReplyBrain.isBackgroundServiceEnabled(prefs)) {
      stopImmediately();
      return START_NOT_STICKY;
    }

    final boolean paused = AutoReplyBrain.isAutoReplyPaused(prefs);
    final boolean voiceOn = AutoReplyBrain.isVoiceAutoReplyEnabled(prefs);
    NotificationManager manager = getSystemService(NotificationManager.class);
    if (manager != null) {
      manager.createNotificationChannel(new NotificationChannel(
        CHANNEL_ID,
        "DARK MASK AI Auto-Reply Background",
        NotificationManager.IMPORTANCE_LOW
      ));
    }

    PendingIntent openApp = PendingIntent.getActivity(
      this,
      10,
      new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );
    PendingIntent turnOff = PendingIntent.getService(
      this,
      11,
      new Intent(this, AutoReplyForegroundService.class).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
    );

    Notification notification = new Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(paused ? "DARK MASK AI Auto-Reply Paused" : "DARK MASK AI Auto-Reply Active")
      .setContentText(paused
        ? "WhatsApp auto-replies are paused until you resume."
        : (voiceOn
          ? "DARK MASK AI Text & Voice Auto-Reply stays ready in background."
          : "DARK MASK AI stays ready to reply in the background."))
      .setContentIntent(openApp)
      .setOngoing(true)
      .addAction(new Notification.Action.Builder(null, "Turn Off", turnOff).build())
      .build();

    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      } else {
        startForeground(NOTIFICATION_ID, notification);
      }
      running = true;
      broadcastState();
      return START_STICKY;
    } catch (RuntimeException error) {
      stopImmediately();
      return START_NOT_STICKY;
    }
  }

  private void stopImmediately() {
    running = false;
    broadcastState();
    try { stopForeground(true); } catch (Exception ignored) {}
    stopSelf();
  }

  private void broadcastState() {
    try {
      sendBroadcast(new Intent(ACTION_STATE_CHANGED).setPackage(getPackageName()));
    } catch (Exception ignored) {}
  }

  @Override
  public void onDestroy() {
    running = false;
    broadcastState();
    super.onDestroy();
  }
}
