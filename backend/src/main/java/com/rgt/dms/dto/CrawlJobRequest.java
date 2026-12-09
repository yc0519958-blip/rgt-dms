package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class CrawlJobRequest {
    @NotNull
    private Platform platform;
    @NotBlank
    private String name;
    private Long accountId;
    private String keyword;
    /** Marketplace site code, e.g. US for amazon.com */
    private String site;
    private String categoryHint;
    private List<String> targets = new ArrayList<>();
    private Integer limit = 20;
}
