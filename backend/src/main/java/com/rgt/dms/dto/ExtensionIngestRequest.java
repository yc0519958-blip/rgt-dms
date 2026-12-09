package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Data
public class ExtensionIngestRequest {
    @NotNull
    private Platform platform;
    @NotBlank
    private String platformProductId;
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
    private List<String> imageUrls = new ArrayList<>();
    private String imagesJson;
    private String source;
    /** Amazon Best Sellers / breadcrumb path for category sync */
    private List<String> categoryPath = new ArrayList<>();
    private String availability;
    private Boolean selectedVariant;
    /** Platform-specific structured fields (e.g. 1688 skus/attributes/shop). */
    private Map<String, Object> attrs = new LinkedHashMap<>();

    /** 图搜任务 id（用于回写 ASIN↔offer 关联） */
    private Long imageSearchJobId;
    /** 来源亚马逊 ASIN */
    private String sourceAsin;
    private Long sourceRawId;
}
