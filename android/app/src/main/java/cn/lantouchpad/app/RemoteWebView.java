package cn.lantouchpad.app;

import android.content.Context;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.webkit.WebView;

public final class RemoteWebView extends WebView {
    public interface DeleteListener { void delete(String key,String deviceId,long epoch); }
    private final DeleteListener listener;
    private static final class KeyboardContext {
        final boolean enabled; final String deviceId; final long epoch;
        KeyboardContext(boolean enabled,String deviceId,long epoch) { this.enabled=enabled; this.deviceId=deviceId; this.epoch=epoch; }
    }
    private volatile KeyboardContext keyboard=new KeyboardContext(false,"",0);
    public RemoteWebView(Context context,DeleteListener listener) { super(context); this.listener=listener; }
    public void keyboardContext(boolean enabled,String deviceId,long epoch) { keyboard=new KeyboardContext(enabled,deviceId,epoch); }
    @Override public InputConnection onCreateInputConnection(EditorInfo info) {
        InputConnection target=super.onCreateInputConnection(info); if(target==null) return null;
        return new InputConnectionWrapper(target,false) {
            private boolean composing=false;
            private boolean remoteDelete(boolean forward,boolean emit) {
                KeyboardContext context=keyboard;
                if (!context.enabled || composing) return false;
                CharSequence before=getTextBeforeCursor(1,0), after=getTextAfterCursor(1,0), selected=getSelectedText(0);
                if (before==null || after==null || before.length()!=0 || after.length()!=0 || (selected!=null && selected.length()!=0)) return false;
                if (emit) listener.delete(forward?"Delete":"Backspace",context.deviceId,context.epoch);
                return true;
            }
            @Override public boolean deleteSurroundingText(int before,int after) {
                if ((before==1 && after==0 && remoteDelete(false,true)) || (before==0 && after==1 && remoteDelete(true,true))) return true;
                return super.deleteSurroundingText(before,after);
            }
            @Override public boolean deleteSurroundingTextInCodePoints(int before,int after) {
                if ((before==1 && after==0 && remoteDelete(false,true)) || (before==0 && after==1 && remoteDelete(true,true))) return true;
                return super.deleteSurroundingTextInCodePoints(before,after);
            }
            @Override public boolean sendKeyEvent(KeyEvent event) {
                int code=event.getKeyCode();
                if ((code==KeyEvent.KEYCODE_DEL || code==KeyEvent.KEYCODE_FORWARD_DEL) && remoteDelete(code==KeyEvent.KEYCODE_FORWARD_DEL,event.getAction()==KeyEvent.ACTION_DOWN)) return true;
                return super.sendKeyEvent(event);
            }
            @Override public boolean setComposingText(CharSequence text,int position) { composing=text!=null && text.length()>0; return super.setComposingText(text,position); }
            @Override public boolean setComposingRegion(int start,int end) { composing=start!=end; return super.setComposingRegion(start,end); }
            @Override public boolean finishComposingText() { composing=false; return super.finishComposingText(); }
            @Override public boolean commitText(CharSequence text,int position) { composing=false; return super.commitText(text,position); }
        };
    }
}
