package com.myraa.mobile;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Parcelable;
import android.provider.MediaStore;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Resolves full-resolution original WhatsApp photos and audio voice notes cleanly,
 * waiting briefly for media downloads and scaling images only when above 2048px.
 */
public final class WhatsAppMediaResolver {
  public static final int MAX_IMAGE_SIDE_PX = 2048;
  public static final int JPEG_QUALITY = 90;
  public static final int MAX_IMAGE_BYTES = 3500 * 1024;
  public static final int MAX_AUDIO_BYTES = 8 * 1024 * 1024;

  public static final class ResolvedMedia {
    public final String base64;
    public final String mimeType;
    public final int origWidth;
    public final int origHeight;
    public final int sentWidth;
    public final int sentHeight;
    public final boolean fullImage;
    public final String source;
    public final String failureReason;

    public ResolvedMedia(
        String base64,
        String mimeType,
        int origWidth,
        int origHeight,
        int sentWidth,
        int sentHeight,
        boolean fullImage,
        String source,
        String failureReason) {
      this.base64 = base64;
      this.mimeType = mimeType == null ? "image/jpeg" : mimeType;
      this.origWidth = origWidth;
      this.origHeight = origHeight;
      this.sentWidth = sentWidth;
      this.sentHeight = sentHeight;
      this.fullImage = fullImage;
      this.source = source == null ? "" : source;
      this.failureReason = failureReason == null ? "" : failureReason;
    }

    public boolean hasData() {
      return base64 != null && !base64.isEmpty();
    }
  }

  private WhatsAppMediaResolver() {}

  public static ResolvedMedia resolvePhoto(Context context, Uri mediaUri, Bundle extras, long msgTimestamp, String dataUriType) {
    ResolvedMedia uriMedia = null;
    if (mediaUri != null && context != null) {
      uriMedia = readAndWaitForImageUri(context, mediaUri, dataUriType);
    }

    boolean uriLooksFull = uriMedia != null && uriMedia.hasData()
      && Math.max(uriMedia.origWidth, uriMedia.origHeight) >= 960;
    if (uriLooksFull) {
      return uriMedia;
    }

    ResolvedMedia folderMedia = findLatestWhatsAppImageFile(context, msgTimestamp);
    if (folderMedia != null && folderMedia.hasData()) {
      if (uriMedia == null || !uriMedia.hasData()
          || Math.max(folderMedia.origWidth, folderMedia.origHeight) > Math.max(uriMedia.origWidth, uriMedia.origHeight)) {
        return folderMedia;
      }
    }

    if (uriMedia != null && uriMedia.hasData()) {
      return uriMedia;
    }

    if (extras != null) {
      try {
        Parcelable pic = extras.getParcelable(android.app.Notification.EXTRA_PICTURE);
        if (pic instanceof Bitmap) {
          return encodeBitmap((Bitmap) pic, "notification_thumbnail", false);
        }
      } catch (Exception ignored) {}
    }
    return null;
  }

  public static ResolvedMedia resolveRecentWhatsAppPhotoFallback(Context context, long referenceTimeMs) {
    return findLatestWhatsAppImageFile(context, referenceTimeMs);
  }

  private static ResolvedMedia readAndWaitForImageUri(Context context, Uri uri, String dataUriType) {
    long deadline = System.currentTimeMillis() + 2400L;
    byte[] lastBytes = null;
    int lastLen = -1;
    while (System.currentTimeMillis() <= deadline) {
      byte[] bytes = readUriBytes(context, uri, 12 * 1024 * 1024);
      if (bytes != null && bytes.length > 0) {
        if (bytes.length == lastLen || bytes.length > 16384) {
          lastBytes = bytes;
          break;
        }
        lastLen = bytes.length;
        lastBytes = bytes;
      }
      try {
        Thread.sleep(220L);
      } catch (InterruptedException ignored) {
        break;
      }
    }
    if (lastBytes == null || lastBytes.length == 0) {
      return null;
    }

    // Preserve animated WebP stickers raw if small, otherwise decode bitmap at high resolution.
    if ("image/webp".equals(dataUriType) && lastBytes.length <= 800 * 1024) {
      BitmapFactory.Options opts = new BitmapFactory.Options();
      opts.inJustDecodeBounds = true;
      BitmapFactory.decodeByteArray(lastBytes, 0, lastBytes.length, opts);
      int ow = Math.max(0, opts.outWidth);
      int oh = Math.max(0, opts.outHeight);
      return new ResolvedMedia(
        Base64.encodeToString(lastBytes, Base64.NO_WRAP),
        "image/webp",
        ow, oh, ow, oh,
        true,
        "uri_webp",
        ""
      );
    }

    return decodeBytesHighRes(lastBytes, "uri", true);
  }

