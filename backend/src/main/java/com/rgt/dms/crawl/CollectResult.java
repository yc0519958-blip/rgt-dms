package com.rgt.dms.crawl;

import lombok.Builder;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
@Builder
public class CollectResult {
    @Builder.Default
    private List<CollectedItem> items = new ArrayList<>();
    private String message;
    private boolean success;
}
