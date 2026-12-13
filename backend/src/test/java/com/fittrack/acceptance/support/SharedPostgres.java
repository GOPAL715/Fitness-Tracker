package com.fittrack.acceptance.support;

import org.testcontainers.containers.PostgreSQLContainer;

import java.time.Duration;

/**
 * A single PostgreSQL container for the entire test JVM.
 *
 * <p>Held in a holder class so it is created exactly once and never stopped by the
 * Testcontainers JUnit extension, which would otherwise tear it down when the first test class
 * completed while later Spring contexts were still using it.
 */
final class SharedPostgres {

    static final PostgreSQLContainer<?> INSTANCE = start();

    private SharedPostgres() {}

    private static PostgreSQLContainer<?> start() {
        PostgreSQLContainer<?> container = new PostgreSQLContainer<>("postgres:16-alpine");
        // The default 60s log-wait is too tight when Docker Desktop is cold or loaded: the
        // container is healthy but its "ready" line arrives after the wait already expired,
        // and every container-backed class then fails at class-init with a misleading error.
        // Five minutes costs nothing on a fast machine (startup returns as soon as ready).
        container.withStartupTimeout(Duration.ofMinutes(5));
        container.start();
        Runtime.getRuntime().addShutdownHook(new Thread(container::stop));
        return container;
    }
}