  private static ResolvedMedia findLatestWhatsAppImageFile(Context context, long msgTimestamp) {
    long refTime = msgTimestamp > 0L ? msgTimestamp : System.currentTimeMillis();
    List<File> dirs = collectWhatsAppMediaDirs();
    File bestFile = null;
    long bestScore = Long.MAX_VALUE;
    long minAcceptableTime = refTime - 120000L;
    long maxAcceptableTime = System.currentTimeMillis() + 15000L;

    for (int d = 0; d < dirs.size(); d++) {
      File dir = dirs.get(d);
      if (dir == null || !dir.isDirectory() || !dir.canRead()) continue;
      File[] files = dir.listFiles();
      if (files == null) continue;
      for (int i = 0; i < files.length; i++) {
        File f = files[i];
        if (f == null || !f.isFile()) continue;
        String name = f.getName().toLowerCase(Locale.ROOT);
        if (name.startsWith(".") || (!name.endsWith(".jpg") && !name.endsWith(".jpeg") && !name.endsWith(".png") && !name.endsWith(".webp"))) {
          continue;
        }
        long mod = f.lastModified();
        if (mod < minAcceptableTime || mod > maxAcceptableTime) continue;
        long delta = Math.abs(mod - refTime);
        if (delta < bestScore) {
          bestScore = delta;
          bestFile = f;
        }
      }
    }

    if (bestFile != null) {
      waitUntilFileStable(bestFile, 2200L);
      byte[] bytes = readFileBytes(bestFile, 16 * 1024 * 1024);
      if (bytes != null && bytes.length > 0) {
        ResolvedMedia decoded = decodeBytesHighRes(bytes, "whatsapp_media_folder", true);
        if (decoded != null && decoded.hasData()) return decoded;
      }
    }

    if (context != null) {
      return findLatestImageInMediaStore(context, refTime);
    }
    return null;
  }

  private static List<File> collectWhatsAppMediaDirs() {
    List<File> dirs = new ArrayList<>();
    File ext = Environment.getExternalStorageDirectory();
    if (ext == null) return dirs;
    String[] relPaths = new String[] {
      "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Images",
      "WhatsApp/Media/WhatsApp Images",
      "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Images",
      "WhatsApp Business/Media/WhatsApp Business Images",
      "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents",
      "WhatsApp/Media/WhatsApp Documents",
      "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Documents",
      "WhatsApp Business/Media/WhatsApp Business Documents"
    };
    for (int i = 0; i < relPaths.length; i++) {
      File dir = new File(ext, relPaths[i]);
      if (dir.isDirectory()) dirs.add(dir);
    }
    return dirs;
  }

