package cn.lantouchpad.app;

import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class NativeTransportTest {
    private String base(MockWebServer server) { return "http://127.0.0.1:"+server.getPort(); }
    private JSONObject next(LinkedBlockingQueue<JSONObject> events,String kind) throws Exception {
        for(int i=0;i<8;i++) { JSONObject value=events.poll(3,TimeUnit.SECONDS); assertNotNull("等待原生网络事件超时",value); if(kind.equals(value.optString("kind")))return value; }
        throw new AssertionError("未收到预期原生网络事件");
    }
    @Test public void pairingUsesAppOriginAndPreservesResponses() throws Exception {
        try(MockWebServer server=new MockWebServer()) {
            server.start(); server.enqueue(new MockResponse().setBody("{\"status\":\"pending\"}"));
            NativeTransport transport=new NativeTransport(event->{}); LinkedBlockingQueue<JSONObject> replies=new LinkedBlockingQueue<>();
            try {
                transport.pair(base(server),"/api/pair/request",new JSONObject().put("code","TESTCODE"),(value,error)->{ if(error==null)replies.add(value); });
                assertEquals("pending",replies.poll(4,TimeUnit.SECONDS).getString("status"));
                RecordedRequest request=server.takeRequest(3,TimeUnit.SECONDS);
                assertEquals(NativeTransport.ORIGIN,request.getHeader("Origin")); assertEquals("1",request.getHeader("X-Trackpad-Client")); assertEquals("/api/pair/request",request.getPath());
            } finally { transport.destroy(); }
        }
    }
    @Test public void disallowsRedirectsAndUnexpectedOperations() throws Exception {
        try(MockWebServer server=new MockWebServer()) {
            server.start(); server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location","https://example.com").setBody("{}"));
            NativeTransport transport=new NativeTransport(event->{}); LinkedBlockingQueue<String> errors=new LinkedBlockingQueue<>();
            try {
                transport.pair(base(server),"/api/pair/poll",new JSONObject(),(value,error)->errors.add(error==null?"unexpected":error));
                assertNotEquals("unexpected",errors.poll(4,TimeUnit.SECONDS)); assertEquals(1,server.getRequestCount());
                assertThrows(IllegalArgumentException.class,()->transport.pair(base(server),"/api/admin/allow",new JSONObject(),(value,error)->{}));
                assertThrows(IllegalArgumentException.class,()->transport.open("socket-1","ws://8.8.8.8/control","lan-touchpad.v1"));
                assertThrows(IllegalArgumentException.class,()->transport.open("socket-1",base(server).replace("http","ws")+"/control","other"));
            } finally { transport.destroy(); }
        }
    }
    @Test public void websocketSendsReceivesAndReleasesOnBackground() throws Exception {
        try(MockWebServer server=new MockWebServer()) {
            server.start(); LinkedBlockingQueue<String> received=new LinkedBlockingQueue<>();
            WebSocketListener endpoint=new WebSocketListener() {
                @Override public void onOpen(WebSocket socket,Response response) { socket.send("{\"type\":\"ready\"}"); }
                @Override public void onMessage(WebSocket socket,String value) { received.add(value); }
            };
            server.enqueue(new MockResponse().withWebSocketUpgrade(endpoint)); server.enqueue(new MockResponse().withWebSocketUpgrade(endpoint));
            LinkedBlockingQueue<JSONObject> events=new LinkedBlockingQueue<>(); NativeTransport transport=new NativeTransport(events::add);
            try {
                String address=base(server).replace("http","ws")+"/control";
                transport.open("socket-1",address,"lan-touchpad.v1"); next(events,"open"); assertEquals("{\"type\":\"ready\"}",next(events,"message").getString("data"));
                transport.send("socket-1","{\"type\":\"heartbeat\"}"); assertEquals("{\"type\":\"heartbeat\"}",received.poll(3,TimeUnit.SECONDS));
                RecordedRequest request=server.takeRequest(3,TimeUnit.SECONDS); assertEquals(NativeTransport.ORIGIN,request.getHeader("Origin"));
                assertThrows(IllegalStateException.class,()->transport.send("socket-1","x".repeat(24001)));
                transport.foreground(false); assertEquals(1000,next(events,"close").getInt("code"));
                assertThrows(IllegalStateException.class,()->transport.open("socket-2",address,"lan-touchpad.v1"));
                transport.foreground(true); transport.open("socket-2",address,"lan-touchpad.v1"); next(events,"open");
            } finally { transport.destroy(); }
        }
    }
}
