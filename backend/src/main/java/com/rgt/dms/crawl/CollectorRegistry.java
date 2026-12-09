package com.rgt.dms.crawl;

import com.rgt.dms.domain.enums.Platform;
import org.springframework.stereotype.Component;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;

@Component
public class CollectorRegistry {

    private final Map<Platform, PlatformCollector> collectors = new EnumMap<>(Platform.class);

    public CollectorRegistry(List<PlatformCollector> collectorList) {
        for (PlatformCollector collector : collectorList) {
            collectors.put(collector.platform(), collector);
        }
    }

    public PlatformCollector get(Platform platform) {
        PlatformCollector collector = collectors.get(platform);
        if (collector == null) {
            throw new IllegalArgumentException("No collector for platform: " + platform);
        }
        return collector;
    }
}
