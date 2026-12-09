package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class CandidateItemRequest {
    @NotNull
    private Platform platform;

    private String di;

    private String mainImageUrl;

    private String imageNote;

    private String imageSourceUrl;

    private String linkUrl;

    @NotBlank
    private String title;

    private String category;

    private String referenceAsin;

    private String site;

    private String productDirection;
}
