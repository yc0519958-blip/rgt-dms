package com.rgt.dms.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;

/** Snapshot in dispatch order. Submitted terms must match the job before any snapshot is saved. */
public record AmazonBatchProgress(@NotBlank @Size(max=64) String batchId,
        @NotEmpty @Size(max=100) List<@NotNull @Valid Term> tasks) {
    public record Term(@NotBlank String keyword,
            @NotBlank @Pattern(regexp="QUEUED|LOADING|READY|RUNNING|PAUSED|COMPLETED|FAILED|CANCELLED") String status,
            @Min(0) int pagesDone, @Min(0) int itemCount, @Min(0) int ingestedCount,
            @Min(0) int skippedCount, @Size(max=240) String error) {}
}
