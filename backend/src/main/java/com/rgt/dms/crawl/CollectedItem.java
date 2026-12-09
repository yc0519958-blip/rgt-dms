package com.rgt.dms.crawl;

import lombok.Builder;
import lombok.Data;

import java.math.BigDecimal;
import java.util.Map;

@Data
@Builder
public class CollectedItem {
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
    private String imagesJson;
    private Map<String, Object> attrs;
    private String rawJson;
}
