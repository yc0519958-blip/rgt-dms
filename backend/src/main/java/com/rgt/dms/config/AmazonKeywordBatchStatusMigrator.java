package com.rgt.dms.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * H2 may have created amazon_keyword_batch_jobs.status as a fixed ENUM before PAUSED existed.
 * Widen to VARCHAR so pause/resume statuses can be stored.
 */
@Component
@Order(1)
public class AmazonKeywordBatchStatusMigrator implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AmazonKeywordBatchStatusMigrator.class);

    private final JdbcTemplate jdbcTemplate;

    public AmazonKeywordBatchStatusMigrator(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void run(ApplicationArguments args) {
        try {
            jdbcTemplate.execute(
                    "ALTER TABLE amazon_keyword_batch_jobs ALTER COLUMN status SET DATA TYPE VARCHAR(16)"
            );
            log.info("Widened amazon_keyword_batch_jobs.status to VARCHAR(16)");
        } catch (Exception e) {
            log.debug("Skip amazon_keyword_batch_jobs.status migrate: {}", e.getMessage());
        }
    }
}
