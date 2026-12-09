package com.rgt.dms.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * H2 may have created PLATFORM as a fixed ENUM before ALIBABA_1688 existed.
 * Widen those columns to VARCHAR so new Platform enum values can be stored.
 */
@Component
@Order(1)
public class PlatformColumnMigrator implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(PlatformColumnMigrator.class);

    private final JdbcTemplate jdbcTemplate;

    public PlatformColumnMigrator(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void run(ApplicationArguments args) {
        String[] tables = {"raw_products", "products", "crawl_jobs", "platform_accounts", "candidate_items"};
        for (String table : tables) {
            widenPlatformColumn(table);
        }
    }

    private void widenPlatformColumn(String table) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE " + table + " ALTER COLUMN platform SET DATA TYPE VARCHAR(32)"
            );
            log.info("Widened {}.platform to VARCHAR(32)", table);
        } catch (Exception e) {
            // Table missing or already VARCHAR — ignore
            log.debug("Skip {}.platform migrate: {}", table, e.getMessage());
        }
    }
}
