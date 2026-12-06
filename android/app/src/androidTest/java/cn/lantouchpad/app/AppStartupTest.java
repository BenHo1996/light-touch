package cn.lantouchpad.app;

import android.webkit.WebView;
import android.view.View;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class AppStartupTest {
    @Test public void bundledAppLoadsNativeStorageWithoutServer() throws Exception {
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)) {
            boolean ready=false;
            for(int i=0;i<80;i++) {
                CountDownLatch done=new CountDownLatch(1); AtomicReference<String> result=new AtomicReference<>();
                scenario.onActivity(activity->{
                    try {
                        Field field=MainActivity.class.getDeclaredField("web"); field.setAccessible(true); WebView web=(WebView)field.get(activity);
                        web.evaluateJavascript("Boolean(document.querySelector('#client-origin')?.textContent.includes('Keystore'))",value->{result.set(value);done.countDown();});
                    } catch(Exception error) { done.countDown(); }
                });
                assertTrue(done.await(3,TimeUnit.SECONDS));
                if("true".equals(result.get())) { ready=true; break; }
                Thread.sleep(100);
            }
            assertTrue("APK 本地页面和原生凭据存储应在没有电脑服务时正常启动",ready);
            assertSystemBars(scenario);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            assertSystemBars(scenario);
        }
    }
    private void assertSystemBars(ActivityScenario<MainActivity> scenario) throws Exception {
        for (int attempt=0;attempt<50;attempt++) {
            java.util.concurrent.atomic.AtomicBoolean hidden=new java.util.concurrent.atomic.AtomicBoolean(false);
            scenario.onActivity(activity->{
                View decor=activity.getWindow().getDecorView();
                WindowInsetsCompat insets=ViewCompat.getRootWindowInsets(decor);
                hidden.set(insets!=null && !insets.isVisible(WindowInsetsCompat.Type.statusBars()));
                if (hidden.get()) {
                    androidx.core.graphics.Insets navigation=insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars());
                    if (navigation.left+navigation.top+navigation.right+navigation.bottom>0) assertTrue("系统导航应保持可用",insets.isVisible(WindowInsetsCompat.Type.navigationBars()));
                }
            });
            if (hidden.get()) return;
            Thread.sleep(100);
        }
        fail("应用启动和返回前台后应隐藏顶部状态栏");
    }
}
