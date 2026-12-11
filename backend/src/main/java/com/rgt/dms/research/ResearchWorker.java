package com.rgt.dms.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.dto.AmazonKeywordBatchCreateRequest;
import com.rgt.dms.service.AmazonKeywordBatchJobService;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.*;

@Service
public class ResearchWorker {
    private final ResearchRuns runs;
    private final ResearchMemories memory;
    private final AmazonKeywordBatchJobService jobs;
    private final ObjectMapper json;
    public ResearchWorker(ResearchRuns runs,
                          AmazonKeywordBatchJobService jobs, ObjectMapper json, ResearchMemories memory) {
        this.runs=runs; this.jobs=jobs; this.json=json; this.memory=memory;
    }
    private void remember(String key, String label, ResearchRun run) {
        var entry = memory.findById(key).orElseGet(ResearchMemory::new);
        entry.setMemoryKey(key); entry.setLabel(label); entry.setLastRunId(run.getId());
        entry.setLastUsed(Instant.now()); memory.save(entry);
    }

    private ResearchRun lock(String id) {
        return runs.lockRun(id).orElseThrow(() -> new IllegalArgumentException("找不到研究任务，请核对扩展连接的后端"));
    }

    private boolean awaitingReply(ResearchRun run) {
        return "QUEUED".equals(run.getStatus()) || "RESEARCHING".equals(run.getStatus());
    }

    @Transactional
    public ResearchRun cancel(String id) {
        var run = lock(id);
        if (awaitingReply(run)) run.setStatus("CANCELLED");
        return run;
    }

    @Transactional
    public Map<String, String> open(String id) {
        var run = lock(id);
        if (!awaitingReply(run)) return Map.of("status", run.getStatus());
        if (run.getStartedAt() == null) run.setStartedAt(Instant.now());
        run.setStatus("RESEARCHING");
        var recent = memory.findTop60ByOrderByLastUsedDesc().stream().map(ResearchMemory::getLabel).toList();
        return Map.of("status", run.getStatus(), "prompt", ResearchPrompt.build(run, recent));
    }

    @Transactional
    public ResearchRun apply(String id, ResearchPlan reply, Set<String> sources) {
        var active = lock(id);
        if (!awaitingReply(active)) return active;
        var plan = reply.reviewWebReply(sources, LocalDate.now(ZoneOffset.UTC));
        var decision = ResearchDispatch.decide(plan, active.isRevisit(), memory::existsById);
        try {
            active.setPlanJson(json.writeValueAsString(plan));
            active.setActionsJson(json.writeValueAsString(decision));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("研究结果保存失败", e);
        }
        active.setStatus("OBSERVE");
        if (decision.terms().isEmpty()) return active;
        for (int i = 0; i < decision.outcomes().size(); i++) {
            if (decision.outcomes().get(i).terms().isEmpty()) continue;
            var name = plan.directions().get(i).name();
            remember("direction:" + ResearchDispatch.normalize(name), name, active);
        }
        for (var term : decision.terms()) remember("term:" + term, term, active);
        var req = new AmazonKeywordBatchCreateRequest();
        req.setKeywords(decision.terms());
        req.setEndPage(5);
        req.setWaitSellerSprite(false);
        active.setJobId(((Number)jobs.create(req).get("id")).longValue());
        active.setStatus("DISPATCHED");
        return active;
    }
}
