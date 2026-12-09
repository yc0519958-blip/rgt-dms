package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class ImageSearchJobCreateRequest {
    @NotBlank
    private String imageUrl;
    /** 可选：标准化清洗 RAW 绑定的亚马逊 ASIN */
    private String sourceAsin;
    private Long sourceRawId;
    private Platform sourcePlatform;
}