  private static ResolvedMedia findLatestImageInMediaStore(Context context, long refTimeMs) {
    if (context == null) return null;
    Cursor cursor = null;
    try {
      ContentResolver cr = context.getContentResolver();
      String[] projection = new String[] {
        MediaStore.Images.Media._ID,
        MediaStore.Images.Media.DISPLAY_NAME,
        MediaStore.Images.Media.DATE_MODIFIED,
        MediaStore.Images.Media.RELATIVE_PATH
      };
      long minSec = (refTimeMs - 120000L) / 1000L;
      String selection = MediaStore.Images.Media.DATE_MODIFIED + " >= ?";
      String[] args = new String[] { String.valueOf(Math.max(0L, minSec)) };
      cursor = cr.query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        projection,
        selection,
        args,
        MediaStore.Images.Media.DATE_MODIFIED + " DESC"
      );
      if (cursor == null) return null;
      int checked = 0;
      while (cursor.moveToNext() && checked < 8) {
        checked++;
        String relPath = "";
        int relIdx = cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH);
        if (relIdx >= 0 && !cursor.isNull(relIdx)) relPath = String.valueOf(cursor.getString(relIdx)).toLowerCase(Locale.ROOT);
        String disp = "";
        int dispIdx = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
        if (dispIdx >= 0 && !cursor.isNull(dispIdx)) disp = String.valueOf(cursor.getString(dispIdx)).toLowerCase(Locale.ROOT);
        if (relPath.contains("/sent") || relPath.contains("\\sent")) continue;
        boolean looksWhatsApp = relPath.contains("whatsapp") || disp.startsWith("img-") || disp.contains("wa");
        if (!looksWhatsApp && checked > 1) continue;
        long id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID));
        Uri itemUri = Uri.withAppendedPath(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, String.valueOf(id));
        byte[] bytes = readUriBytes(context, itemUri, 16 * 1024 * 1024);
        if (bytes != null && bytes.length > 0) {
          ResolvedMedia decoded = decodeBytesHighRes(bytes, "mediastore", true);
          if (decoded != null && decoded.hasData()) return decoded;
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (cursor != null) {
        try { cursor.close(); } catch (Exception ignored) {}
      }
    }
    return null;
  }

  private static void waitUntilFileStable(File file, long timeoutMs) {
    long deadline = System.currentTimeMillis() + timeoutMs;
    long prevSize = -1L;
    while (System.currentTimeMillis() <= deadline) {
      long size = file.length();
      if (size > 0L && size == prevSize) {
        return;
      }
      prevSize = size;
      try {
        Thread.sleep(200L);
      } catch (InterruptedException ignored) {
        return;
      }
    }
  }

  public static ResolvedMedia decodeBytesHighRes(byte[] bytes, String source, boolean markFullIfLarge) {
    if (bytes == null || bytes.length == 0) return null;
    try {
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
      int rawW = bounds.outWidth;
      int rawH = bounds.outHeight;
      if (rawW <= 0 || rawH <= 0) return null;

      int sampleSize = 1;
      while ((rawW / sampleSize) > 4096 || (rawH / sampleSize) > 4096) {
        sampleSize *= 2;
      }
      BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
      decodeOpts.inSampleSize = sampleSize;
      decodeOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
      Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decodeOpts);
      if (decoded == null) return null;

      int orientation = readExifRotationDegrees(bytes);
      if (orientation != 0) {
        Matrix matrix = new Matrix();
        matrix.postRotate(orientation);
        Bitmap rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.getWidth(), decoded.getHeight(), matrix, true);
        if (rotated != decoded) {
          decoded.recycle();
          decoded = rotated;
        }
      }

      boolean isFull = markFullIfLarge && (Math.max(decoded.getWidth(), decoded.getHeight()) >= 720 || !"notification_thumbnail".equals(source));
      return encodeBitmapWithOrig(decoded, rawW, rawH, source, isFull);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static int readExifRotationDegrees(byte[] bytes) {
    if (Build.VERSION.SDK_INT < 24 || bytes == null) return 0;
    try (java.io.ByteArrayInputStream bais = new java.io.ByteArrayInputStream(bytes)) {
      ExifInterface exif = new ExifInterface(bais);
      int orient = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
      if (orient == ExifInterface.ORIENTATION_ROTATE_90) return 90;
      if (orient == ExifInterface.ORIENTATION_ROTATE_180) return 180;
      if (orient == ExifInterface.ORIENTATION_ROTATE_270) return 270;
    } catch (Exception ignored) {}
    return 0;
  }

  public static ResolvedMedia encodeBitmap(Bitmap bmp, String source, boolean fullImage) {
    if (bmp == null || bmp.isRecycled()) return null;
    return encodeBitmapWithOrig(bmp, bmp.getWidth(), bmp.getHeight(), source, fullImage);
  }

  private static ResolvedMedia encodeBitmapWithOrig(Bitmap bmp, int origW, int origH, String source, boolean fullImage) {
    if (bmp == null || bmp.isRecycled()) return null;
    int w = bmp.getWidth();
    int h = bmp.getHeight();
    if (w <= 0 || h <= 0) return null;

    Bitmap target = bmp;
    boolean createdScaled = false;
    Bitmap flattened = null;
    try {
      // Only resize if longest side > 2048 px.
      if (w > MAX_IMAGE_SIDE_PX || h > MAX_IMAGE_SIDE_PX) {
        float scale = Math.min((float) MAX_IMAGE_SIDE_PX / (float) w, (float) MAX_IMAGE_SIDE_PX / (float) h);
        int nw = Math.max(1, Math.round(w * scale));
        int nh = Math.max(1, Math.round(h * scale));
        target = Bitmap.createScaledBitmap(bmp, nw, nh, true);
        createdScaled = target != bmp;
      }

      int sentW = target.getWidth();
      int sentH = target.getHeight();
      Bitmap toCompress = target;
      if (target.hasAlpha()) {
        flattened = Bitmap.createBitmap(sentW, sentH, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(flattened);
        canvas.drawColor(Color.WHITE);
        canvas.drawBitmap(target, 0f, 0f, null);
        toCompress = flattened;
      }

      int[] qualities = new int[] { JPEG_QUALITY, 86, 82 };
      byte[] outBytes = null;
      for (int q = 0; q < qualities.length; q++) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        toCompress.compress(Bitmap.CompressFormat.JPEG, qualities[q], baos);
        byte[] candidate = baos.toByteArray();
        if (candidate.length > 0 && candidate.length <= MAX_IMAGE_BYTES) {
          outBytes = candidate;
          break;
        }
        if (q == qualities.length - 1 && candidate.length > 0) {
          outBytes = candidate;
        }
      }
      if (outBytes == null || outBytes.length == 0) return null;
      boolean resolvedFull = fullImage && Math.max(sentW, sentH) >= 720;
      return new ResolvedMedia(
        Base64.encodeToString(outBytes, Base64.NO_WRAP),
        "image/jpeg",
        origW,
        origH,
        sentW,
        sentH,
        resolvedFull,
        source,
        ""
      );
    } catch (Exception ignored) {
      return null;
    } finally {
      if (flattened != null && !flattened.isRecycled()) {
        flattened.recycle();
      }
      if (createdScaled && target != null && !target.isRecycled()) {
        target.recycle();
      }
    }
  }

  public static String[] readAudioUriWithWait(Context context, Uri uri, String rawMimeType) {
    if (context == null || uri == null) return null;
    long deadline = System.currentTimeMillis() + 2500L;
    byte[] audioBytes = null;
    while (System.currentTimeMillis() <= deadline) {
      byte[] candidate = readUriBytes(context, uri, MAX_AUDIO_BYTES + 1);
      if (candidate != null && candidate.length > 0) {
        if (candidate.length > MAX_AUDIO_BYTES) {
          return new String[] { "", "audio/ogg", "too long" };
        }
        audioBytes = candidate;
        break;
      }
      try {
        Thread.sleep(200L);
      } catch (InterruptedException ignored) {
        break;
      }
    }
    if (audioBytes == null || audioBytes.length == 0) return null;
    String cleanMime = rawMimeType == null ? "" : rawMimeType.trim().toLowerCase(Locale.ROOT);
    if (cleanMime.isEmpty()) {
      try {
        String crMime = context.getContentResolver().getType(uri);
        if (crMime != null) cleanMime = crMime.trim().toLowerCase(Locale.ROOT);
      } catch (Exception ignored) {}
    }
    int semi = cleanMime.indexOf(';');
    if (semi > 0) cleanMime = cleanMime.substring(0, semi).trim();
    if ("audio/opus".equals(cleanMime) || !cleanMime.startsWith("audio/")) cleanMime = "audio/ogg";
    return new String[] { Base64.encodeToString(audioBytes, Base64.NO_WRAP), cleanMime, "" };
  }

  private static byte[] readUriBytes(Context context, Uri uri, int maxBytes) {
    if (context == null || uri == null || maxBytes <= 0) return null;
    try (InputStream is = context.getContentResolver().openInputStream(uri)) {
      if (is == null) return null;
      return readStreamLimited(is, maxBytes);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static byte[] readFileBytes(File file, int maxBytes) {
    if (file == null || !file.isFile() || !file.canRead()) return null;
    try (InputStream is = new FileInputStream(file)) {
      return readStreamLimited(is, maxBytes);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static byte[] readStreamLimited(InputStream is, int maxBytes) {
    try {
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int total = 0;
      int n;
      while ((n = is.read(buf)) != -1) {
        total += n;
        if (total > maxBytes) return null;
        baos.write(buf, 0, n);
      }
      return baos.toByteArray();
    } catch (Exception ignored) {
      return null;
    }
  }
}
