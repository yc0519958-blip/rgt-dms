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
 * Structured RAW detail for 标准化清洗「详情」drawer.
 */
@Data
@Builder
public class RawProductDetail {
    private Long id;
    private Platform platform;
    private String platformProductId;
    private ProductStatus status;
    private Long jobId;
    private String errorMessage;
    private Instant createdAt;
    private Instant processedAt;

    private String sku;
    private String title;
    private String copywriting;
    private BigDecimal price;
    private String currency;
    private String size;
    private String color;
    private BigDecimal weight;
    private String weightUnit;
    private String productUrl;
    private String purchaseUrl;

    /** Cursor / AI 选源结果（来自 payload.sourceSelection） */
    private SourceSelectionDto sourceSelection;

    /** AI 采集 / 选源状态 */
    private String aiCollectStatus;
    private String aiCollectStatusLabel;
    private String aiCollectMessage;

    @Builder.Default
    private List<String> imageUrls = new ArrayList<>();

    @Builder.Default
    private List<String> categoryPath = new ArrayList<>();

    private String attrsJson;
}
