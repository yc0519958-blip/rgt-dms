package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.domain.entity.Category;
import com.rgt.dms.domain.entity.CategoryRule;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.entity.Tag;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.dto.PlatformAccountRequest;
import com.rgt.dms.service.CategoryService;
import com.rgt.dms.service.PlatformAccountService;
import com.rgt.dms.service.TagService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/meta")
public class MetaController {

    private final CategoryService categoryService;
    private final TagService tagService;
    private final PlatformAccountService platformAccountService;

    public MetaController(CategoryService categoryService,
                          TagService tagService,
                          PlatformAccountService platformAccountService) {
        this.categoryService = categoryService;
        this.tagService = tagService;
        this.platformAccountService = platformAccountService;
    }

    @GetMapping("/platforms")
    public ApiResponse<List<String>> platforms() {
        return ApiResponse.ok(Arrays.stream(Platform.values()).map(Enum::name).toList());
    }

    @GetMapping("/categories")
    public ApiResponse<List<Category>> categories() {
        return ApiResponse.ok(categoryService.list());
    }

    @PostMapping("/categories")
    public ApiResponse<Category> createCategory(@RequestBody Map<String, Object> body) {
        String name = String.valueOf(body.get("name"));
        Long parentId = body.get("parentId") == null ? null : Long.valueOf(String.valueOf(body.get("parentId")));
        String code = body.get("code") == null ? null : String.valueOf(body.get("code"));
        return ApiResponse.ok(categoryService.create(name, parentId, code));
    }

    @GetMapping("/category-rules")
    public ApiResponse<List<CategoryRule>> rules() {
        return ApiResponse.ok(categoryService.listRules());
    }

    @PostMapping("/category-rules")
    public ApiResponse<CategoryRule> createRule(@RequestBody Map<String, Object> body) {
        String keyword = String.valueOf(body.get("keyword"));
        Long categoryId = Long.valueOf(String.valueOf(body.get("categoryId")));
        Integer priority = body.get("priority") == null ? 100 : Integer.valueOf(String.valueOf(body.get("priority")));
        return ApiResponse.ok(categoryService.createRule(keyword, categoryId, priority));
    }

    @GetMapping("/tags")
    public ApiResponse<List<Tag>> tags() {
        return ApiResponse.ok(tagService.list());
    }

    @PostMapping("/tags")
    public ApiResponse<Tag> createTag(@RequestBody Map<String, String> body) {
        return ApiResponse.ok(tagService.create(body.get("name"), body.get("color")));
    }

    @GetMapping("/accounts")
    public ApiResponse<List<PlatformAccount>> accounts() {
        return ApiResponse.ok(platformAccountService.list());
    }

    @PostMapping("/accounts")
    public ApiResponse<PlatformAccount> createAccount(@Valid @RequestBody PlatformAccountRequest request) {
        return ApiResponse.ok(platformAccountService.create(request));
    }

    @PutMapping("/accounts/{id}")
    public ApiResponse<PlatformAccount> updateAccount(@PathVariable Long id,
                                                      @Valid @RequestBody PlatformAccountRequest request) {
        return ApiResponse.ok(platformAccountService.update(id, request));
    }
}
