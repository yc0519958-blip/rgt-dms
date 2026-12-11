package com.rgt.dms.research;

import org.springframework.data.jpa.repository.*;
import org.springframework.transaction.annotation.Transactional;
import java.time.Instant;
import java.util.*;

public interface ResearchRuns extends JpaRepository<ResearchRun,String> {
    List<ResearchRun> findTop20ByOrderByCreatedAtDesc();
    Optional<ResearchRun> findFirstByStatusOrderByCreatedAtAsc(String status);
    @Transactional @Modifying
    @Query("update ResearchRun r set r.status='RESEARCHING', r.startedAt=:now, r.version=r.version+1 where r.id=:id and r.status='QUEUED'")
    int claim(String id, Instant now);
    @Transactional @Modifying
    @Query("update ResearchRun r set r.status='FAILED', r.error='研究中断，可重新建立任务', r.version=r.version+1 where r.status='RESEARCHING' and r.startedAt<:cutoff")
    int expire(Instant cutoff);
}
