package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.Category;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface CategoryRepository extends JpaRepository<Category, Long> {
    List<Category> findByParentIdOrderByNameAsc(Long parentId);
    List<Category> findAllByOrderByPathAsc();
    Optional<Category> findByParentIdAndName(Long parentId, String name);
    Optional<Category> findByParentIdIsNullAndName(String name);
    Optional<Category> findByPath(String path);
}
