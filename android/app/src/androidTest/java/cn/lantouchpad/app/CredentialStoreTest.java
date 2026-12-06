package cn.lantouchpad.app;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONObject;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class CredentialStoreTest {
    @Test public void encryptedStateSurvivesStoreReopening() throws Exception {
        Context context=ApplicationProvider.getApplicationContext();
        JSONObject before=new CredentialStore(context).load();
        try {
            new CredentialStore(context).save(new JSONObject().put("test-device","paired-test-device").put("test-credential","local-test-secret"));
            String raw=context.getSharedPreferences("encrypted_devices",Context.MODE_PRIVATE).getString("state","");
            assertFalse(raw.contains("paired-test-device")); assertFalse(raw.contains("local-test-secret"));
            JSONObject restored=new CredentialStore(context).load();
            assertEquals("paired-test-device",restored.getString("test-device")); assertEquals("local-test-secret",restored.getString("test-credential"));
        } finally { new CredentialStore(context).save(before); }
    }
}
