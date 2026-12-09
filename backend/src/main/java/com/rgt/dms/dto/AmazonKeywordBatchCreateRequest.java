package com.rgt.dms.dto;

import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class AmazonKeywordBatchCreateRequest {
    @NotEmpty
    private List<String> keywords = new ArrayList<>();
    private String site = "US";
    private Integer startPage = 1;
    private Integer endPage = 6;
    /** null/true = wait for SellerSprite; false = skip wait */
    private Boolean waitSellerSprite = Boolean.TRUE;
}
