package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.SelectionGrade;
import com.rgt.dms.dto.CandidateGradeUpdateRequest;
import com.rgt.dms.dto.CandidateItemRequest;
import com.rgt.dms.dto.CandidateSyncToCleanRequest;
import com.rgt.dms.service.CandidateItemService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/candidate-data")
public class CandidateDataController {

    private final CandidateItemService candidateItemService;

    public CandidateDataController(CandidateItemService candidateItemService) {
        this.candidateItemService = candidateItemService;
    }

    @GetMapping
    public ApiResponse<PageResult<CandidateItem>> search(
            @RequestParam(required = false) Platform platform,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) SelectionGrade grade,
            @RequestParam(defaultValue = "false") boolean withImage,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String visualGroup,
            @RequestParam(defaultValue = "false") boolean onlyGrouped,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ApiResponse.ok(candidateItemService.search(
                platform, q, grade, withImage, visualGroup, onlyGrouped, keyword, page, size));
    }

    @GetMapping("/selection/ids")
    public ApiResponse<List<Long>> selectionIds(@RequestParam(required = false) Platform platform,
                                                @RequestParam(required = false) String q,
                                                @RequestParam(required = false) String keyword,
                                                @RequestParam(defaultValue = "PENDING") SelectionGrade grade) {
        return ApiResponse.ok(candidateItemService.selectionIds(platform, q, grade, keyword));
    }

    public record SelectionPlanRequest(List<Long> ids, List<String> keywords) {}

    @PostMapping("/selection/keyword-groups")
    public ApiResponse<List<CandidateItemService.SelectionKeywordGroup>> selectionKeywordGroups(
            @RequestBody SelectionPlanRequest request) {
        return ApiResponse.ok(candidateItemService.selectionKeywordGroups(
                request.ids(), request.keywords() == null ? List.of() : request.keywords()));
    }

    @PostMapping("/visual-groups/analyze")
    public ApiResponse<Map<String, Object>> analyzeVisualGroups(
            @RequestParam(required = false, defaultValue = "AMAZON") Platform platform,
            @RequestParam(defaultValue = "true") boolean dryRun,
            @RequestParam(required = false) Integer threshold
    ) {
        return ApiResponse.ok(candidateItemService.analyzeVisualGroups(platform, dryRun, threshold));
    }

    @PostMapping("/visual-groups/clear")
    public ApiResponse<Map<String, Object>> clearVisualGroups(
            @RequestParam(required = false, defaultValue = "AMAZON") Platform platform
    ) {
        return ApiResponse.ok(candidateItemService.clearVisualGroups(platform));
    }

    @PostMapping("/rule-disqualify")
    public ApiResponse<Map<String, Object>> ruleDisqualify(
            @RequestParam(required = false, defaultValue = "AMAZON") Platform platform,
            @RequestParam(required = false, defaultValue = "false") boolean dryRun
    ) {
        return ApiResponse.ok(candidateItemService.ruleDisqualify(platform, dryRun));
    }

    @DeleteMapping("/by-platform")
    public ApiResponse<Map<String, Object>> deleteByPlatform(@RequestParam Platform platform) {
        long deleted = candidateItemService.deleteByPlatform(platform);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("platform", platform.name());
        body.put("deleted", deleted);
        return ApiResponse.ok(body);
    }

    @PostMapping("/batch-delete")
    public ApiResponse<Map<String, Object>> batchDelete(@RequestBody List<Long> ids) {
        int deleted = candidateItemService.deleteBatch(ids);
        return ApiResponse.ok(Map.of("deleted", deleted));
    }

    /**
     * Sync QUALIFIED candidates into 标准化清洗 (AMAZON RawProduct RAW).
     * Body ids optional: empty/null syncs all QUALIFIED; otherwise only those ids (non-qualified skipped).
     */
    @PostMapping("/sync-to-clean")
    public ApiResponse<Map<String, Object>> syncToClean(
            @RequestBody(required = false) CandidateSyncToCleanRequest request) {
        List<Long> ids = request == null ? null : request.getIds();
        return ApiResponse.ok(candidateItemService.syncQualifiedToClean(ids));
    }

    @DeleteMapping("/all")
    public ApiResponse<Map<String, Object>> deleteAll() {
        long deleted = candidateItemService.deleteAllItems();
        return ApiResponse.ok(Map.of("deleted", deleted));
    }

    @GetMapping("/{id}")
    public ApiResponse<CandidateItem> get(@PathVariable Long id) {
        return ApiResponse.ok(candidateItemService.get(id));
    }

    @PostMapping
    public ApiResponse<CandidateItem> create(@Valid @RequestBody CandidateItemRequest request) {
        return ApiResponse.ok(candidateItemService.create(request));
    }

    @PutMapping("/{id}")
    public ApiResponse<CandidateItem> update(@PathVariable Long id,
                                             @Valid @RequestBody CandidateItemRequest request) {
        return ApiResponse.ok(candidateItemService.update(id, request));
    }

    @PatchMapping("/{id}/grade")
    public ApiResponse<CandidateItem> updateGrade(@PathVariable Long id,
                                                  @Valid @RequestBody CandidateGradeUpdateRequest request) {
        String raw = request.getGrade() == null ? "" : request.getGrade().trim();
        SelectionGrade grade;
        try {
            grade = SelectionGrade.valueOf(raw.toUpperCase());
        } catch (Exception e) {
            grade = SelectionGrade.fromPayload(raw);
            if (grade == SelectionGrade.PENDING && !raw.equalsIgnoreCase("PENDING") && !raw.equals("待评级")) {
                throw new IllegalArgumentException("非法评级: " + request.getGrade());
            }
        }
        return ApiResponse.ok(candidateItemService.updateGrade(id, grade, request.getNote()));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable Long id) {
        candidateItemService.delete(id);
        return ApiResponse.ok(null);
    }
}
