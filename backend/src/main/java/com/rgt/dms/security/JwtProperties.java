package com.rgt.dms.security;

import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Getter
@Setter
@Component
@ConfigurationProperties(prefix = "rgt.jwt")
public class JwtProperties {
    private String secret;
    private int expireHours = 24;
}
