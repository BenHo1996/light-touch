package cn.lantouchpad.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private RemoteWebView web;
    private JavaScriptReplyProxy proxy;
    private NativeTransport transport;
    private CredentialStore store;
    private TextClipboard clipboard;
    private final ExecutorService storageExecutor=Executors.newSingleThreadExecutor();
    private ValueCallback<Uri[]> fileCallback;
    private String scanRequest;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(),false);
        FrameLayout layout=new FrameLayout(this); layout.setBackgroundColor(Color.rgb(16,25,33)); setContentView(layout);
        ViewCompat.setOnApplyWindowInsetsListener(layout,(view,insets)-> {
            Insets safe=insets.getInsets(WindowInsetsCompat.Type.navigationBars()|WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.ime()|WindowInsetsCompat.Type.captionBar());
            view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        hideStatusBar();
        ViewCompat.requestApplyInsets(layout);
        web=new RemoteWebView(this,(key,deviceId,epoch)-> { try { event(new JSONObject().put("event","keyboardDelete").put("key",key).put("deviceId",deviceId).put("epoch",epoch)); } catch(Exception ignored) {} }); layout.addView(web,new FrameLayout.LayoutParams(-1,-1));
        web.setBackgroundColor(Color.rgb(16,25,33)); WebView.setWebContentsDebuggingEnabled(false);
        WebSettings settings=web.getSettings(); settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true); settings.setAllowFileAccess(false); settings.setAllowContentAccess(true); settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { new AlertDialog.Builder(this).setMessage("请更新 Android System WebView 或 Chrome 后再打开轻触。").setPositiveButton("关闭",(d,w)->finish()).show(); return; }
        store=new CredentialStore(this); transport=new NativeTransport(this::event); clipboard=new TextClipboard(this,this::event);
        WebViewAssetLoader assets=new WebViewAssetLoader.Builder().addPathHandler("/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClientCompat() {
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) { return !NativeTransport.ORIGIN.equals(request.getUrl().getScheme()+"://"+request.getUrl().getHost()); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request) {
                WebResourceResponse response=assets.shouldInterceptRequest(request.getUrl());
                if (response==null) return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
                HashMap<String,String> headers=new HashMap<>();
                headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'");
                headers.put("Cache-Control","no-store"); headers.put("X-Content-Type-Options","nosniff"); response.setResponseHeaders(headers); return response;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if (fileCallback!=null) fileCallback.onReceiveValue(null);
                fileCallback=callback;
                try { Intent intent=params.createIntent(); intent.setType("image/*"); startActivityForResult(intent,701); }
                catch(Exception error) { fileCallback.onReceiveValue(null); fileCallback=null; }
                return true;
            }
        });
        WebViewCompat.addWebMessageListener(web,"RemotePad",Collections.singleton(NativeTransport.ORIGIN),(view,message,origin,isMainFrame,reply)-> {
            if (!isMainFrame || !NativeTransport.ORIGIN.equals(origin.toString())) return;
            proxy=reply; String id="";
            try {
                String raw=message.getData(); if(raw==null || raw.length()>262144) throw new Exception();
                JSONObject request=new JSONObject(raw); id=request.getString("id"); String method=request.getString("method"); JSONObject params=request.getJSONObject("params"); final String requestId=id;
                switch(method) {
                    case "appInfo": final android.content.pm.PackageInfo installed=getPackageManager().getPackageInfo(getPackageName(),0); respond(id,new JSONObject().put("version",installed.versionName).put("packageName",getPackageName()).put("screenOrientation",true).put("landscape",getResources().getConfiguration().orientation==Configuration.ORIENTATION_LANDSCAPE),null); break;
                    case "setOrientation":
                        String orientation=params.getString("mode");
                        int requested;
                        if ("auto".equals(orientation)) requested=ActivityInfo.SCREEN_ORIENTATION_FULL_USER;
                        else if ("landscape".equals(orientation)) requested=ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
                        else if ("portrait".equals(orientation)) requested=ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
                        else throw new IllegalArgumentException("orientation");
                        setRequestedOrientation(requested); respond(id,true,null); break;
                    case "loadState": storageExecutor.execute(()-> { try { respond(requestId,store.load(),null); } catch(Exception error) { respond(requestId,null,"无法解密手机保存的凭据，请确认应用数据和 Android Keystore 可用。"); } }); break;
                    case "saveState": final JSONObject value=params.getJSONObject("state"); storageExecutor.execute(()-> { try { store.save(value); respond(requestId,true,null); } catch(Exception error) { respond(requestId,null,"无法加密保存设备凭据，请检查手机存储空间。"); } }); break;
                    case "pairRequest": transport.pair(params.getString("address"),params.getString("route"),params.getJSONObject("data"),(result,error)->respond(requestId,result,error)); break;
                    case "socketOpen": transport.open(params.getString("socketId"),params.getString("url"),params.getString("protocol")); respond(id,true,null); break;
                    case "socketSend": transport.send(params.getString("socketId"),params.getString("data")); respond(id,true,null); break;
                    case "socketClose": transport.close(params.getString("socketId"),params.optInt("code",1000),params.optString("reason","")); respond(id,true,null); break;
                    case "keyboardContext": web.keyboardContext(params.getBoolean("enabled"),params.getString("deviceId"),params.getLong("epoch")); respond(id,true,null); break;
                    case "scrollHaptic": web.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); respond(id,true,null); break;
                    case "clipboardWatch": respond(id,clipboard.watch(params.getBoolean("enabled"),params.getString("context")),null); break;
                    case "clipboardWrite": respond(id,clipboard.write(params.getString("text"),params.getString("context"),params.getLong("revision")),null); break;
                    case "scanQr":
                        if (scanRequest!=null) throw new Exception();
                        scanRequest=id;
                        try { new IntentIntegrator(this).setCaptureActivity(PairingCaptureActivity.class).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setPrompt("扫描电脑管理界面的配对二维码").setBeepEnabled(false).setOrientationLocked(false).initiateScan(); }
                        catch(Exception error) { scanRequest=null; throw error; }
                        break;
                    default: respond(id,null,"不支持此客户端操作。");
                }
            } catch(Exception error) { respond(id,null,"客户端操作未完成，请检查地址、连接状态与参数。"); }
        });
        web.loadUrl(NativeTransport.ORIGIN+"/index.html");
    }
    private void respond(String id,Object value,String error) {
        try { event(new JSONObject().put("id",id).put("ok",error==null).put("result",value==null?JSONObject.NULL:value).put("error",error==null?JSONObject.NULL:error)); } catch(Exception ignored) {}
    }
    private void event(JSONObject value) { runOnUiThread(()-> { if(proxy!=null && !isFinishing()) { try { proxy.postMessage(value.toString()); } catch(Exception ignored) {} } }); }
    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        hideStatusBar();
        if(web!=null) web.requestApplyInsets();
        try { event(new JSONObject().put("event","orientation").put("landscape",configuration.orientation==Configuration.ORIENTATION_LANDSCAPE)); } catch(Exception ignored) {}
    }
    @Override protected void onStart() { super.onStart(); if(clipboard!=null) clipboard.foreground(true); if(transport!=null) { transport.foreground(true); try { event(new JSONObject().put("event","foreground")); } catch(Exception ignored) {} } }
    private void hideStatusBar() {
        WindowInsetsControllerCompat controller=WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.statusBars());
    }
    @Override public void onWindowFocusChanged(boolean focused) { super.onWindowFocusChanged(focused); if(focused) hideStatusBar(); if(clipboard!=null) clipboard.focus(focused); }
    @Override protected void onStop() { if(clipboard!=null) clipboard.foreground(false); if(web!=null) web.keyboardContext(false,"",0); if(transport!=null) { try { event(new JSONObject().put("event","background")); } catch(Exception ignored) {} transport.foreground(false); } super.onStop(); }
    @Override protected void onDestroy() { if(clipboard!=null) clipboard.close(); if(transport!=null) transport.destroy(); storageExecutor.shutdown(); if(web!=null) web.destroy(); super.onDestroy(); }
    @Override public void onBackPressed() {
        if (web==null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]');if(d){d.close();return true}return false})()",value->{if(!"true".equals(value))moveTaskToBack(true);});
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        IntentResult result=IntentIntegrator.parseActivityResult(requestCode,resultCode,data);
        if (result!=null) { if(scanRequest!=null) { respond(scanRequest,result.getContents(),result.getContents()==null?"已取消二维码扫描。":null); scanRequest=null; } return; }
        if(requestCode==701 && fileCallback!=null) { fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode,data)); fileCallback=null; }
    }
}
