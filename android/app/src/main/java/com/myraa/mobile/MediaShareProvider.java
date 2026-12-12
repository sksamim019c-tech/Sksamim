package com.myraa.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.Locale;

/**
 * Lightweight vanilla ContentProvider (zero AndroidX dependency) serving temporary cached
 * .mp4 video clips to WhatsApp via content://com.myraa.mobile.mediashare/...
 */
public final class MediaShareProvider extends ContentProvider {
  public static final String AUTHORITY = "com.myraa.mobile.mediashare";
  public static final String CACHE_SUBDIR = "wa_videos";

  public static File getVideoCacheDir(Context context) {
    File dir = new File(context.getCacheDir(), CACHE_SUBDIR);
    if (!dir.exists()) {
      dir.mkdirs();
    }
    return dir;
  }

  public static Uri buildContentUri(File file) {
    String name = file == null ? "clip.mp4" : file.getName();
    return new Uri.Builder()
      .scheme("content")
      .authority(AUTHORITY)
      .appendPath(CACHE_SUBDIR)
      .appendPath(name)
      .build();
  }

  public static void grantReadPermissionToWhatsApp(Context context, Uri uri) {
    if (context == null || uri == null) return;
    try {
      context.grantUriPermission("com.whatsapp", uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
    } catch (Exception ignored) {}
    try {
      context.grantUriPermission("com.whatsapp.w4b", uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
    } catch (Exception ignored) {}
  }

  @Override
  public boolean onCreate() {
    return true;
  }

  private File resolveSafeFile(Uri uri) throws FileNotFoundException {
    Context ctx = getContext();
    if (ctx == null || uri == null) throw new FileNotFoundException("Context missing");
    java.util.List<String> segs = uri.getPathSegments();
    if (segs == null || segs.size() != 2 || !CACHE_SUBDIR.equals(segs.get(0))) {
      throw new FileNotFoundException("Unsupported path");
    }
    String rawName = segs.get(1);
    if (rawName == null || rawName.isEmpty() || rawName.contains("..") || rawName.contains("/") || rawName.contains("\\")) {
      throw new FileNotFoundException("Invalid filename");
    }
    try {
      File baseDir = getVideoCacheDir(ctx).getCanonicalFile();
      File target = new File(baseDir, rawName).getCanonicalFile();
      String basePath = baseDir.getPath();
      String targetPath = target.getPath();
      if (!targetPath.startsWith(basePath + File.separator)) {
        throw new FileNotFoundException("Traversal blocked");
      }
      if (!target.exists() || !target.isFile()) {
        throw new FileNotFoundException("File missing");
      }
      return target;
    } catch (FileNotFoundException fnf) {
      throw fnf;
    } catch (Exception e) {
      throw new FileNotFoundException("Resolution failed");
    }
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (mode != null && !mode.toLowerCase(Locale.ROOT).startsWith("r")) {
      throw new SecurityException("Read-only provider");
    }
    File f = resolveSafeFile(uri);
    return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public String getType(Uri uri) {
    String path = uri == null ? "" : String.valueOf(uri.getLastPathSegment()).toLowerCase(Locale.ROOT);
    if (path.endsWith(".mp4")) return "video/mp4";
    if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
    return "video/mp4";
  }

  @Override
  public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
    File f;
    try {
      f = resolveSafeFile(uri);
    } catch (FileNotFoundException e) {
      return new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
    }
    String[] cols = (projection != null && projection.length > 0)
      ? projection
      : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    MatrixCursor cursor = new MatrixCursor(cols, 1);
    Object[] row = new Object[cols.length];
    for (int i = 0; i < cols.length; i++) {
      if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
        row[i] = f.getName();
      } else if (OpenableColumns.SIZE.equals(cols[i])) {
        row[i] = Long.valueOf(f.length());
      } else {
        row[i] = null;
      }
    }
    cursor.addRow(row);
    return cursor;
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) {
    throw new UnsupportedOperationException("Read-only provider");
  }

  @Override
  public int delete(Uri uri, String selection, String[] selectionArgs) {
    return 0;
  }

  @Override
  public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
    return 0;
  }
}
