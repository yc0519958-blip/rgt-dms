package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.JobStatus;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "crawl_job_items", indexes = {
        @Index(name = "idx_job_item_job", columnList = "jobId"),
        @Index(name = "idx_job_item_status", columnList = "status")
})
public class CrawlJobItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long jobId;

    @Column(length = 1000)
    private String target;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private JobStatus status = JobStatus.PENDING;

    @Column(length = 1000)
    private String message;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant finishedAt;
}
