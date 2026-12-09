package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.ProductRequest;
import com.rgt.dms.dto.ProductReturnToCleanRequest;
import com.rgt.dms.service.BulkImportService;
import com.rgt.dms.service.ProductService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/products")
public class ProductController {

    private final ProductService productService;
    private final BulkImportService bulkImportService;

    public ProductController(ProductService productService, BulkImportService bulkImportService) {
        this.productService = productService;
        this.bulkImportService = bulkImportService;
    }

    @GetMapping
    public ApiResponse<PageResult<Product>> search(
            @RequestParam(required = false) Platform platform,
            @RequestParam(required = false) Platform excludePlatform,
            @RequestParam(required = false) ProductStatus status,
            @RequestParam(required = false) Long categoryId,
            @RequestParam(required = false) String sku,
            @RequestParam(required = false) String title,
            @RequestParam(required = false) String productCode,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ApiResponse.ok(productService.search(
                platform, excludePlatform, status, categoryId, sku, title, productCode, page, size));
    }

    @GetMapping("/{id}")
    public ApiResponse<Product> get(@PathVariable Long id) {
        return ApiResponse.ok(productService.get(id));
    }

    @PostMapping
    public ApiResponse<Product> create(@Valid @RequestBody ProductRequest request) {
        return ApiResponse.ok(productService.create(request));
    }

    @PutMapping("/{id}")
    public ApiResponse<Product> update(@PathVariable Long id, @Valid @RequestBody ProductRequest request) {
        return ApiResponse.ok(productService.update(id, request));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable Long id) {
        productService.delete(id);
        return ApiResponse.ok("deleted", null);
    }

    @PostMapping("/batch-delete")
    public ApiResponse<Map<String, Object>> batchDelete(@RequestBody List<Long> ids) {
        int deleted = productService.deleteBatch(ids);
        return ApiResponse.ok(Map.of("deleted", deleted));
    }

    /**
     * Return products to 标准化清洗: reset RAW to pending and delete product archives.
     * Body ids optional — empty/null returns all non-1688 products.
     */
    @PostMapping("/return-to-clean")
    public ApiResponse<Map<String, Object>> returnToClean(
            @RequestBody(required = false) ProductReturnToCleanRequest request) {
        List<Long> ids = request == null ? null : request.getIds();
        return ApiResponse.ok(productService.returnToClean(ids));
    }

    @PostMapping("/bulk-sample")
    public ApiResponse<Map<String, Object>> bulkSample(
            @RequestParam(defaultValue = "1000") int count,
            @RequestParam(required = false) Platform platform
    ) {
        return ApiResponse.ok(bulkImportService.generateSamples(count, platform));
    }
}
