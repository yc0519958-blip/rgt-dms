package com.rgt.dms.research;

import com.rgt.dms.security.DeviceAccess;
import com.rgt.dms.repository.UserAccountRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import org.junit.jupiter.api.Test;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:planner;MODE=PostgreSQL;DB_CLOSE_DELAY=-1","rgt.ai-match.dispatch-enabled=false"})
@Transactional
class PlannerIntegrationTest {
    @Autowired SelectionPlanner planner;
    @Autowired ResearchWorker worker;
    @Autowired DeviceAccess devices;
    @Autowired UserAccountRepository users;
    @Autowired TradeController trade;
    @Autowired com.rgt.dms.service.AmazonKeywordBatchJobService jobs;
    @Autowired com.rgt.dms.repository.CandidateItemRepository candidates;
    @Autowired ResearchRuns runs;

    @Test void observationSamplingFeedsOnlyFreshCandidatesToOneReview() throws Exception {
        var now=Instant.now();
        var local=now.atZone(ZoneOffset.UTC);
        planner.update(new SelectionPlanner.Settings(true,Set.of(local.getDayOfWeek().getValue()),"UTC",
                local.toLocalTime().toString().substring(0,5),30,1,2,"",true,18,20,30,20));
        var id=planner.tick(now).get("id");
        String source="https://fyndiq.se/test", policy="https://support.fyndiq.se/test";
        var findings=new ResearchPlan.Findings("调查","反对","成本未知","询价","REVIEW","REVIEW",List.of("tvätt"),null);
        var d=new ResearchPlan.Direction("洗衣袋","需求","依据","竞争","痛点","理由","运费待核查",
                source,local.toLocalDate().toString(),List.of("wash bags","new bags"),false,"","","REVIEW","待询价",policy,findings);
        var run=worker.apply(id,new ResearchPlan(List.of(d)),Set.of(source,policy));
        assertTrue(run.getActionsJson().contains("SAMPLE"));
        assertEquals(List.of("wash bags"),jobs.get(run.getJobId()).get("keywords"));
        assertEquals(2,jobs.get(run.getJobId()).get("endPage"));
        var candidate=new com.rgt.dms.domain.entity.CandidateItem();
        candidate.setReferenceAsin("B000000001");
        candidate.setSite("US");
        candidate.setTitle("Wash bags");
        candidate.setPlatform(com.rgt.dms.domain.enums.Platform.AMAZON);
        candidate.setMainImageUrl("https://example.org/image.jpg");
        candidate.addSearchKeyword("wash bags");
        candidates.saveAndFlush(candidate);
        jobs.complete(run.getJobId(),new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        assertEquals(Map.of("reviewIds",List.of(candidate.getId())),planner.claim().getData());
        assertEquals(Map.of(),planner.claim().getData());
    }

    @Test void scheduleRespectsWindowAndRecoversOnlyUnopenedTabs() throws Exception {
        var now=Instant.parse("2026-12-14T00:03:00Z");
        assertTrue(planner.tick(now).isEmpty());
        planner.update(new SelectionPlanner.Settings(true,Set.of(1),"Asia/Shanghai","08:00",60,2,1,"",true,0,20,30,20));
        assertTrue(planner.tick(now.minusSeconds(300)).isEmpty());
        assertTrue(planner.tick(now.plusSeconds(3600)).isEmpty());
        var claim=planner.tick(now);
        assertNotNull(claim.get("id"));
        assertTrue(planner.tick(now.plusSeconds(60)).isEmpty());
        assertEquals(claim,planner.tick(now.plusSeconds(190)));
        assertTrue(worker.open(claim.get("id")).get("prompt").contains("30%"));
        assertTrue(planner.tick(now.plusSeconds(390)).isEmpty());
        worker.cancel(claim.get("id"));
        assertTrue(planner.tick(now.plusSeconds(600)).isEmpty());
        assertTrue(planner.tick(now.plus(Duration.ofDays(1))).isEmpty());
        assertNotEquals(claim,planner.tick(now.plus(Duration.ofDays(7))));
    }
    @Test void revocationTakesEffectWithoutRestart() {
        var owner=users.findByUsername("admin").orElseThrow().getId();
        var token=devices.pair(devices.issue(owner));
        assertEquals("admin",devices.identify(token,"/api/planner/claim"));
        assertNull(devices.identify(token,"/api/devices"));
        devices.revoke(owner,devices.list(owner).getFirst().id());
        assertNull(devices.identify(token,"/api/planner/claim"));
    }
    @Test void dailyImportsReplaceAndRejectDuplicateLines() {
        var day=LocalDate.now();
        var entry=new TradeController.Entry(day,"B000000000","a",List.of(100d,10d,1d,1d,0d,15d));
        var batch=new TradeController.Batch(List.of(entry));
        trade.save("sales",batch);
        trade.save("sales",batch);
        var result=(Map<?,?>)trade.report(day,7).getData();
        assertEquals(List.of(entry),result.get("sales"));
        assertThrows(IllegalArgumentException.class,()->trade.save("sales",new TradeController.Batch(List.of(entry,entry))));
    }
}
