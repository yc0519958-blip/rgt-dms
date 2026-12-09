package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import lombok.Data;

import java.util.List;

@Data
public class CandidateSelectionMatrixRequest {
    /** 指定候选 ID；为空则按筛选条件取有主图的记录 */
    private List<Long> candidateIds;

    private Platform platform;

    private String q;

    /** 最多拉取条数（按筛选模式），默认 100 */
    private Integer limit;

    private Integer rows = 3;

    private Integer cols = 6;
}
