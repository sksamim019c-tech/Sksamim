package com.myraa.mobile;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Shared Android Keystore AES-GCM vault for the user's Gemini API key and encrypted provider/Studio secrets. */
public final class KeyVault {
  public static final String SERVICE_GEMINI = "gemini";
  public static final String SERVICE_GOOGLE_PLACES = "google_places";
  public static final String SERVICE_YOUTUBE_DATA = "youtube_data";
  public static final String SERVICE_FOURSQUARE = "foursquare";
  public static final String SERVICE_UNSPLASH = "unsplash";
  public static final String SERVICE_PEXELS = "pexels";
  public static final String SERVICE_PIXABAY = "pixabay";
  public static final String SERVICE_GIPHY = "giphy";
  public static final String SERVICE_TENOR = "tenor";

  private static final String KEY_ALIAS = "myraa.mobile.gemini.v1";
  private static final String STUDIO_KEY_ALIAS = "myraa.mobile.studio.secrets.v1";
  private static final String STUDIO_SECRET_INDEX_KEY = "studio_secret_names_v1";
  private static final String STUDIO_SECRET_CIPHER_PREFIX = "studio_secret_cipher_";
  private static final String STUDIO_SECRET_IV_PREFIX = "studio_secret_iv_";
  private static final String STUDIO_SECRET_LAST4_PREFIX = "studio_secret_last4_";
  private static final String SERVICE_NEEDED_PREFIX = "provider_needed_";
  private static final String SERVICE_TEST_STATUS_PREFIX = "provider_test_status_";
  private static final String SERVICE_TEST_REASON_PREFIX = "provider_test_reason_";
  private static final Object STUDIO_VAULT_LOCK = new Object();

  private KeyVault() {}

  private static SecretKey secretKey() throws Exception {
    return getOrCreateAliasKey(KEY_ALIAS);
  }

  private static SecretKey studioSecretKey() throws Exception {
    return getOrCreateAliasKey(STUDIO_KEY_ALIAS);
  }

