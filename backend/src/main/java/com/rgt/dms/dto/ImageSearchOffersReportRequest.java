package com.rgt.dms.dto;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class ImageSearchOffersReportRequest {
    /** 图搜结果页收集到的 offerId，最多取前 3（兼容旧扩展） */
    private List<String> offerIds = new ArrayList<>();
    /** 带缩略图/标题的 offer 列表（优先） */
    private List<ImageSearchOfferItem> offers = new ArrayList<>();
}
