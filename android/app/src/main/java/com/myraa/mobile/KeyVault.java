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

/** Shared Android Keystore AES-GCM vault for the user's Gemini API key. */
public final class KeyVault {
  private static final String KEY_ALIAS = "myraa.mobile.gemini.v1";

  private KeyVault() {}

  private static SecretKey secretKey() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(KEY_ALIAS)) {
      return (SecretKey) store.getKey(KEY_ALIAS, null);
    }
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(
        KEY_ALIAS,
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
}
