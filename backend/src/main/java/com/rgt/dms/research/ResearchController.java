package com.rgt.dms.research;

import com.rgt.dms.common.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/market-research")
public class ResearchController {
    private final ResearchRuns runs;
    private final ResearchWorker worker;
    public ResearchController(ResearchRuns runs, ResearchWorker worker) {
        this.runs = runs;
        this.worker = worker;
    }

    @GetMapping public ApiResponse<?> list(@RequestParam(required=false) UUID include) {
        var recent=new ArrayList<>(runs.findTop20ByOrderByCreatedAtDesc());
        if(include!=null && recent.stream().noneMatch(r->include.toString().equals(r.getId())))
            runs.findById(include.toString()).ifPresent(recent::add);
        return ApiResponse.ok(Map.of("runs",recent));
    }

    public record Request(@NotNull UUID requestId, @NotNull @Size(max=400) String direction, boolean revisit, ResearchMode mode) {}
    @PostMapping public ApiResponse<?> create(@RequestBody @Valid Request req) {
        String id = req.requestId().toString();
        var existing = runs.findById(id);
        if (existing.isPresent()) return ApiResponse.ok(existing.get());
        var run = new ResearchRun();
        run.setId(id);
        run.setDirection(req.direction().strip());
        if (req.mode() != null && req.mode().focused() && req.direction().isBlank())
            throw new IllegalArgumentException("指定方向深挖需要填写研究方向");
        run.setMode(req.mode());
        run.setRevisit(req.revisit());
        run.setCreatedAt(Instant.now());
        run.setStatus("QUEUED");
        return ApiResponse.ok(runs.save(run));
    }

    @PostMapping("/{id}/open") public ApiResponse<?> open(@PathVariable UUID id) {
        return ApiResponse.ok(worker.open(id.toString()));
    }

    @GetMapping("/{id}/status") public ApiResponse<?> status(@PathVariable UUID id) {
        var run = runs.findById(id.toString()).orElseThrow(() -> new IllegalArgumentException("找不到研究任务"));
        return ApiResponse.ok(Map.of("status", run.getStatus()));
    }

    public record Progress(@NotBlank @Pattern(regexp="WAIT_SEND|WAIT_REPLY|RECOVERY") String stage) {}
    @PostMapping("/{id}/progress") public ApiResponse<?> progress(@PathVariable UUID id, @RequestBody @Valid Progress progress) {
        worker.progress(id.toString(), progress.stage());
        return ApiResponse.ok(Map.of());
    }

    @PostMapping("/{id}/cancel") public ApiResponse<?> cancel(@PathVariable UUID id) {
        return ApiResponse.ok(worker.cancel(id.toString()));
    }

    public record Reply(@NotNull UUID runId, @NotEmpty @Size(max=10) List<ResearchPlan.Direction> directions,
                        @NotNull @Size(max=180) Set<@NotBlank @Size(max=3000) String> sources) {}
    @PostMapping("/{id}/reply") public ApiResponse<?> reply(@PathVariable UUID id, @RequestBody @Valid Reply reply) {
        if (!id.equals(reply.runId())) throw new IllegalArgumentException("回复的任务编号不匹配");
        return ApiResponse.ok(worker.apply(id.toString(), new ResearchPlan(reply.directions()), reply.sources()));
    }
}
