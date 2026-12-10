package com.rgt.dms.dto;

import com.rgt.dms.domain.enums.Platform;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class CandidateAsinExistsRequest {
    private Platform platform = Platform.AMAZON;
    private String site;
    private String keyword;
    private boolean recordSearchHit;
    private List<String> asins = new ArrayList<>();
}
