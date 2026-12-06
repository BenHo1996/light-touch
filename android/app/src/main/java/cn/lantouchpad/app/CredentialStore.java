package cn.lantouchpad.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

public final class CredentialStore {
    private static final String ALIAS="lan-touchpad-device-state-v1";
    private final SharedPreferences preferences;
    public CredentialStore(Context context) { preferences=context.getSharedPreferences("encrypted_devices",Context.MODE_PRIVATE); }
    private SecretKey key(boolean create) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        if (!create) throw new IllegalStateException("手机凭据密钥不可用，请重新配对。");
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).setUserAuthenticationRequired(false).build());
        return generator.generateKey();
    }
    public synchronized JSONObject load() throws Exception {
        String encrypted=preferences.getString("state",null);
        if (encrypted==null) return new JSONObject();
        JSONObject saved=new JSONObject(encrypted);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(saved.getString("iv"),Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(saved.getString("data"),Base64.NO_WRAP)),StandardCharsets.UTF_8));
    }
    public synchronized void save(JSONObject state) throws Exception {
        byte[] text=state.toString().getBytes(StandardCharsets.UTF_8);
        if (text.length>262144) throw new IllegalArgumentException("设备配置内容过大。");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,key(true));
        JSONObject saved=new JSONObject().put("v",1).put("iv",Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)).put("data",Base64.encodeToString(cipher.doFinal(text),Base64.NO_WRAP));
        if (!preferences.edit().putString("state",saved.toString()).commit()) throw new IllegalStateException("无法保存设备凭据，请检查手机存储空间。");
    }
}