  private static SecretKey getOrCreateAliasKey(String alias) throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(alias)) {
      return (SecretKey) store.getKey(alias, null);
    }
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(
        alias,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .build());
    return generator.generateKey();
  }

  public static String extractLast4Only(String key) {
    if (key == null) return "";
    String clean = key.trim();
    if (clean.isEmpty()) return "";
    if (clean.length() <= 4) return clean;
    return clean.substring(clean.length() - 4);
  }

  public static void writeKey(SharedPreferences.Editor edit, String key) throws Exception {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, secretKey());
    edit.putString("keyCipher", Base64.encodeToString(cipher.doFinal(key.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP))
      .putString("keyIv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
      .putString("keyLast4", extractLast4Only(key));
  }

  public static String readKey(SharedPreferences prefs) throws Exception {
    if (prefs == null || !prefs.contains("keyCipher")) return "";
    String ivRaw = prefs.getString("keyIv", "");
    String cipherRaw = prefs.getString("keyCipher", "");
    if (ivRaw == null || ivRaw.isEmpty() || cipherRaw == null || cipherRaw.isEmpty()) return "";
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(ivRaw, Base64.NO_WRAP)));
    return new String(cipher.doFinal(Base64.decode(cipherRaw, Base64.NO_WRAP)), StandardCharsets.UTF_8);
  }

  public static String getPrimaryGeminiLast4(SharedPreferences prefs) {
    if (prefs == null || !prefs.contains("keyCipher")) return "";
    String cached = prefs.getString("keyLast4", "");
    if (cached != null && !cached.isEmpty()) return cached;
    try {
      String raw = readKey(prefs);
      String last4 = extractLast4Only(raw);
      if (!last4.isEmpty()) prefs.edit().putString("keyLast4", last4).apply();
      return last4;
    } catch (Exception ignored) {
      return "";
    }
  }

  public static String sanitizeSecretName(String raw) {
    if (raw == null) return "custom_api";
    String clean = raw.trim().toLowerCase(Locale.ROOT)
      .replaceAll("[^a-z0-9._-]+", "_")
      .replaceAll("^_+|_+$", "");
    if (clean.length() > 48) clean = clean.substring(0, 48);
    return clean.isEmpty() ? "custom_api" : clean;
  }

  public static void writeNamedSecret(SharedPreferences prefs, String name, String value) throws Exception {
    if (prefs == null || value == null || value.trim().isEmpty()) {
      throw new IllegalArgumentException("Empty secret value");
    }
    String safeName = sanitizeSecretName(name);
    String trimmed = value.trim();
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, studioSecretKey());
    byte[] encrypted = cipher.doFinal(trimmed.getBytes(StandardCharsets.UTF_8));
    byte[] iv = cipher.getIV();

    synchronized (STUDIO_VAULT_LOCK) {
      Set<String> current = prefs.getStringSet(STUDIO_SECRET_INDEX_KEY, null);
      Set<String> updated = current == null ? new LinkedHashSet<String>() : new LinkedHashSet<String>(current);
      updated.add(safeName);
      prefs.edit()
        .putString(STUDIO_SECRET_CIPHER_PREFIX + safeName, Base64.encodeToString(encrypted, Base64.NO_WRAP))
        .putString(STUDIO_SECRET_IV_PREFIX + safeName, Base64.encodeToString(iv, Base64.NO_WRAP))
        .putString(STUDIO_SECRET_LAST4_PREFIX + safeName, extractLast4Only(trimmed))
        .putBoolean(SERVICE_NEEDED_PREFIX + safeName, false)
        .remove(SERVICE_TEST_STATUS_PREFIX + safeName)
        .remove(SERVICE_TEST_REASON_PREFIX + safeName)
        .putStringSet(STUDIO_SECRET_INDEX_KEY, updated)
        .apply();
    }
  }

  public static String readNamedSecret(SharedPreferences prefs, String name) throws Exception {
    if (prefs == null) return "";
    String safeName = sanitizeSecretName(name);
    String cipherRaw = prefs.getString(STUDIO_SECRET_CIPHER_PREFIX + safeName, "");
    String ivRaw = prefs.getString(STUDIO_SECRET_IV_PREFIX + safeName, "");
    if (cipherRaw == null || cipherRaw.isEmpty() || ivRaw == null || ivRaw.isEmpty()) return "";
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, studioSecretKey(), new GCMParameterSpec(128, Base64.decode(ivRaw, Base64.NO_WRAP)));
    return new String(cipher.doFinal(Base64.decode(cipherRaw, Base64.NO_WRAP)), StandardCharsets.UTF_8);
  }

  public static String getNamedSecretLast4(SharedPreferences prefs, String name) {
    if (prefs == null || !hasNamedSecret(prefs, name)) return "";
    String safeName = sanitizeSecretName(name);
    String cached = prefs.getString(STUDIO_SECRET_LAST4_PREFIX + safeName, "");
    if (cached != null && !cached.isEmpty()) return cached;
    try {
      String raw = readNamedSecret(prefs, safeName);
      String last4 = extractLast4Only(raw);
      if (!last4.isEmpty()) prefs.edit().putString(STUDIO_SECRET_LAST4_PREFIX + safeName, last4).apply();
      return last4;
    } catch (Exception ignored) {
      return "";
    }
  }

  public static boolean hasNamedSecret(SharedPreferences prefs, String name) {
    if (prefs == null) return false;
    String safeName = sanitizeSecretName(name);
    String cipherRaw = prefs.getString(STUDIO_SECRET_CIPHER_PREFIX + safeName, "");
    String ivRaw = prefs.getString(STUDIO_SECRET_IV_PREFIX + safeName, "");
    return cipherRaw != null && !cipherRaw.isEmpty() && ivRaw != null && !ivRaw.isEmpty();
  }

  public static boolean deleteNamedSecret(SharedPreferences prefs, String name) {
    if (prefs == null) return false;
    String safeName = sanitizeSecretName(name);
    synchronized (STUDIO_VAULT_LOCK) {
      Set<String> current = prefs.getStringSet(STUDIO_SECRET_INDEX_KEY, null);
      Set<String> updated = current == null ? new LinkedHashSet<String>() : new LinkedHashSet<String>(current);
      updated.remove(safeName);
      prefs.edit()
        .remove(STUDIO_SECRET_CIPHER_PREFIX + safeName)
        .remove(STUDIO_SECRET_IV_PREFIX + safeName)
        .remove(STUDIO_SECRET_LAST4_PREFIX + safeName)
        .remove(SERVICE_TEST_STATUS_PREFIX + safeName)
        .remove(SERVICE_TEST_REASON_PREFIX + safeName)
        .putStringSet(STUDIO_SECRET_INDEX_KEY, updated)
        .apply();
    }
    return true;
  }

  public static void setServiceNeeded(SharedPreferences prefs, String service, boolean needed) {
    if (prefs == null || service == null) return;
    String safeName = sanitizeSecretName(service);
    if (needed && hasNamedSecret(prefs, safeName)) return;
    prefs.edit().putBoolean(SERVICE_NEEDED_PREFIX + safeName, needed).apply();
  }

  public static boolean isServiceNeeded(SharedPreferences prefs, String service) {
    if (prefs == null || service == null) return false;
    String safeName = sanitizeSecretName(service);
    return !hasNamedSecret(prefs, safeName) && prefs.getBoolean(SERVICE_NEEDED_PREFIX + safeName, false);
  }

  public static void setServiceTestStatus(SharedPreferences prefs, String service, String status, String reason) {
    if (prefs == null || service == null) return;
    String safeName = sanitizeSecretName(service);
    prefs.edit()
      .putString(SERVICE_TEST_STATUS_PREFIX + safeName, status == null ? "" : status)
      .putString(SERVICE_TEST_REASON_PREFIX + safeName, reason == null ? "" : reason)
      .apply();
  }

  public static String getServiceTestStatus(SharedPreferences prefs, String service) {
    if (prefs == null || service == null) return "";
    return prefs.getString(SERVICE_TEST_STATUS_PREFIX + sanitizeSecretName(service), "");
  }

  public static String getServiceTestReason(SharedPreferences prefs, String service) {
    if (prefs == null || service == null) return "";
    return prefs.getString(SERVICE_TEST_REASON_PREFIX + sanitizeSecretName(service), "");
  }

  public static List<String> listNamedSecretNames(SharedPreferences prefs) {
    if (prefs == null) return Collections.emptyList();
    synchronized (STUDIO_VAULT_LOCK) {
      Set<String> current = prefs.getStringSet(STUDIO_SECRET_INDEX_KEY, null);
      if (current == null || current.isEmpty()) return Collections.emptyList();
      ArrayList<String> valid = new ArrayList<String>();
      for (String entry : current) {
        if (entry != null && !entry.isEmpty() && hasNamedSecret(prefs, entry)) {
          valid.add(entry);
        }
      }
      return valid;
    }
  }
}
