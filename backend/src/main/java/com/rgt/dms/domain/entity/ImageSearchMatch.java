package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.ImageSearchMatchStatus;
import com.rgt.dms.domain.enums.Platform;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

/**
 * Amazon ASIN ↔ 1688 offer 同款关联（图搜前 3 条）。
 */
@Getter
@Setter
@Entity
@Table(name = "image_search_matches", indexes = {
        @Index(name = "idx_ism_asin", columnList = "sourceAsin"),
        @Index(name = "idx_ism_job", columnList = "jobId"),
        @Index(name = "idx_ism_offer", columnList = "offerId"),
        @Index(name = "idx_ism_asin_rank", columnList = "sourceAsin,matchRank")
})
public class ImageSearchMatch {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long jobId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform sourcePlatform = Platform.AMAZON;

    @Column(nullable = false, length = 64)
    private String sourceAsin;

    private Long sourceRawId;

    /** 1–3 */
    @Column(nullable = false)
    private Integer matchRank;

    @Column(nullable = false, length = 64)
    private String offerId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    private ImageSearchMatchStatus status = ImageSearchMatchStatus.PENDING_SCRAPE;

    private Long linkedProductId;

    @Column(length = 500)
    private String title;

    @Column(length = 2000)
    private String imageUrl;

    @Column(length = 1000)
    private String productUrl;

    @Column(length = 1000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant updatedAt;
}
