package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest;
import com.rgt.dms.dto.AmazonBatchProgress;
import com.rgt.dms.dto.AmazonKeywordBatchCreateRequest;
import com.rgt.dms.dto.AmazonKeywordBatchRunningRequest;
import com.rgt.dms.service.AmazonKeywordBatchJobService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/extension/amazon-keyword-batches")
public class AmazonKeywordBatchJobController {

    private final AmazonKeywordBatchJobService amazonKeywordBatchJobService;

    public AmazonKeywordBatchJobController(AmazonKeywordBatchJobService amazonKeywordBatchJobService) {
        this.amazonKeywordBatchJobService = amazonKeywordBatchJobService;
    }

    @PostMapping
    public ApiResponse<Map<String, Object>> create(@Valid @RequestBody AmazonKeywordBatchCreateRequest request) {
        return ApiResponse.ok(amazonKeywordBatchJobService.create(request));
    }

    @GetMapping
    public ApiResponse<Map<String, Object>> list(@RequestParam(defaultValue = "0") int page,
                                                 @RequestParam(defaultValue = "50") int size) {
        return ApiResponse.ok(amazonKeywordBatchJobService.listRecent(page, size));
    }

    @PostMapping("/claim")
    public ApiResponse<Map<String, Object>> claim() {
        return ApiResponse.ok(amazonKeywordBatchJobService.claim());
    }

    @GetMapping("/active")
    public ApiResponse<Map<String, Object>> active() {
        return ApiResponse.ok(amazonKeywordBatchJobService.latestActive());
    }

    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> get(@PathVariable Long id) {
        return ApiResponse.ok(amazonKeywordBatchJobService.get(id));
    }

    @PostMapping("/{id}/running")
    public ApiResponse<Map<String, Object>> running(@PathVariable Long id,
                                                    @RequestBody(required = false) AmazonKeywordBatchRunningRequest request) {
        return ApiResponse.ok(amazonKeywordBatchJobService.markRunning(id, request));
    }

    @PostMapping("/{id}/pause")
    public ApiResponse<Map<String, Object>> pause(@PathVariable Long id) {
        return ApiResponse.ok(amazonKeywordBatchJobService.markPaused(id));
    }

    @PostMapping("/{id}/progress")
    public ApiResponse<?> progress(@PathVariable Long id,@Valid @RequestBody AmazonBatchProgress report) {
        amazonKeywordBatchJobService.progress(id,report);
        return ApiResponse.ok(Map.of());
    }

    @PostMapping("/{id}/complete")
    public ApiResponse<Map<String, Object>> complete(@PathVariable Long id,
                                                     @Valid @RequestBody(required = false) AmazonKeywordBatchCompleteRequest request) {
        return ApiResponse.ok(amazonKeywordBatchJobService.complete(id, request));
    }
}
