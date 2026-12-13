package com.rgt.dms.research;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;
import java.util.*;

public interface ResearchRuns extends JpaRepository<ResearchRun,String> {
    boolean existsByStatusIn(Collection<String> statuses);
    List<ResearchRun> findByStatusInOrderByCreatedAtAsc(Collection<String> statuses);
    List<ResearchRun> findByCampaignIdOrderByCampaignRoundDesc(String campaignId);
    List<ResearchRun> findTop20ByOrderByCreatedAtDesc();

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from ResearchRun r where r.id = :id")
    Optional<ResearchRun> lockRun(String id);
}
