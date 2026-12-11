package com.rgt.dms.research;

import com.rgt.dms.common.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/market-research")
public class ResearchController {
    private final ResearchRuns runs;
    private final ResearchProvider provider;
    public ResearchController(ResearchRuns runs, ResearchProvider provider) { this.runs=runs; this.provider=provider; }

    @Bean static ThreadPoolTaskScheduler researchScheduler() {
        var scheduler = new ThreadPoolTaskScheduler(); scheduler.setThreadNamePrefix("market-research-"); return scheduler;
    }
    @GetMapping public ApiResponse<?> list() {
        return ApiResponse.ok(Map.of("configured",provider.available(),"runs",runs.findTop20ByOrderByCreatedAtDesc()));
    }
    public record Request(@NotNull UUID requestId,@NotNull @Size(max=400) String direction, boolean revisit) {}
    @PostMapping public ApiResponse<?> create(@RequestBody @Valid Request req) {
        String id=req.requestId().toString();
        var existing=runs.findById(id);
        if (existing.isPresent()) return ApiResponse.ok(existing.get());
        if (!provider.available()) throw new IllegalArgumentException("后台需设置 OPENAI_API_KEY 后启动研究");
        var run=new ResearchRun(); run.setId(id); run.setDirection(req.direction().strip()); run.setRevisit(req.revisit());
        run.setCreatedAt(Instant.now()); run.setStatus("QUEUED");
        return ApiResponse.ok(runs.save(run));
    }
}
