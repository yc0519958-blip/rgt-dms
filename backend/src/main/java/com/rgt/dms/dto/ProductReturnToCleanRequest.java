package com.rgt.dms.dto;

import lombok.Data;

import java.util.List;

@Data
public class ProductReturnToCleanRequest {
    /** Optional; when empty/null, return all non-1688 products. */
    private List<Long> ids;
}
