package com.rgt.dms.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class AiMatchTaskCreateRequest {
    @NotNull
    private Long rawId;
}
