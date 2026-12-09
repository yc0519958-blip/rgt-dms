package com.rgt.dms.domain.enums;

/**
 * AI 选源 / 采集状态（展示在标准化清洗「AI采集」列）。
 */
public enum AiCollectStatus {
    UNMATCHED,
    RUNNING,
    MATCHED,
    FAILED;

    public String label() {
        return switch (this) {
            case UNMATCHED -> "未匹配";
            case RUNNING -> "匹配中";
            case MATCHED -> "匹配完成";
            case FAILED -> "匹配失败";
        };
    }

    public static AiCollectStatus fromPayload(String raw) {
        if (raw == null || raw.isBlank()) {
            return UNMATCHED;
        }
        try {
            return AiCollectStatus.valueOf(raw.trim().toUpperCase());
        } catch (Exception e) {
            return UNMATCHED;
        }
    }
}
