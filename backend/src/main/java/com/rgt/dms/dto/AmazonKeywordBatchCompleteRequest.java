package com.rgt.dms.dto;

import lombok.Data;

@Data
public class AmazonKeywordBatchCompleteRequest {
    private boolean ok = true;
    private String error;
    @jakarta.validation.Valid
    private AmazonBatchProgress progress;
}
