package com.rgt.dms.crawl;

import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import lombok.Builder;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
@Builder
public class CollectContext {
    private Platform platform;
    private PlatformAccount account;
    private String keyword;
    /** Marketplace site code, e.g. US */
    private String site;
    /** Host only, e.g. www.amazon.com */
    private String marketplaceHost;
    private String categoryHint;
    private List<String> targets;
    private int limit;
    private Map<String, Object> extra;
}
