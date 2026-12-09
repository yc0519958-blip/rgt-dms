package com.rgt.dms.dto;

import lombok.Data;

import java.util.List;

@Data
public class CandidateSyncToCleanRequest {
    /** Optional; when empty/null, sync all QUALIFIED candidates. */
    private List<Long> ids;
}
