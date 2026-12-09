package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.JobStatus;
import com.rgt.dms.domain.enums.Platform;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "crawl_jobs", indexes = {
        @Index(name = "idx_crawl_job_status", columnList = "status"),
        @Index(name = "idx_crawl_job_platform", columnList = "platform")
})
public class CrawlJob {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform platform;

    @Column(nullable = false, length = 200)
    private String name;

    private Long accountId;

    @Column(columnDefinition = "CLOB")
    private String configJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private JobStatus status = JobStatus.PENDING;

    private Integer totalItems = 0;

    private Integer successItems = 0;

    private Integer failedItems = 0;

    @Column(columnDefinition = "CLOB")
    private String logText;

    private String createdBy;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant startedAt;

    private Instant finishedAt;
}
