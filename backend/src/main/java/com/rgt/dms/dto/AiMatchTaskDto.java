package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.AiMatchTaskStatus;
import lombok.Builder;
import lombok.Data;

import java.time.Instant;

@Data
@Builder
public class AiMatchTaskDto {
    private Long id;
    private Long rawId;
    private AiMatchTaskStatus status;
    private String statusLabel;
    private String cursorPrompt;
    private SourceSelectionDto result;
    private String errorMessage;
    private Instant createdAt;
    private Instant updatedAt;
}
