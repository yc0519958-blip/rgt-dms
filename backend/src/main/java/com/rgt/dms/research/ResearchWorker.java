package com.rgt.dms.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.dto.AmazonKeywordBatchCreateRequest;
import com.rgt.dms.service.AmazonKeywordBatchJobService;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import java.time.*;

@Service
public class ResearchWorker {
    private final ResearchRuns runs;
    private final ResearchProvider provider;
    private final ResearchMemories memory;
    private final TransactionTemplate tx;
    private final AmazonKeywordBatchJobService jobs;
    private final ObjectMapper json;
    public ResearchWorker(ResearchRuns runs, ResearchProvider provider, TransactionTemplate tx,
                          AmazonKeywordBatchJobService jobs, ObjectMapper json, ResearchMemories memory) {
        this.runs=runs; this.provider=provider; this.tx=tx; this.jobs=jobs; this.json=json; this.memory=memory;
    }
    private String normalize(String text) {
        return java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFKC).strip()
                .toLowerCase(java.util.Locale.ROOT).replaceAll("\\s+", " ");
    }

    private void remember(String key, String label, ResearchRun run) {
        var entry = memory.findById(key).orElseGet(ResearchMemory::new);
        entry.setMemoryKey(key); entry.setLabel(label); entry.setLastRunId(run.getId());
        entry.setLastUsed(Instant.now()); memory.save(entry);
    }

    @Scheduled(fixedDelay=10000, scheduler="researchScheduler")
    public void tick() {
        runs.expire(Instant.now().minus(Duration.ofMinutes(8)));
        if (!provider.available()) return;
        runs.findFirstByStatusOrderByCreatedAtAsc("QUEUED").ifPresent(run -> {
            if (runs.claim(run.getId(), Instant.now()) == 0) return;
            try {
                var recent = memory.findTop60ByOrderByLastUsedDesc().stream().map(ResearchMemory::getLabel).toList();
                var result = provider.research(run.getDirection(), recent, run.isRevisit());
                String plan = json.writeValueAsString(result.plan());
                tx.executeWithoutResult(ignored -> {
                    var active = runs.findById(run.getId()).orElseThrow();
                    if (!"RESEARCHING".equals(active.getStatus())) return;
                    active.setPlanJson(plan);
                    active.setStatus("OBSERVE");
                    var terms = new java.util.LinkedHashSet<String>();
                    var skipped = new java.util.LinkedHashSet<String>();
                    for (var d : result.plan().directions()) {
                        if (!d.trial()) continue;
                        String directionKey = "direction:" + normalize(d.name());
                        if (!active.isRevisit() && memory.existsById(directionKey)) {
                            skipped.add(d.name());
                            continue;
                        }
                        remember(directionKey, d.name(), active);
                        for (String raw : d.keywords()) {
                            String term = normalize(raw);
                            if (memory.existsById("term:" + term)) { skipped.add(term); continue; }
                            if (!terms.add(term)) { skipped.add(term); continue; }
                            remember("term:" + term, term, active);
                        }
                    }
                    try {
                        active.setActionsJson(json.writeValueAsString(java.util.Map.of("terms",terms,"skipped",skipped)));
                    } catch (com.fasterxml.jackson.core.JsonProcessingException e) { throw new IllegalStateException(e); }
                    if (!terms.isEmpty()) {
                        var req = new AmazonKeywordBatchCreateRequest();
                        req.setKeywords(java.util.List.copyOf(terms)); req.setEndPage(5); req.setWaitSellerSprite(false);
                        active.setJobId(((Number)jobs.create(req).get("id")).longValue());
                        active.setStatus("DISPATCHED");
                    }
                    runs.save(active);
                });
            } catch (Exception e) {
                if (e instanceof InterruptedException) Thread.currentThread().interrupt();
                tx.executeWithoutResult(ignored -> {
                    var active = runs.findById(run.getId()).orElseThrow();
                    if (!"RESEARCHING".equals(active.getStatus())) return;
                    active.setStatus("FAILED");
                    active.setError(e instanceof IllegalStateException && e.getMessage()!=null && e.getMessage().startsWith("研究服务返回 HTTP") ?
                            e.getMessage() : "检索、证据校验或派单失败，请检查服务配置及研究来源后重试");
                    runs.save(active);
                });
            }
        });
    }
}
