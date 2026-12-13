package com.fittrack.acceptance;

import com.fittrack.acceptance.support.AbstractAcceptanceTest;
import com.fittrack.auth.AuthMailer;
import com.fittrack.auth.SmtpAuthMailer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Brevo-shaped SMTP configuration binds onto the real mailer: enabling mail with the
 * reference Brevo relay values selects {@link SmtpAuthMailer} over the logging stand-in
 * and carries host/port/credentials/STARTTLS/timeouts through to the sender. No message
 * is sent (the context never connects), so the test is deterministic offline; live
 * delivery is verified against Brevo's activity log after the env vars are set.
 */
@SpringBootTest(classes = com.fittrack.api.FitTrackApplication.class)
@org.springframework.test.context.TestPropertySource(properties = {
        "app.rate-limit.auth-requests=100000",
        "app.rate-limit.api-requests=100000",
        "app.rate-limit.ai-requests=100000",
        "app.mail.enabled=true",
        "spring.mail.host=smtp-relay.brevo.com",
        "spring.mail.port=587",
        "spring.mail.username=test@smtp-brevo.com",
        "spring.mail.password=test-smtp-key",
        "app.mail.from=verified@your-domain.example"
})
@AutoConfigureMockMvc
class MailConfigurationAcceptanceTest extends AbstractAcceptanceTest {

    @Autowired
    private AuthMailer mailer;

    @Autowired
    private JavaMailSender mailSender;

    @Test
    @DisplayName("MAIL_ENABLED=true selects the SMTP mailer over the logging stand-in")
    void smtpMailerSelectedWhenEnabled() {
        assertThat(mailer).isInstanceOf(SmtpAuthMailer.class);
    }

    @Test
    @DisplayName("Brevo relay settings bind onto the JavaMailSender (host, port, auth, STARTTLS, timeouts)")
    void brevoSettingsBind() {
        assertThat(mailSender).isInstanceOf(JavaMailSenderImpl.class);
        JavaMailSenderImpl sender = (JavaMailSenderImpl) mailSender;
        assertThat(sender.getHost()).isEqualTo("smtp-relay.brevo.com");
        assertThat(sender.getPort()).isEqualTo(587);
        assertThat(sender.getUsername()).isEqualTo("test@smtp-brevo.com");
        assertThat(sender.getPassword()).isEqualTo("test-smtp-key");

        java.util.Properties props = sender.getJavaMailProperties();
        assertThat(props.get("mail.smtp.auth")).isEqualTo("true");
        assertThat(props.get("mail.smtp.starttls.enable")).isEqualTo("true");
        assertThat(props.get("mail.smtp.connectiontimeout")).isEqualTo("10000");
        assertThat(props.get("mail.smtp.timeout")).isEqualTo("10000");
        assertThat(props.get("mail.smtp.writetimeout")).isEqualTo("10000");
    }
}
