package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.ImageSearchMatchStatus;
import lombok.Builder;
import lombok.Data;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Data
@Builder
public class AiMatchCandidateDto {
    private Long matchId;
    private Integer matchRank;
    private String offerId;
    private ImageSearchMatchStatus status;
    private String title;
    private String imageUrl;
    private String productUrl;
    private Long linkedProductId;
    private String linkedProductCode;
    private BigDecimal price;
    private String currency;
    private BigDecimal weight;
    private String weightUnit;
    /** Raw pack JSON snippet if present */
    private Object pack;
    @Builder.Default
    private List<String> imageUrls = new ArrayList<>();
    @Builder.Default
    private List<Map<String, Object>> skus = new ArrayList<>();
}
