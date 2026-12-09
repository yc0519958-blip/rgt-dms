package com.rgt.dms.domain.enums;

/**
 * 候选数据「选品评级」。
 */
public enum SelectionGrade {
    PENDING,
    QUALIFIED,
    CONDITIONAL,
    DISQUALIFIED;

    public String label() {
        return switch (this) {
            case PENDING -> "待评级";
            case QUALIFIED -> "审核通过";
            case CONDITIONAL -> "待人工复核";
            case DISQUALIFIED -> "审核未通过";
        };
    }

    public static SelectionGrade fromPayload(String raw) {
        if (raw == null || raw.isBlank()) {
            return PENDING;
        }
        String trimmed = raw.trim();
        try {
            return SelectionGrade.valueOf(trimmed.toUpperCase());
        } catch (Exception ignored) {
            // fall through to aliases
        }
        return switch (trimmed.toUpperCase()) {
            case "PASS", "APPROVED", "OK" -> QUALIFIED;
            case "REVIEW", "PARTIAL" -> CONDITIONAL;
            case "FAIL", "REJECTED" -> DISQUALIFIED;
            default -> switch (trimmed) {
                case "完全正确", "达标入选", "产品符合", "审核通过" -> QUALIFIED;
                case "适用于", "适用", "条件适用", "待人工审核", "待人工复核" -> CONDITIONAL;
                case "不正确", "淘汰", "筛除淘汰", "不符合", "审核未通过" -> DISQUALIFIED;
                default -> PENDING;
            };
        };
    }
}
