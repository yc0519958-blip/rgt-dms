package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "raw_products", indexes = {
        @Index(name = "idx_raw_platform_pid", columnList = "platform,platformProductId"),
        @Index(name = "idx_raw_job", columnList = "jobId"),
        @Index(name = "idx_raw_status", columnList = "status")
})
public class RawProduct {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform platform;

    @Column(nullable = false, length = 128)
    private String platformProductId;

    private Long jobId;

    @Column(columnDefinition = "CLOB", nullable = false)
    private String payloadJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private ProductStatus status = ProductStatus.RAW;

    @Column(length = 1000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant processedAt;

    /** Amazon detail-page capture. Nullable for legacy and candidate rows. */
    private Instant directCapturedAt;

    /** Legacy Amazon rows stay available by ID after moving out of the clean queue. */
    private Instant candidateSyncedAt;

    /**
     * True when this RAW was created/updated from 候选数据「同步到标准化清洗」.
     * Keeps the row visible in the clean queue even after candidateSyncedAt is stamped
     * (so legacy Amazon backfill will not hide or re-import it).
     * Nullable for H2 ddl-auto on existing tables; treat null as false.
     */
    private Boolean fromCandidate = Boolean.FALSE;
}
