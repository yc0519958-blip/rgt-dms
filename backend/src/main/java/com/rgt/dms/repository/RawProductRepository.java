package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface RawProductRepository extends JpaRepository<RawProduct, Long> {
    Optional<RawProduct> findByPlatformAndPlatformProductId(Platform platform, String platformProductId);

    Page<RawProduct> findByStatus(ProductStatus status, Pageable pageable);

    List<RawProduct> findByStatusAndPlatform(ProductStatus status, Platform platform);

    List<RawProduct> findByJobId(Long jobId);

    long countByStatus(ProductStatus status);

    @Query("""
            SELECT COUNT(r) FROM RawProduct r
            WHERE r.status = :status
              AND r.platform <> :excludePlatform
              AND (r.candidateSyncedAt IS NULL OR r.fromCandidate = true)
            """)
    long countVisibleInCleanQueue(@Param("status") ProductStatus status,
                                  @Param("excludePlatform") Platform excludePlatform);

    @Query("""
            SELECT r.id FROM RawProduct r
            WHERE r.platform = :platform AND r.status = :status
              AND r.directCapturedAt IS NULL
              AND r.candidateSyncedAt IS NULL
              AND (r.fromCandidate IS NULL OR r.fromCandidate = false)
              AND r.id > :afterId
            ORDER BY r.id
            """)
    List<Long> findPendingCandidateSyncIds(Platform platform, ProductStatus status, Long afterId, Pageable pageable);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM RawProduct r WHERE r.id = :id")
    Optional<RawProduct> lockById(Long id);

    String SEARCH = """
            FROM RawProduct r
            WHERE (:status IS NULL OR r.status = :status)
              AND (r.candidateSyncedAt IS NULL OR r.fromCandidate = true)
              AND r.platform <> :excludePlatform
              AND (:platform IS NULL OR r.platform = :platform)
              AND (:jobId IS NULL OR r.jobId = :jobId)
            """;

    @Query(value = "SELECT r " + SEARCH + " ORDER BY coalesce(r.directCapturedAt, r.createdAt) DESC, r.id DESC",
            countQuery = "SELECT COUNT(r) " + SEARCH)
    Page<RawProduct> search(@Param("status") ProductStatus status,
                            @Param("excludePlatform") Platform excludePlatform,
                            @Param("platform") Platform platform,
                            @Param("jobId") Long jobId,
                            Pageable pageable);
}
