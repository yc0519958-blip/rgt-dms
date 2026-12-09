package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.ImageSearchJob;
import com.rgt.dms.domain.enums.ImageSearchJobStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;

public interface ImageSearchJobRepository extends JpaRepository<ImageSearchJob, Long> {

    long countByStatus(ImageSearchJobStatus status);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            SELECT j from ImageSearchJob j
            WHERE j.status = :status
            ORDER BY j.createdAt ASC
            """)
    List<ImageSearchJob> findByStatusForUpdate(@Param("status") ImageSearchJobStatus status, Pageable pageable);

    @Modifying(clearAutomatically = true)
    @Query("""
            UPDATE ImageSearchJob j
            SET j.status = :pending,
                j.claimedAt = NULL,
                j.errorMessage = NULL
            WHERE j.status = :claimed
              AND j.claimedAt IS NOT NULL
              AND j.claimedAt < :before
            """)
    int reclaimStaleClaimed(@Param("before") Instant before,
                            @Param("pending") ImageSearchJobStatus pending,
                            @Param("claimed") ImageSearchJobStatus claimed);
}
