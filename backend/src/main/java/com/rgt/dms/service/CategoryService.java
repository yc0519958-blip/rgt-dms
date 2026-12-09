package com.rgt.dms.service;

import com.rgt.dms.domain.entity.Category;
import com.rgt.dms.domain.entity.CategoryRule;
import com.rgt.dms.repository.CategoryRepository;
import com.rgt.dms.repository.CategoryRuleRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

@Service
public class CategoryService {

    private final CategoryRepository categoryRepository;
    private final CategoryRuleRepository categoryRuleRepository;

    public CategoryService(CategoryRepository categoryRepository, CategoryRuleRepository categoryRuleRepository) {
        this.categoryRepository = categoryRepository;
        this.categoryRuleRepository = categoryRuleRepository;
    }

    public List<Category> list() {
        return categoryRepository.findAllByOrderByPathAsc();
    }

    @Transactional
    public Category create(String name, Long parentId, String code) {
        Category category = new Category();
        category.setName(name);
        category.setParentId(parentId);
        category.setCode(code);
        if (parentId != null) {
            Category parent = categoryRepository.findById(parentId)
                    .orElseThrow(() -> new IllegalArgumentException("父类目不存在"));
            category.setPath((parent.getPath() == null ? parent.getName() : parent.getPath()) + "/" + name);
        } else {
            category.setPath(name);
        }
        return categoryRepository.save(category);
    }

    /**
     * Find or create nested categories by display names, return leaf category.
     */
    @Transactional
    public Category findOrCreatePath(List<String> names) {
        if (names == null || names.isEmpty()) {
            return null;
        }
        List<String> cleaned = new ArrayList<>();
        for (String n : names) {
            if (n == null) continue;
            String t = n.trim();
            if (t.isEmpty()) continue;
            if (!cleaned.contains(t)) cleaned.add(t);
        }
        if (cleaned.isEmpty()) return null;

        Long parentId = null;
        Category current = null;
        StringBuilder pathBuilder = new StringBuilder();
        for (String name : cleaned) {
            if (pathBuilder.length() > 0) pathBuilder.append('/');
            pathBuilder.append(name);
            String path = pathBuilder.toString();
            Optional<Category> byPath = categoryRepository.findByPath(path);
            if (byPath.isPresent()) {
                current = byPath.get();
                parentId = current.getId();
                continue;
            }
            Optional<Category> byParentName = parentId == null
                    ? categoryRepository.findByParentIdIsNullAndName(name)
                    : categoryRepository.findByParentIdAndName(parentId, name);
            if (byParentName.isPresent()) {
                current = byParentName.get();
            } else {
                String code = name.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_");
                if (code.length() > 48) code = code.substring(0, 48);
                current = create(name, parentId, code);
            }
            parentId = current.getId();
        }
        return current;
    }

    public List<CategoryRule> listRules() {
        return categoryRuleRepository.findAll();
    }

    @Transactional
    public CategoryRule createRule(String keyword, Long categoryId, Integer priority) {
        if (!categoryRepository.existsById(categoryId)) {
            throw new IllegalArgumentException("类目不存在");
        }
        CategoryRule rule = new CategoryRule();
        rule.setKeyword(keyword);
        rule.setCategoryId(categoryId);
        rule.setPriority(priority == null ? 100 : priority);
        return categoryRuleRepository.save(rule);
    }
}
