package com.rgt.dms.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class AiMatchDispatchRequest {
    /** clipboard | sdk_auto | paste_send */
    @NotBlank
    private String mode;
    @NotBlank
    private String prompt;
    private Long rawId;
}
