package com.rgt.dms.dto;

import lombok.Builder;
import lombok.Data;

import java.math.BigDecimal;

/**
 * Selected 1688 purchase source (AI / Cursor match result).
 */
@Data
@Builder
public class SourceSelectionDto {
    private Long selectedMatchId;
    private String selectedOfferId;
    private String purchaseUrl;
    private String purchaseSpec;
    private String purchaseSkuId;
    private String purchaseSpecId;
    private BigDecimal purchasePrice;
    private String purchaseCurrency;
    private BigDecimal packageWeight;
    private String packageWeightUnit;
    private String reason;
}
