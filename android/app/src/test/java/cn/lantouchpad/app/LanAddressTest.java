package cn.lantouchpad.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class LanAddressTest {
    @Test public void acceptsPrivateEndpoints() {
        for (String address : new String[]{"http://10.0.2.2:8765","http://192.168.1.2:8765","https://172.16.2.1","http://[fd00::1]:8765","http://127.0.0.1:8765"}) assertEquals(address,LanAddress.validate(address,false));
        assertEquals("ws://10.0.2.2:8765/control",LanAddress.validate("ws://10.0.2.2:8765/control",true));
    }
    @Test public void rejectsUntrustedAndUnexpectedRoutes() {
        for (String address : new String[]{"http://example.com","http://192.168.1.2.evil.example","http://8.8.8.8","http://192.168.1.1:0","http://192.168.1.1:65536","http://user:password@192.168.1.1","file:///etc/a","http://192.168.1.1/api/admin","http://192.168.1.1?q=a","http://192.168.1.1#secret","http://192.168.1.999"}) assertThrows(IllegalArgumentException.class,()->LanAddress.validate(address,false));
        assertThrows(IllegalArgumentException.class,()->LanAddress.validate("ws://10.0.2.2/api/admin",true));
        assertThrows(IllegalArgumentException.class,()->LanAddress.validate("http://10.0.2.2/control",true));
    }
}
