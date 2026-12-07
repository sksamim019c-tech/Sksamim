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
import java.io.IOException;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Pure framework ContentProvider serving synthesized AI voice reply audio (.m4a / .wav)
 * read-only to WhatsApp via Intent.ACTION_SEND URI permissions.
 */
public final class VoiceAudioContentProvider extends ContentProvider {
  public static final String AUTHORITY = "com.myraa.mobile.voiceaudio";
  public static final String DIR_NAME = "wa_voice_replies";
  private static final Pattern SAFE_NAME = Pattern.compile("^[A-Za-z0-9_.-]{1,120}\\.(m4a|wav)$");
  private static final String[] DEFAULT_PROJECTION = new String[] {
    OpenableColumns.DISPLAY_NAME,
    OpenableColumns.SIZE
  };

  public static File getAudioDirectory(Context context) {
    File dir = new File(context.getCacheDir(), DIR_NAME);
    if (!dir.exists()) {
      dir.mkdirs();
    }
    return dir;
  }

  public static boolean isSafeFileName(String fileName) {
    if (fileName == null || fileName.contains("..") || fileName.contains("/") || fileName.contains("\\")) {
      return false;
    }
    return SAFE_NAME.matcher(fileName).matches();
  }

  public static Uri buildContentUri(String fileName) {
    return new Uri.Builder()
      .scheme("content")
      .authority(AUTHORITY)
      .appendPath(fileName)
      .build();
  }

  public static File resolveSafeFile(Context context, String fileName) {
    if (context == null || !isSafeFileName(fileName)) return null;
    try {
      File root = getAudioDirectory(context).getCanonicalFile();
      File target = new File(root, fileName).getCanonicalFile();
      File parent = target.getParentFile();
      if (parent == null || !parent.equals(root)) {
        return null;
      }
      return target;
    } catch (IOException ignored) {
      return null;
    }
  }

  private File resolveFromUri(Uri uri) {
    if (uri == null || getContext() == null) return null;
    if (!AUTHORITY.equals(uri.getAuthority())) return null;
    String seg = uri.getLastPathSegment();
    return resolveSafeFile(getContext(), seg);
  }

  @Override
  public boolean onCreate() {
    return true;
  }

  @Override
  public String getType(Uri uri) {
    if (uri == null) return null;
    String seg = uri.getLastPathSegment();
    if (seg == null) return null;
    String lower = seg.toLowerCase(Locale.ROOT);
    if (lower.endsWith(".m4a")) return "audio/mp4";
    if (lower.endsWith(".wav")) return "audio/wav";
    return null;
  }

  @Override
  public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
    File file = resolveFromUri(uri);
    if (file == null || !file.exists() || !file.isFile()) {
      return null;
    }
    String[] cols = (projection != null && projection.length > 0) ? projection : DEFAULT_PROJECTION;
    MatrixCursor cursor = new MatrixCursor(cols, 1);
    Object[] row = new Object[cols.length];
    for (int i = 0; i < cols.length; i++) {
      if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
        row[i] = file.getName();
      } else if (OpenableColumns.SIZE.equals(cols[i])) {
        row[i] = file.length();
      } else {
        row[i] = null;
      }
    }
    cursor.addRow(row);
    return cursor;
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (mode != null && !"r".equals(mode)) {
      throw new SecurityException("Read-only voice audio provider.");
    }
    File file = resolveFromUri(uri);
    if (file == null || !file.exists() || !file.isFile()) {
      throw new FileNotFoundException("Voice audio clip not found.");
    }
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) {
    throw new UnsupportedOperationException("Insert not supported.");
  }

  @Override
  public int delete(Uri uri, String selection, String[] selectionArgs) {
    throw new UnsupportedOperationException("Delete not supported.");
  }

  @Override
  public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
    throw new UnsupportedOperationException("Update not supported.");
  }
}
