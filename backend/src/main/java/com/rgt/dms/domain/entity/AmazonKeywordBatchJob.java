package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.AmazonKeywordBatchJobStatus;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "amazon_keyword_batch_jobs", indexes = {
        @Index(name = "idx_amz_kw_batch_status_created", columnList = "status,createdAt")
})
public class AmazonKeywordBatchJob {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** JSON array of keyword strings */
    @Column(nullable = false, columnDefinition = "TEXT")
    private String keywordsJson;

    @Column(nullable = false, length = 8)
    private String site = "US";

    @Column(nullable = false)
    private Integer startPage = 1;

    /** 0 = through last page */
    @Column(nullable = false)
    private Integer endPage = 6;

    /**
     * When true/null, extension waits for SellerSprite panels before ingest.
     * When false, scrape Amazon native fields only (fast path).
     */
    private Boolean waitSellerSprite = Boolean.TRUE;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(nullable = false, length = 16)
    private AmazonKeywordBatchJobStatus status = AmazonKeywordBatchJobStatus.PENDING;

    /** Extension-local batch id once started */
    @Column(length = 64)
    private String batchId;

    @Column(length = 1000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant claimedAt;

    private Instant startedAt;

    private Instant completedAt;

    @Column(columnDefinition = "TEXT")
    private String progressJson;
    private Instant reportedAt;
    /** Null for older extensions which only supplied counts. */
    private Integer receiptCount;
    private Boolean stoppedByUser;
}
