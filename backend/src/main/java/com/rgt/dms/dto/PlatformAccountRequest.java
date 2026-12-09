package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class PlatformAccountRequest {
    @NotNull
    private Platform platform;
    @NotBlank
    private String name;
    private String credentialsJson;
    private String proxyUrl;
    private Integer rateLimitMs = 500;
    private Boolean enabled = true;
    private Boolean mockMode = true;
}
