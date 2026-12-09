package com.rgt.dms.domain.enums;

/**
 * 1688 同款关联行状态：待抓取 / 已入库 / 失败。
 */
public enum ImageSearchMatchStatus {
    /** 已发现 offer，尚未入库到 1688管理 */
    PENDING_SCRAPE,
    /** 已抓取并转入 products */
    INGESTED,
    FAILED
}
