package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.ImageSearchJobStatus;
import com.rgt.dms.domain.enums.Platform;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "image_search_jobs", indexes = {
        @Index(name = "idx_image_search_status_created", columnList = "status,createdAt"),
        @Index(name = "idx_image_search_source_asin", columnList = "sourceAsin")
})
public class ImageSearchJob {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 2000)
    private String imageUrl;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private ImageSearchJobStatus status = ImageSearchJobStatus.PENDING;

    /** 关联来源平台（标准化清洗 RAW，通常为 AMAZON） */
    @Enumerated(EnumType.STRING)
    @Column(length = 32)
    private Platform sourcePlatform;

    /** 关联亚马逊 ASIN */
    @Column(length = 64)
    private String sourceAsin;

    /** 关联 RAW 行 id */
    private Long sourceRawId;

    @Column(length = 1000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant claimedAt;

    private Instant completedAt;
}
