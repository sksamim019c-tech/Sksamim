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

/** Shared Android Keystore AES-GCM vault for the user's Gemini API key and encrypted Studio secrets. */
public final class KeyVault {
  private static final String KEY_ALIAS = "myraa.mobile.gemini.v1";
  private static final String STUDIO_KEY_ALIAS = "myraa.mobile.studio.secrets.v1";
  private static final String STUDIO_SECRET_INDEX_KEY = "studio_secret_names_v1";
  private static final String STUDIO_SECRET_CIPHER_PREFIX = "studio_secret_cipher_";
  private static final String STUDIO_SECRET_IV_PREFIX = "studio_secret_iv_";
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

  public static void writeKey(SharedPreferences.Editor edit, String key) throws Exception {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, secretKey());
    edit.putString("keyCipher", Base64.encodeToString(cipher.doFinal(key.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP))
      .putString("keyIv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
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
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, studioSecretKey());
    byte[] encrypted = cipher.doFinal(value.trim().getBytes(StandardCharsets.UTF_8));
    byte[] iv = cipher.getIV();

    synchronized (STUDIO_VAULT_LOCK) {
      Set<String> current = prefs.getStringSet(STUDIO_SECRET_INDEX_KEY, null);
      Set<String> updated = current == null ? new LinkedHashSet<String>() : new LinkedHashSet<String>(current);
      updated.add(safeName);
      prefs.edit()
        .putString(STUDIO_SECRET_CIPHER_PREFIX + safeName, Base64.encodeToString(encrypted, Base64.NO_WRAP))
        .putString(STUDIO_SECRET_IV_PREFIX + safeName, Base64.encodeToString(iv, Base64.NO_WRAP))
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
        .putStringSet(STUDIO_SECRET_INDEX_KEY, updated)
        .apply();
    }
    return true;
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
