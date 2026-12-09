package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.ImageSearchJobCompleteRequest;
import com.rgt.dms.dto.ImageSearchJobCreateRequest;
import com.rgt.dms.dto.ImageSearchMatchDto;
import com.rgt.dms.dto.ImageSearchOffersReportRequest;
import com.rgt.dms.service.ImageSearchJobService;
import com.rgt.dms.service.ImageSearchMatchService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/extension/image-search-jobs")
public class ImageSearchJobController {

    private final ImageSearchJobService imageSearchJobService;
    private final ImageSearchMatchService imageSearchMatchService;

    public ImageSearchJobController(ImageSearchJobService imageSearchJobService,
                                    ImageSearchMatchService imageSearchMatchService) {
        this.imageSearchJobService = imageSearchJobService;
        this.imageSearchMatchService = imageSearchMatchService;
    }

    @PostMapping
    public ApiResponse<Map<String, Object>> create(@Valid @RequestBody ImageSearchJobCreateRequest request) {
        return ApiResponse.ok(imageSearchJobService.create(request));
    }

    @PostMapping("/claim")
    public ApiResponse<Map<String, Object>> claim() {
        return ApiResponse.ok(imageSearchJobService.claim());
    }

    @GetMapping("/pending-count")
    public ApiResponse<Map<String, Object>> pendingCount() {
        return ApiResponse.ok(imageSearchJobService.pendingCount());
    }

    @GetMapping("/{id}")
    public ApiResponse<Map<String, Object>> get(@PathVariable Long id) {
        return ApiResponse.ok(imageSearchJobService.get(id));
    }

    @PostMapping("/{id}/complete")
    public ApiResponse<Map<String, Object>> complete(@PathVariable Long id,
                                                     @RequestBody(required = false) ImageSearchJobCompleteRequest request) {
        return ApiResponse.ok(imageSearchJobService.complete(id, request));
    }

    /** 图搜结果页上报前 3 条 offer → 状态「待抓取」（可带 title/imageUrl） */
    @PostMapping("/{id}/offers")
    public ApiResponse<List<ImageSearchMatchDto>> reportOffers(
            @PathVariable Long id,
            @RequestBody ImageSearchOffersReportRequest request) {
        return ApiResponse.ok(imageSearchMatchService.reportOffers(id, request == null
                ? new ImageSearchOffersReportRequest()
                : request));
    }

    @GetMapping("/{id}/matches")
    public ApiResponse<List<ImageSearchMatchDto>> matchesByJob(@PathVariable Long id) {
        return ApiResponse.ok(imageSearchMatchService.listByJobId(id));
    }
}
