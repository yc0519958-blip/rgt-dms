package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.RawProductDetail;
import com.rgt.dms.dto.RawProductPreview;
import com.rgt.dms.repository.RawProductRepository;
import com.rgt.dms.service.CleanPipelineService;
import com.rgt.dms.service.RawPreviewMapper;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/clean")
public class CleanController {

    private final CleanPipelineService cleanPipelineService;
    private final RawProductRepository rawProductRepository;
    private final RawPreviewMapper rawPreviewMapper;

    public CleanController(CleanPipelineService cleanPipelineService,
                           RawProductRepository rawProductRepository,
                           RawPreviewMapper rawPreviewMapper) {
        this.cleanPipelineService = cleanPipelineService;
        this.rawProductRepository = rawProductRepository;
        this.rawPreviewMapper = rawPreviewMapper;
    }

    @GetMapping("/raw")
    public ApiResponse<PageResult<RawProductPreview>> rawList(
            @RequestParam(required = false) ProductStatus status,
            @RequestParam(required = false) Platform platform,
            @RequestParam(required = false) Long jobId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        ProductStatus st = status == null ? ProductStatus.RAW : status;
        if (platform == Platform.ALIBABA_1688) {
            return ApiResponse.ok(PageResult.from(Page.empty(PageRequest.of(page, size))));
        }
        // 1688 goes to 1688管理; keep clean/crawl queues for other platforms only.
        Page<RawProduct> rawPage = rawProductRepository.search(
                st, Platform.ALIBABA_1688, platform, jobId, PageRequest.of(page, size));
        Page<RawProductPreview> previewPage = rawPage.map(rawPreviewMapper::toPreview);
        return ApiResponse.ok(PageResult.from(previewPage));
    }

    @GetMapping("/raw/{id}")
    public ApiResponse<RawProductDetail> rawDetail(@PathVariable Long id) {
        RawProduct raw = rawProductRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + id));
        return ApiResponse.ok(rawPreviewMapper.toDetail(raw));
    }

    @PostMapping("/raw/{id}")
    public ApiResponse<Product> cleanOne(@PathVariable Long id) {
        return ApiResponse.ok(cleanPipelineService.cleanOne(id));
    }

    @PostMapping("/raw/batch")
    public ApiResponse<Map<String, Object>> cleanBatch(@RequestBody List<Long> ids) {
        return ApiResponse.ok(cleanPipelineService.reclean(ids));
    }

    @PostMapping("/raw/batch-delete")
    public ApiResponse<Map<String, Object>> deleteRawBatch(@RequestBody List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return ApiResponse.ok(Map.of("deleted", 0));
        }
        int deleted = 0;
        for (Long id : ids) {
            if (id != null && rawProductRepository.existsById(id)) {
                rawProductRepository.deleteById(id);
                deleted++;
            }
        }
        return ApiResponse.ok(Map.of("deleted", deleted));
    }

    @DeleteMapping("/raw/{id}")
    public ApiResponse<Void> deleteRawOne(@PathVariable Long id) {
        if (!rawProductRepository.existsById(id)) {
            throw new IllegalArgumentException("RAW 记录不存在: " + id);
        }
        rawProductRepository.deleteById(id);
        return ApiResponse.ok("deleted", null);
    }

    @PostMapping("/pending")
    public ApiResponse<Map<String, Object>> cleanPending(@RequestParam(defaultValue = "100") int batchSize) {
        cleanPipelineService.cleanPendingAsync(batchSize);
        return ApiResponse.ok(Map.of("queued", batchSize));
    }

    @PostMapping("/products/{productId}/tags")
    public ApiResponse<Void> assignTags(@PathVariable Long productId, @RequestBody List<Long> tagIds) {
        cleanPipelineService.assignTags(productId, tagIds);
        return ApiResponse.ok("tagged", null);
    }

    @GetMapping("/stats")
    public ApiResponse<Map<String, Object>> stats() {
        return ApiResponse.ok(Map.of(
                "rawPending", rawProductRepository.countVisibleInCleanQueue(
                        ProductStatus.RAW, Platform.ALIBABA_1688),
                "cleaned", rawProductRepository.countVisibleInCleanQueue(
                        ProductStatus.CLEANED, Platform.ALIBABA_1688)
        ));
    }

    /** Move pending 1688 RAW into products for 1688管理. */
    @PostMapping("/transfer-1688")
    public ApiResponse<Map<String, Object>> transfer1688() {
        return ApiResponse.ok(cleanPipelineService.transfer1688Raw());
    }
}
