package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

@Data
public class ProductRequest {
    private String sku;
    @NotNull
    private Platform platform;
    @NotBlank
    private String platformProductId;
    private Long categoryId;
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
    /** Image links 1-20; index 0 is main image. Preferred over imagesJson when present. */
    private List<String> imageUrls = new ArrayList<>();
    private String attrsJson;
    private String tagsText;
    private ProductStatus status;
}
