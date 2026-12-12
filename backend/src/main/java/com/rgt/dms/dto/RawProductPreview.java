package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import lombok.Builder;
import lombok.Data;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Lightweight raw row for 标准化清洗 list.
 * Amazon fields are mapped first; other platforms fall back to generic payload keys.
 */
@Data
@Builder
public class RawProductPreview {
    private Long id;
    private Platform platform;
    private String platformProductId;
    private ProductStatus status;
    private Long jobId;
    private String errorMessage;
    private Instant createdAt;
    private Instant directCapturedAt;

    /** Preview: main image URL */
    private String imageUrl;
    private String title;
    /** Alias for Amazon ASIN / platform id */
    private String asin;
    private BigDecimal price;
    private String currency;

    private String color;
    private String size;
    private BigDecimal weight;
    private String weightUnit;
    private String productUrl;
    /** Truncated copywriting for list tooltip */
    private String copywritingPreview;
    private int imageCount;

    /** SellerSprite / attrs enrichment (Amazon search) */
    private Boolean sellerSprite;
    private String brand;
    private Integer sales30dParent;

    /** AI 采集 / 选源状态 */
    private String aiCollectStatus;
    private String aiCollectStatusLabel;
    private String aiCollectMessage;

    @Builder.Default
    private List<String> categoryPath = new ArrayList<>();
}
