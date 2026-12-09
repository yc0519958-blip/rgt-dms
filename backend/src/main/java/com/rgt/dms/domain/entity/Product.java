package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "products", indexes = {
        @Index(name = "idx_product_code", columnList = "productCode", unique = true),
        @Index(name = "idx_product_sku", columnList = "sku"),
        @Index(name = "idx_product_platform_pid", columnList = "platform,platformProductId", unique = true),
        @Index(name = "idx_product_category", columnList = "categoryId"),
        @Index(name = "idx_product_status", columnList = "status"),
        @Index(name = "idx_product_updated", columnList = "updatedAt"),
        @Index(name = "idx_product_title", columnList = "title")
})
public class Product {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** 业务编号，从 FC0000001 起自动生成 */
    @Column(length = 32, unique = true)
    private String productCode;

    @Column(length = 128)
    private String sku;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform platform;

    @Column(nullable = false, length = 128)
    private String platformProductId;

    private Long categoryId;

    @Column(length = 500)
    private String title;

    @Column(columnDefinition = "CLOB")
    private String copywriting;

    @Column(precision = 18, scale = 4)
    private BigDecimal price;

    @Column(length = 8)
    private String currency;

    @Column(length = 120)
    private String size;

    @Column(length = 120)
    private String color;

    @Column(precision = 18, scale = 4)
    private BigDecimal weight;

    @Column(length = 16)
    private String weightUnit;

    @Column(length = 1000)
    private String productUrl;

    @Column(length = 1000)
    private String purchaseUrl;

    /** 选中的 1688 采购规格文案 */
    @Column(length = 500)
    private String purchaseSpec;

    @Column(length = 128)
    private String purchaseSkuId;

    @Column(length = 128)
    private String purchaseSpecId;

    @Column(precision = 18, scale = 4)
    private BigDecimal purchasePrice;

    @Column(length = 8)
    private String purchaseCurrency;

    @Column(length = 64)
    private String selectedOfferId;

    private Long selectedMatchId;

    @Column(length = 1000)
    private String aiMatchReason;

    @Column(columnDefinition = "CLOB")
    private String imagesJson;

    @Column(columnDefinition = "CLOB")
    private String attrsJson;

    @Column(length = 500)
    private String tagsText;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private ProductStatus status = ProductStatus.PENDING;

    private Long sourceJobId;

    private Long rawProductId;

    @Version
    private Long version;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    private String createdBy;

    private String updatedBy;

    @PreUpdate
    public void onUpdate() {
        this.updatedAt = Instant.now();
    }
}
