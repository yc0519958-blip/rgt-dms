package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.ImageSearchMatch;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface ImageSearchMatchRepository extends JpaRepository<ImageSearchMatch, Long> {

    List<ImageSearchMatch> findBySourceAsinOrderByMatchRankAscIdAsc(String sourceAsin);

    List<ImageSearchMatch> findByJobIdOrderByMatchRankAscIdAsc(Long jobId);

    Optional<ImageSearchMatch> findFirstBySourceAsinAndOfferId(String sourceAsin, String offerId);

    Optional<ImageSearchMatch> findFirstByJobIdAndOfferId(Long jobId, String offerId);
}
