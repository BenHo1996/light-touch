package cn.lantouchpad.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class TextClipboardTest {
    @Test public void acceptsPlainUnicodeText() {
        for (String value:new String[]{"中文 English 😀\r\n第二行\t！","a".repeat(4096)}) assertTrue(TextClipboard.validText(value));
    }
    @Test public void rejectsNonTextAndInvalidOrOversizedValues() {
        for (String value:new String[]{null,"","a".repeat(4097),"\u0000","\u0007","\u007f","\ud800","\udc00"}) assertFalse(TextClipboard.validText(value));
    }
}
