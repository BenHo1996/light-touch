package cn.lantouchpad.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.PersistableBundle;
import java.util.Objects;
import java.util.function.Consumer;
import org.json.JSONObject;

public final class TextClipboard {
    private final ClipboardManager manager;
    private final Consumer<JSONObject> events;
    private final ClipboardManager.OnPrimaryClipChangedListener listener=this::changed;
    private boolean enabled, foreground=true, focused, listening, writing, observed;
    private String context="", lastText;
    private long revision, lastTimestamp;
    public TextClipboard(Context owner,Consumer<JSONObject> events) { manager=(ClipboardManager)owner.getSystemService(Context.CLIPBOARD_SERVICE); this.events=events; }
    public static boolean validText(String text) {
        if (text==null || text.isEmpty() || text.length()>4096) return false;
        for (int i=0;i<text.length();i++) {
            char c=text.charAt(i);
            if ((c<32 && c!='\t' && c!='\n' && c!='\r') || c==127) return false;
            if (Character.isHighSurrogate(c)) { if (++i>=text.length() || !Character.isLowSurrogate(text.charAt(i))) return false; }
            else if (Character.isLowSurrogate(c)) return false;
        }
        return true;
    }
    public JSONObject watch(boolean value,String nextContext) throws Exception {
        if (!value && !context.equals(nextContext)) return new JSONObject().put("available",false);
        enabled=value; context=value ? nextContext : ""; updateListener();
        return value ? snapshot() : new JSONObject().put("available",false);
    }
    private boolean available() { return enabled && foreground && focused; }
    private JSONObject snapshot() throws Exception {
        JSONObject result=new JSONObject().put("context",context).put("available",available());
        if (!available()) return result;
        ClipData clip=manager.getPrimaryClip();
        String text=null; long timestamp=0;
        if (clip!=null) {
            timestamp=clip.getDescription().getTimestamp();
            if (clip.getItemCount()==1) {
                ClipData.Item item=clip.getItemAt(0);
                if (item.getIntent()==null && item.getUri()==null && item.getText()!=null) { String candidate=item.getText().toString(); if (validText(candidate)) text=candidate; }
            }
        }
        if (!observed || lastTimestamp!=timestamp || !Objects.equals(lastText,text)) { revision++; observed=true; lastText=text; lastTimestamp=timestamp; }
        return result.put("revision",revision).put("text",text==null ? JSONObject.NULL : text);
    }
    public JSONObject write(String text,String expectedContext,long expectedRevision) throws Exception {
        if (!context.equals(expectedContext) || !validText(text) || !available()) return new JSONObject().put("applied",false);
        JSONObject before=snapshot();
        if (before.getLong("revision")!=expectedRevision) return new JSONObject().put("applied",false).put("revision",revision);
        ClipData clip=ClipData.newPlainText("轻触共享文本",text);
        if (Build.VERSION.SDK_INT>=33) { PersistableBundle extras=new PersistableBundle(); extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE,true); clip.getDescription().setExtras(extras); }
        writing=true;
        try { manager.setPrimaryClip(clip); return snapshot().put("applied",true); }
        finally { writing=false; }
    }
    private void changed() {
        if (!available() || writing) return;
        try { events.accept(snapshot().put("event","clipboard")); } catch(Exception ignored) {}
    }
    private void updateListener() {
        boolean next=available();
        if (next==listening) return;
        if (next) manager.addPrimaryClipChangedListener(listener); else manager.removePrimaryClipChangedListener(listener);
        listening=next;
    }
    public void foreground(boolean value) { foreground=value; updateListener(); }
    public void focus(boolean value) { focused=value; updateListener(); if(value) changed(); }
    public void close() { enabled=false; updateListener(); lastText=null; }
}
