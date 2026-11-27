package com.fittrack.scanner;
import com.fittrack.ai.AiErrorCategory;
import com.fittrack.ai.AiProviderException;
import org.junit.jupiter.api.*;
import java.lang.reflect.Method;
import static org.junit.jupiter.api.Assertions.*;

class ScannerServiceTest {
    @Test void rejectsSpoofedImage(){assertNull(ScannerService.detect("not an image".getBytes()));}
    @Test void acceptsPngSignature(){byte[] b={ (byte)137,80,78,71,13,10,26,10};assertEquals("image/png",ScannerService.detect(b));}

    @Test
    void providerFailureIsReducedToASafeCategoryMessage() throws Exception {
        Method safeMessage = ScannerService.class.getDeclaredMethod("safeMessage", Exception.class);
        safeMessage.setAccessible(true);

        String configured = (String) safeMessage.invoke(null,
                new AiProviderException(AiErrorCategory.CONFIGURATION, "raw upstream detail with sk-FAKE"));
        String missingModel = (String) safeMessage.invoke(null,
                new AiProviderException(AiErrorCategory.CONFIGURATION, "model xyz unavailable"));
        String generic = (String) safeMessage.invoke(null,
                new IllegalStateException("internal host=secret-detail"));

        assertEquals(AiErrorCategory.CONFIGURATION.userMessage(), configured);
        assertEquals(configured, missingModel, "different diagnostics must not produce different user text");
        assertEquals("Food analysis failed", generic);
        assertFalse(configured.contains("sk-FAKE"));
        assertFalse(generic.contains("secret-detail"));
    }
}
