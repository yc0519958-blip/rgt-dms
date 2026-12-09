package com.rgt.dms.dto;

import lombok.Builder;
import lombok.Data;

@Data
@Builder
public class AiMatchDispatchResult {
    private boolean accepted;
    private String mode;
    private String message;
    private Integer exitCode;
}
