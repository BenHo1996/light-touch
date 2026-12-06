package cn.lantouchpad.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONObject;

public final class NativeTransport {
    public static final String ORIGIN="https://appassets.androidplatform.net";
    public interface Reply { void finish(JSONObject value, String error); }
    private final OkHttpClient client=new OkHttpClient.Builder().connectTimeout(8,TimeUnit.SECONDS).readTimeout(8,TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build();
    private final Map<String,Slot> sockets=new ConcurrentHashMap<>();
    private final Consumer<JSONObject> events;
    private volatile boolean foreground=true;
    private static final class Slot { volatile WebSocket socket; final AtomicBoolean closed=new AtomicBoolean(); }
    public NativeTransport(Consumer<JSONObject> events) { this.events=events; }
    public void foreground(boolean value) { foreground=value; if (!value) closeAll(); }
    private JSONObject json(Object... pairs) {
        JSONObject value=new JSONObject();
        try { for(int i=0;i<pairs.length;i+=2) value.put((String)pairs[i],pairs[i+1]); } catch(Exception ignored) {}
        return value;
    }
    private void closed(String id,Slot slot,int code,String reason) {
        if (!slot.closed.compareAndSet(false,true)) return;
        sockets.remove(id,slot); events.accept(json("event","socket","socketId",id,"kind","close","code",code,"reason",reason));
    }
    public void open(String id,String url,String protocol) {
        if (!foreground) throw new IllegalStateException("应用在后台，返回应用后自动重新连接。");
        LanAddress.validate(url,true);
        if (!"lan-touchpad.v1".equals(protocol) || !id.matches("socket-[0-9]{1,12}") || sockets.containsKey(id) || sockets.size()>=64) throw new IllegalArgumentException("电脑连接参数无效。");
        Slot slot=new Slot(); sockets.put(id,slot);
        Request request=new Request.Builder().url(url).header("Origin",ORIGIN).header("Sec-WebSocket-Protocol",protocol).build();
        slot.socket=client.newWebSocket(request,new WebSocketListener() {
            @Override public void onOpen(WebSocket socket,Response response) {
                slot.socket=socket;
                if (slot.closed.get() || !foreground) { socket.cancel(); return; }
                events.accept(json("event","socket","socketId",id,"kind","open"));
            }
            @Override public void onMessage(WebSocket socket,String text) {
                if (text.getBytes(StandardCharsets.UTF_8).length>24000) { socket.cancel(); closed(id,slot,1009,"电脑响应内容过大。"); return; }
                if (!slot.closed.get()) events.accept(json("event","socket","socketId",id,"kind","message","data",text));
            }
            @Override public void onClosing(WebSocket socket,int code,String reason) { socket.close(code,reason); }
            @Override public void onClosed(WebSocket socket,int code,String reason) { closed(id,slot,code,reason); }
            @Override public void onFailure(WebSocket socket,Throwable error,Response response) {
                closed(id,slot,1006,response!=null && response.code()==403 ? "电脑服务拒绝了应用连接，请更新被控端并检查服务地址。已有配对凭据仍保留。" : "无法连接电脑，请检查服务地址、网络、防火墙及 HTTPS 证书。");
            }
        });
    }
    public void send(String id,String data) {
        Slot slot=sockets.get(id);
        if (slot==null || slot.closed.get() || slot.socket==null || data.getBytes(StandardCharsets.UTF_8).length>24000 || slot.socket.queueSize()>16000 || !slot.socket.send(data)) throw new IllegalStateException("电脑连接已关闭或网络发送拥堵。");
    }
    public void close(String id,int code,String reason) {
        Slot slot=sockets.get(id); if (slot==null) return;
        if (slot.socket!=null) slot.socket.close(code==1000 || code>=4000 && code<=4999 ? code : 1000,reason.length()>100 ? "客户端断开连接" : reason);
        closed(id,slot,1000,reason);
    }
    public void closeAll() {
        for(Map.Entry<String,Slot> entry:sockets.entrySet()) {
            if (entry.getValue().socket!=null) entry.getValue().socket.cancel();
            closed(entry.getKey(),entry.getValue(),1000,"应用已进入后台，输入已释放。");
        }
    }
    public void pair(String address,String route,JSONObject data,Reply reply) {
        LanAddress.validate(address,false);
        if (!route.equals("/api/pair/request") && !route.equals("/api/pair/poll")) throw new IllegalArgumentException("不支持此配对操作。");
        String raw=data.toString(); if (raw.getBytes(StandardCharsets.UTF_8).length>16000) throw new IllegalArgumentException("配对内容过大。");
        Request request=new Request.Builder().url(address+route).header("Origin",ORIGIN).header("X-Trackpad-Client","1").post(RequestBody.create(raw,MediaType.get("application/json; charset=utf-8"))).build();
        client.newCall(request).enqueue(new Callback() {
            @Override public void onFailure(Call call,java.io.IOException error) { reply.finish(null,"无法连接电脑，请检查局域网地址、服务、防火墙与证书。"); }
            @Override public void onResponse(Call call,Response response) {
                try (Response resource=response) {
                    if (resource.body()==null) throw new Exception();
                    ByteArrayOutputStream bytes=new ByteArrayOutputStream(); InputStream stream=resource.body().byteStream(); byte[] buffer=new byte[2048]; int length;
                    while ((length=stream.read(buffer))!=-1) { if (bytes.size()+length>24000) throw new Exception(); bytes.write(buffer,0,length); }
                    JSONObject value=new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
                    reply.finish(resource.isSuccessful()?value:null,resource.isSuccessful()?null:value.optString("error","电脑拒绝了配对请求。"));
                } catch(Exception error) { reply.finish(null,"电脑响应格式无效，请确认接入地址与被控端版本。"); }
            }
        });
    }
    public void destroy() { closeAll(); client.dispatcher().cancelAll(); client.connectionPool().evictAll(); }
}
