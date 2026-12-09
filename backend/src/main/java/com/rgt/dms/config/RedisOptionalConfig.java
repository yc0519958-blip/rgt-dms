package com.rgt.dms.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;

@Configuration
@ConditionalOnProperty(prefix = "rgt.redis", name = "enabled", havingValue = "true")
public class RedisOptionalConfig {
    // Redis auto-config is active only when rgt.redis.enabled=true.
}
