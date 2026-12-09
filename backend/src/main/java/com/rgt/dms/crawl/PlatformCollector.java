package com.rgt.dms.crawl;

import com.rgt.dms.domain.enums.Platform;

public interface PlatformCollector {
    Platform platform();

    CollectResult collect(CollectContext context);
}
