package com.rgt.dms.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class ExtensionIngestBatchRequest {
    private boolean detailVariants;

    @NotEmpty
    @Valid
    private List<ExtensionIngestRequest> items = new ArrayList<>();
}
