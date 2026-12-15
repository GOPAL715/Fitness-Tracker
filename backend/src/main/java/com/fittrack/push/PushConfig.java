package com.fittrack.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import com.fittrack.reminder.NotificationDeliveryProvider;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.beans.factory.support.BeanDefinitionRegistryPostProcessor;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Registers push configuration binding and the Bouncy Castle JCA provider.
 *
 * <p>Binding is registered here rather than by adding a scan to the application class: it is opt-in
 * per feature, and a test can then construct {@link PushProperties} directly with whatever state it
 * needs, without a property source having to agree.
 *
 * <p>The provider registration is the other half of the Bouncy Castle decision. web-push resolves
 * {@code KeyFactory.getInstance("EC", "BC")} by provider <em>name</em>, and a JCA provider is only
 * visible once it has been added to {@link java.security.Security} - being on the classpath is not
 * enough. Registering it explicitly here means a container without a {@code java.security} entry for
 * BC still works, and a failure to load is reported once at startup rather than as a
 * {@code NoSuchProviderException} on the first reminder of the day. It runs even when push is
 * disabled, because the classes are loaded either way and a latent problem is better found at boot.
 */
@Configuration
@EnableConfigurationProperties(PushProperties.class)
public class PushConfig {

    private static final Logger log = LoggerFactory.getLogger(PushConfig.class);

    public PushConfig() {
        registerBouncyCastle();
    }

    /**
     * Concrete provider beans, excluded from autowire candidacy by
     * {@link #excludeConcreteProvidersFromInterfaceInjection()} so the composite below
     * is the single {@code NotificationDeliveryProvider} candidate for interface
     * injection. Test configurations shadow it with their own @Primary fake.
     */
    @Bean
    public WebPushDeliveryProvider webPushDeliveryProvider(PushSubscriptionService subscriptions,
                                                           PushProperties properties) {
        return new WebPushDeliveryProvider(subscriptions, properties);
    }

    @Bean
    public FcmDeliveryProvider fcmDeliveryProvider(JdbcTemplate jdbc, PushProperties properties,
                                                   ObjectMapper mapper, FcmTransport transport) {
        return new FcmDeliveryProvider(jdbc, properties, mapper, transport);
    }

    /**
     * The single {@link NotificationDeliveryProvider} interface bean for production.
     * Built by calling the two sibling provider methods directly (through the CGLite
     * proxy, so the container instances are reused) because the concrete provider beans
     * are excluded from autowire candidacy — see
     * {@link #excludeConcreteProvidersFromInterfaceInjection()}. Declaring the concrete
     * return types does NOT hide them from interface injection (a bean whose class
     * implements the interface is a candidate for it), so without the exclusion there
     * are three candidates and no primary and the context fails to start — the failure
     * that silently broke every deploy after the native-push batch, masked in tests by
     * the package-detected {@code @Primary} notification fake.
     */
    @Bean
    public NotificationDeliveryProvider compositeDeliveryProvider(
            PushSubscriptionService subscriptions, PushProperties properties,
            JdbcTemplate jdbc, ObjectMapper mapper, FcmTransport transport) {
        return new CompositeDeliveryProvider(
                webPushDeliveryProvider(subscriptions, properties),
                fcmDeliveryProvider(jdbc, properties, mapper, transport));
    }

    /**
     * Marks the two concrete provider beans as non-candidates for autowiring so the
     * composite above is the only {@link NotificationDeliveryProvider} candidate for
     * interface injection. They remain fully usable beans: created via the methods above
     * and obtained directly by the composite factory method.
     */
    @Bean
    static BeanDefinitionRegistryPostProcessor excludeConcreteProvidersFromInterfaceInjection() {
        return (BeanDefinitionRegistry registry) -> {
            for (String name : new String[]{"webPushDeliveryProvider", "fcmDeliveryProvider"}) {
                registry.getBeanDefinition(name).setAutowireCandidate(false);
            }
        };
    }

    private void registerBouncyCastle() {
        if (java.security.Security.getProvider("BC") != null) {
            return;
        }
        try {
            java.security.Security.addProvider(
                    (java.security.Provider) Class.forName("org.bouncycastle.jce.provider.BouncyCastleProvider")
                            .getDeclaredConstructor().newInstance());
            log.info("web_push_crypto_provider_registered provider=BC");
        } catch (ReflectiveOperationException | RuntimeException e) {
            // Not fatal. Push stays unusable and the delivery provider reports the existing
            // permanent-failure outcome, so reminders behave exactly as they did before Phase 13.
            log.error("web_push_crypto_provider_unavailable exception_type={}", e.getClass().getSimpleName());
        }
    }
}
