package com.rgt.dms.dto;

import lombok.Data;

@Data
public class AmazonKeywordBatchRunningRequest {
    private String batchId;
    private boolean trackReceipts;
}
