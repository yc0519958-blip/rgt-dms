package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.AmazonKeywordBatchJob;
import com.rgt.dms.domain.enums.AmazonKeywordBatchJobStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface AmazonKeywordBatchJobRepository extends JpaRepository<AmazonKeywordBatchJob, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            SELECT j FROM AmazonKeywordBatchJob j
            WHERE j.status = :status
            ORDER BY j.createdAt ASC
            """)
    List<AmazonKeywordBatchJob> findByStatusForUpdate(@Param("status") AmazonKeywordBatchJobStatus status,
                                                      Pageable pageable);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select j from AmazonKeywordBatchJob j where j.id = :id")
    Optional<AmazonKeywordBatchJob> lockJob(@Param("id") Long id);

    List<AmazonKeywordBatchJob> findByStatusInOrderByCreatedAtAsc(Collection<AmazonKeywordBatchJobStatus> statuses);

    long countByStatusIn(Collection<AmazonKeywordBatchJobStatus> statuses);

    Optional<AmazonKeywordBatchJob> findFirstByStatusInOrderByCreatedAtDesc(
            Collection<AmazonKeywordBatchJobStatus> statuses);

    Page<AmazonKeywordBatchJob> findAllByOrderByCreatedAtDesc(Pageable pageable);
}
