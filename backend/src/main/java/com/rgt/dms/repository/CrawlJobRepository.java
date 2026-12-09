package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.CrawlJob;
import com.rgt.dms.domain.enums.JobStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CrawlJobRepository extends JpaRepository<CrawlJob, Long> {
    Page<CrawlJob> findAllByOrderByCreatedAtDesc(Pageable pageable);
    List<CrawlJob> findByStatus(JobStatus status);
}
