package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.ImageSearchMatchDto;
import com.rgt.dms.service.ImageSearchMatchService;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/image-search-matches")
public class ImageSearchMatchController {

    private final ImageSearchMatchService imageSearchMatchService;

    public ImageSearchMatchController(ImageSearchMatchService imageSearchMatchService) {
        this.imageSearchMatchService = imageSearchMatchService;
    }

    /** 按亚马逊 ASIN 查询同款关联（最多 3 条） */
    @GetMapping
    public ApiResponse<List<ImageSearchMatchDto>> listByAsin(@RequestParam String asin) {
        return ApiResponse.ok(imageSearchMatchService.listByAsin(asin));
    }
}
