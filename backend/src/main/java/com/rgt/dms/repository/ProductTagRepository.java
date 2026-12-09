package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.ProductTag;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ProductTagRepository extends JpaRepository<ProductTag, Long> {
    List<ProductTag> findByProductId(Long productId);
    void deleteByProductIdAndTagId(Long productId, Long tagId);
    void deleteByProductId(Long productId);
    boolean existsByProductIdAndTagId(Long productId, Long tagId);
}
