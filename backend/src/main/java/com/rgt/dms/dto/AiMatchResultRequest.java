package com.rgt.dms.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.math.BigDecimal;

@Data
public class AiMatchResultRequest {
    @NotNull
    private Long selectedMatchId;
    @NotBlank
    private String selectedOfferId;
    @NotBlank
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
