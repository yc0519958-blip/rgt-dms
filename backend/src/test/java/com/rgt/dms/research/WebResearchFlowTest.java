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
                MARKET, LocalDate.now(ZoneOffset.UTC).toString(), List.of(name), true, "", "", status, "已核对适用规则", policyUrl, null);
    }

    @Test void websiteReturnFiltersDirectionsAndMakesOnlyOneJob() {
        var controller = new ResearchController(runs, worker);
        UUID id = UUID.randomUUID();
        controller.create(new ResearchController.Request(id, "storage", false, null));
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
            controller.create(new ResearchController.Request(id, "", false, null));
            if (opened) worker.open(id.toString());
            controller.cancel(id);
            controller.cancel(id);
            assertEquals(Map.of("status", "CANCELLED"), worker.open(id.toString()));
            var lateReply = worker.apply(id.toString(), new ResearchPlan(List.of(direction("tray", "TRIAL_OK", POLICY))), Set.of(MARKET, POLICY));
            assertEquals("CANCELLED", lateReply.getStatus());
            assertNull(lateReply.getJobId());
        }
    }

    private static final String SWEDISH_MARKET = "https://fyndiq.se/kampanj/forvaring/";
    private static final String SWEDISH_POLICY = "https://support.fyndiq.se/sv-SE/support/solutions/articles/frakten";

    private ResearchPlan.Direction swedishDirection(String market, String policy, String freight) {
        var findings = new ResearchPlan.Findings("运营对比当地含运价", "同款到货更快", "已比较运费与售后成本",
                "找可拆卸扁平款", "PASS", freight, List.of("förvaring"), MARKET);
        return new ResearchPlan.Direction("瑞典收纳", "需求", "本地人气", "多款", "买家反馈", "可叠放", "包装核对",
                market, LocalDate.now(ZoneOffset.UTC).toString(), List.of("flat storage test"), true, "", "",
                "TRIAL_OK", "核查适用条件", policy, findings);
    }

    @Test void fyndiqJobRequiresLocalEvidenceAndIndependentReviews() {
        var controller = new ResearchController(runs, worker);
        var id = UUID.randomUUID();
        controller.create(new ResearchController.Request(id, "", false, ResearchMode.US_TO_FYNDIQ));
        assertTrue(worker.open(id.toString()).get("prompt").contains("再核对瑞典本地需求"));
        worker.progress(id.toString(), "WAIT_REPLY");
        assertEquals("WAIT_REPLY", runs.findById(id.toString()).orElseThrow().getWebStage());
        var direction = swedishDirection(SWEDISH_MARKET, SWEDISH_POLICY, "PASS");
        var sources = Set.of(SWEDISH_MARKET, SWEDISH_POLICY, MARKET);
        var plan = new ResearchPlan(List.of(direction));
        var result = worker.apply(id.toString(), plan, sources);
        assertEquals("DISPATCHED", result.getStatus());
        var job = jobs.get(result.getJobId());
        assertEquals(List.of("flat storage test"), job.get("keywords"));
        assertEquals("US", job.get("site"));
        assertEquals(5, job.get("endPage"));
        assertTrue(result.getPlanJson().contains("förvaring") || result.getPlanJson().contains("storage test"));
        assertEquals(result.getJobId(), worker.apply(id.toString(), plan, sources).getJobId());

        for (var d : List.of(swedishDirection(MARKET, SWEDISH_POLICY, "PASS"),
                swedishDirection(SWEDISH_MARKET, POLICY, "PASS"), swedishDirection(SWEDISH_MARKET, SWEDISH_POLICY, "REVIEW"))) {
            var reviewed = new ResearchPlan(List.of(d)).reviewWebReply(Set.of(SWEDISH_MARKET, SWEDISH_POLICY, MARKET, POLICY),
                    LocalDate.now(ZoneOffset.UTC), ResearchMode.FYNDIQ);
            assertFalse(reviewed.directions().getFirst().trial());
            assertFalse(reviewed.directions().getFirst().keywords().isEmpty());
        }
        assertFalse(plan.reviewWebReply(Set.of(SWEDISH_MARKET, SWEDISH_POLICY), LocalDate.now(ZoneOffset.UTC),
                ResearchMode.US_TO_FYNDIQ).directions().getFirst().trial());
        assertThrows(IllegalArgumentException.class, () -> controller.create(
                new ResearchController.Request(UUID.randomUUID(), " ", false, ResearchMode.FOCUS_FYNDIQ)));
    }

    @Test void unsupportedSourcesAreObservationOnly() {
        var plan = new ResearchPlan(List.of(direction("dish rack", "TRIAL_OK", POLICY)));
        for (Set<String> sources : List.of(Set.of(POLICY), Set.of(MARKET))) {
            assertFalse(plan.reviewWebReply(sources, LocalDate.now(ZoneOffset.UTC), null).directions().get(0).trial());
        }
    }
}
