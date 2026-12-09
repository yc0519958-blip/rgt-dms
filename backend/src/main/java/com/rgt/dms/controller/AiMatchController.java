package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.*;
import com.rgt.dms.service.AiMatchDispatchService;
import com.rgt.dms.service.AiMatchService;
import jakarta.validation.Valid;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/ai-match")
public class AiMatchController {

    private final AiMatchService aiMatchService;
    private final ObjectProvider<AiMatchDispatchService> dispatchService;

    public AiMatchController(AiMatchService aiMatchService,
                             ObjectProvider<AiMatchDispatchService> dispatchService) {
        this.aiMatchService = aiMatchService;
        this.dispatchService = dispatchService;
    }

    @PostMapping("/tasks")
    public ApiResponse<AiMatchTaskDto> create(@Valid @RequestBody AiMatchTaskCreateRequest request) {
        return ApiResponse.ok(aiMatchService.create(request.getRawId()));
    }

    @GetMapping("/tasks/pending")
    public ApiResponse<List<AiMatchTaskDto>> pending() {
        return ApiResponse.ok(aiMatchService.listPending());
    }

    @GetMapping("/tasks")
    public ApiResponse<AiMatchTaskDto> latestByRaw(@RequestParam Long rawId) {
        return ApiResponse.ok(aiMatchService.latestByRawId(rawId));
    }

    @GetMapping("/candidates")
    public ApiResponse<List<AiMatchCandidateDto>> candidates(
            @RequestParam(required = false) String asin,
            @RequestParam(required = false) Long rawId
    ) {
        return ApiResponse.ok(aiMatchService.listCandidates(asin, rawId));
    }

    @GetMapping("/tasks/{id}/bundle")
    public ApiResponse<AiMatchBundleDto> bundle(@PathVariable Long id) {
        return ApiResponse.ok(aiMatchService.bundle(id));
    }

    @PostMapping("/tasks/{id}/claim")
    public ApiResponse<AiMatchTaskDto> claim(@PathVariable Long id) {
        return ApiResponse.ok(aiMatchService.claim(id));
    }

    @PostMapping("/tasks/{id}/result")
    public ApiResponse<AiMatchTaskDto> result(@PathVariable Long id,
                                              @Valid @RequestBody AiMatchResultRequest request) {
        return ApiResponse.ok(aiMatchService.submitResult(id, request));
    }

    @PostMapping("/tasks/{id}/fail")
    public ApiResponse<AiMatchTaskDto> fail(@PathVariable Long id,
                                            @RequestBody(required = false) Map<String, String> body) {
        String msg = body == null ? null : body.get("errorMessage");
        if (msg == null && body != null) {
            msg = body.get("message");
        }
        return ApiResponse.ok(aiMatchService.fail(id, msg));
    }

    @PostMapping("/mark-running")
    public ApiResponse<RawProductDetail> markRunning(@RequestParam Long rawId) {
        return ApiResponse.ok(aiMatchService.markRunning(rawId));
    }

    @PostMapping("/apply")
    public ApiResponse<RawProductDetail> apply(@RequestParam Long rawId,
                                               @Valid @RequestBody AiMatchResultRequest request) {
        return ApiResponse.ok(aiMatchService.applyByRaw(rawId, request));
    }

    @PostMapping("/fail-by-raw")
    public ApiResponse<RawProductDetail> failByRaw(@RequestParam Long rawId,
                                                   @RequestBody(required = false) Map<String, String> body) {
        String msg = body == null ? null : body.get("errorMessage");
        if (msg == null && body != null) {
            msg = body.get("message");
        }
        return ApiResponse.ok(aiMatchService.failByRaw(rawId, msg));
    }

    /** Local profile only: spawn scripts for sdk_auto / paste_send. */
    @PostMapping("/dispatch")
    public ApiResponse<AiMatchDispatchResult> dispatch(@Valid @RequestBody AiMatchDispatchRequest request) {
        AiMatchDispatchService svc = dispatchService.getIfAvailable();
        if (svc == null) {
            return ApiResponse.ok(AiMatchDispatchResult.builder()
                    .accepted(false)
                    .mode(request.getMode())
                    .message("当前环境未启用本机 dispatch（仅 local profile）")
                    .build());
        }
        return ApiResponse.ok(svc.dispatch(request));
    }
}
