package com.rgt.dms.dto;

import lombok.Builder;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
@Builder
public class AiMatchBundleDto {
    private Long taskId;
    private Long rawId;
    private RawProductDetail amazon;
    @Builder.Default
    private List<AiMatchCandidateDto> candidates = new ArrayList<>();
    private SourceSelectionDto existingSelection;
}
