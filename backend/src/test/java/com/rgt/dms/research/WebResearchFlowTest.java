package com.rgt.dms.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.service.AmazonKeywordBatchJobService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.transaction.annotation.*;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest
@Import({ResearchWorker.class, AmazonKeywordBatchJobService.class, WebResearchFlowTest.Config.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class WebResearchFlowTest {
    @TestConfiguration
    static class Config {
        @Bean ObjectMapper mapper() { return new ObjectMapper().findAndRegisterModules(); }
    }

    @Autowired ResearchWorker worker;
    @Autowired ResearchRuns runs;
    @Autowired AmazonKeywordBatchJobService jobs;
    static final String MARKET = "https://example.org/recent-ranking";
    static final String POLICY = "https://sellercentral.amazon.com/help/hub/reference/example";
    static ResearchPlan.Direction direction(String name, String status, String policyUrl) {
        return new ResearchPlan.Direction(name, "需求", "需求证据", "竞争", "痛点", "差异化", "直发",
                MARKET, LocalDate.now(ZoneOffset.UTC).toString(), List.of(name), true, "", "", status, "已核对适用规则", policyUrl);
    }

    @Test void websiteReturnFiltersDirectionsAndMakesOnlyOneJob() {
        var controller = new ResearchController(runs, worker);
        UUID id = UUID.randomUUID();
        controller.create(new ResearchController.Request(id, "storage", false));
        var task = worker.open(id.toString());
        assertTrue(task.get("prompt").contains(id.toString()));
        var spoof = "https://sellercentral.amazon.com.example.org/policy";
        var reply = new ResearchController.Reply(id, List.of(direction("desk tray", "TRIAL_OK", POLICY),
                direction("restricted item", "EXCLUDE", POLICY), direction("unclear item", "REVIEW", POLICY),
                direction("unknown policy", "TRIAL_OK", spoof)), Set.of(MARKET, POLICY, spoof));
        assertThrows(IllegalArgumentException.class, () -> controller.reply(UUID.randomUUID(), reply));
        var result = (ResearchRun) controller.reply(id, reply).getData();
        assertEquals("DISPATCHED", result.getStatus());
        assertEquals(List.of("desk tray"), jobs.get(result.getJobId()).get("keywords"));
        assertEquals(result.getJobId(), ((ResearchRun) controller.reply(id, reply).getData()).getJobId());
        assertFalse(worker.open(id.toString()).containsKey("prompt"));
    }

    @Test void cancelledResearchIgnoresReopenAndLateReplies() {
        var controller = new ResearchController(runs, worker);
        for (boolean opened : List.of(false, true)) {
            var id = UUID.randomUUID();
            controller.create(new ResearchController.Request(id, "", false));
            if (opened) worker.open(id.toString());
            controller.cancel(id);
            controller.cancel(id);
            assertEquals(Map.of("status", "CANCELLED"), worker.open(id.toString()));
            var lateReply = worker.apply(id.toString(), new ResearchPlan(List.of(direction("tray", "TRIAL_OK", POLICY))), Set.of(MARKET, POLICY));
            assertEquals("CANCELLED", lateReply.getStatus());
            assertNull(lateReply.getJobId());
        }
    }

    @Test void unsupportedSourcesAreObservationOnly() {
        var plan = new ResearchPlan(List.of(direction("dish rack", "TRIAL_OK", POLICY)));
        for (Set<String> sources : List.of(Set.of(POLICY), Set.of(MARKET))) {
            assertFalse(plan.reviewWebReply(sources, LocalDate.now(ZoneOffset.UTC)).directions().get(0).trial());
        }
    }
}
