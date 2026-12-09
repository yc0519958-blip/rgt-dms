package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.CrawlJobItem;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CrawlJobItemRepository extends JpaRepository<CrawlJobItem, Long> {
    List<CrawlJobItem> findByJobIdOrderByIdAsc(Long jobId);
}
