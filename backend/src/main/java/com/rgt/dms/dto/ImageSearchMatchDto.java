package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.ImageSearchMatchStatus;
import com.rgt.dms.domain.enums.Platform;
import lombok.Builder;
import lombok.Data;

import java.time.Instant;

@Data
@Builder
public class ImageSearchMatchDto {
    private Long id;
    private Long jobId;
    private Platform sourcePlatform;
    private String sourceAsin;
    private Long sourceRawId;
    private Integer matchRank;
    private String offerId;
    private ImageSearchMatchStatus status;
    /** 中文状态：待抓取 / 已入库 / 失败 */
    private String statusLabel;
    private Long linkedProductId;
    private String linkedProductCode;
    private String title;
    private String imageUrl;
    private String productUrl;
    private String errorMessage;
    private Instant createdAt;
    private Instant updatedAt;
}
