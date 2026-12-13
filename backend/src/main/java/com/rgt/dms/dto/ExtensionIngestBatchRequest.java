package com.rgt.dms.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class ExtensionIngestBatchRequest {
    private boolean detailVariants;
    /** Only populated for a server-issued search. Detail captures never belong to a search job. */
    public record Dispatch(@jakarta.validation.constraints.Positive long jobId,
            @jakarta.validation.constraints.NotBlank @jakarta.validation.constraints.Size(max=64) String batchId,
            @jakarta.validation.constraints.NotBlank String keyword) {}
    @Valid private Dispatch dispatch;

    @NotEmpty
    @Valid
    private List<ExtensionIngestRequest> items = new ArrayList<>();
}
