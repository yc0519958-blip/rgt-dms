package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface ProductRepository extends JpaRepository<Product, Long> {

    Optional<Product> findByPlatformAndPlatformProductId(Platform platform, String platformProductId);

    List<Product> findByPlatformNotOrderByIdAsc(Platform platform);

    List<Product> findByIdIn(List<Long> ids);

    Product findTopByProductCodeStartingWithOrderByProductCodeDesc(String prefix);

    Optional<Product> findByProductCode(String productCode);

    @Query("""
            SELECT p FROM Product p
            WHERE (:platform IS NULL OR p.platform = :platform)
              AND (:excludePlatform IS NULL OR p.platform <> :excludePlatform)
              AND (:status IS NULL OR p.status = :status)
              AND (:categoryId IS NULL OR p.categoryId = :categoryId)
              AND (:sku IS NULL OR LOWER(p.sku) LIKE LOWER(CONCAT('%', :sku, '%')))
              AND (:title IS NULL OR LOWER(p.title) LIKE LOWER(CONCAT('%', :title, '%')))
              AND (:productCode IS NULL OR LOWER(p.productCode) LIKE LOWER(CONCAT('%', :productCode, '%')))
            """)
    Page<Product> search(@Param("platform") Platform platform,
                         @Param("excludePlatform") Platform excludePlatform,
                         @Param("status") ProductStatus status,
                         @Param("categoryId") Long categoryId,
                         @Param("sku") String sku,
                         @Param("title") String title,
                         @Param("productCode") String productCode,
                         Pageable pageable);
}
