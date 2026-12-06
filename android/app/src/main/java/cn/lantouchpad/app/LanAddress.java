package cn.lantouchpad.app;

import java.net.URI;

public final class LanAddress {
    private LanAddress() {}
    public static String validate(String value, boolean socket) {
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme(), host = uri.getHost();
            if (host == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null) throw new Exception();
            if (socket ? !("ws".equals(scheme) || "wss".equals(scheme)) : !("http".equals(scheme) || "https".equals(scheme))) throw new Exception();
            String route = uri.getPath();
            if (socket ? !"/control".equals(route) : !(route.isEmpty() || "/".equals(route))) throw new Exception();
            boolean local = host.equals("127.0.0.1") || host.equals("[::1]") || host.equals("::1");
            if (host.startsWith("[fc") || host.startsWith("[fd") || host.startsWith("[fe80:")) local = true;
            String[] parts = host.split("\\.");
            if (parts.length == 4) {
                int[] ip = new int[4];
                for (int i=0;i<4;i++) { if (!parts[i].matches("[0-9]{1,3}")) throw new Exception(); ip[i]=Integer.parseInt(parts[i]); if (ip[i]>255) throw new Exception(); }
                local |= ip[0]==10 || (ip[0]==172 && ip[1]>=16 && ip[1]<=31) || (ip[0]==192 && ip[1]==168) || (ip[0]==169 && ip[1]==254);
            }
            if (!local || uri.getPort()==0 || uri.getPort()>65535) throw new Exception();
            return value;
        } catch (Exception error) { throw new IllegalArgumentException("请输入有效的局域网电脑地址。", error); }
    }
}
