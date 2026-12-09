package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.domain.entity.CrawlJob;
import com.rgt.dms.domain.entity.CrawlJobItem;
import com.rgt.dms.dto.CrawlJobRequest;
import com.rgt.dms.service.CrawlJobService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/crawl/jobs")
public class CrawlController {

    private final CrawlJobService crawlJobService;

    public CrawlController(CrawlJobService crawlJobService) {
        this.crawlJobService = crawlJobService;
    }

    @GetMapping
    public ApiResponse<PageResult<CrawlJob>> list(@RequestParam(defaultValue = "0") int page,
                                                  @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.ok(crawlJobService.list(page, size));
    }

    @GetMapping("/{id}")
    public ApiResponse<CrawlJob> get(@PathVariable Long id) {
        return ApiResponse.ok(crawlJobService.get(id));
    }

    @GetMapping("/{id}/items")
    public ApiResponse<List<CrawlJobItem>> items(@PathVariable Long id) {
        return ApiResponse.ok(crawlJobService.items(id));
    }

    @PostMapping
    public ApiResponse<CrawlJob> create(@Valid @RequestBody CrawlJobRequest request) {
        return ApiResponse.ok(crawlJobService.createAndStart(request));
    }
}
