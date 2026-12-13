package com.rgt.dms.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.domain.enums.AmazonKeywordBatchJobStatus;
import com.rgt.dms.repository.AmazonKeywordBatchJobRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/planner")
@RequiredArgsConstructor
public class SelectionPlanner implements ApplicationRunner {
    private final SelectionSchedules schedules;
    private final ResearchRuns runs;
    private final AmazonKeywordBatchJobRepository jobs;
    private final ObjectMapper json;
    private final com.rgt.dms.repository.CandidateItemRepository candidates;

    public record Settings(boolean enabled, @NotEmpty Set<@NotNull @Min(1) @Max(7) Integer> days,
            @NotBlank String zone, @NotBlank @Pattern(regexp="[0-9]{2}:[0-9]{2}") String time,
            @Min(1) @Max(720) int windowMinutes, @Min(1) @Max(30) int terms,
            @Min(1) @Max(5) int pages, @NotNull @Size(max=180) String direction,
            boolean observeSample, @Min(0) @Max(180) int autoGrade, @Min(1) @Max(100) int limit,
            @Min(0) @Max(100) int freightPct, @Min(0) @Max(100) int marginPct) {
        public ZonedDateTime due(ZonedDateTime now) {
            var slot = now.toLocalDate().atTime(LocalTime.parse(time)).atZone(ZoneId.of(zone));
            if (now.isBefore(slot)) slot = slot.minusDays(1);
            return days.contains(slot.getDayOfWeek().getValue()) && !now.isBefore(slot)
                    && now.isBefore(slot.plusMinutes(windowMinutes)) ? slot : null;
        }
    }
    @Override @Transactional
    public void run(ApplicationArguments args) {
        if (!schedules.existsById(1)) schedules.save(new SelectionSchedule());
    }
    Settings read(SelectionSchedule s) {
        if (s.settings == null) return new Settings(false, Set.of(1,2,3,4,5,6,7),
                "Asia/Shanghai", "08:00", 180, 4, 2, "", false, 0, 20, 30, 20);
        try { return json.readValue(s.settings, Settings.class); }
        catch (Exception e) { throw new IllegalStateException("无法读取选品计划", e); }
    }
    @GetMapping
    public ApiResponse<?> info() {
        var s = schedules.findById(1).orElseThrow();
        var result = new LinkedHashMap<String,Object>();
        result.put("settings",read(s));
        result.put("lastSlot",s.lastSlot);
        result.put("heartbeat",s.heartbeat);
        result.put("attempts",s.attempts);
        if(s.reviewRun!=null && s.reviewRun.equals(s.lastRun)) result.put("reviewCount",s.reviewCount);
        if(s.lastRun!=null) result.put("last",runs.findById(s.lastRun).orElse(null));
        result.put("busy", busy());
        return ApiResponse.ok(result);
    }
    @PutMapping @Transactional
    public ApiResponse<?> update(@Valid @RequestBody Settings cfg) throws Exception {
        try { ZoneId.of(cfg.zone); LocalTime.parse(cfg.time); }
        catch (DateTimeException e) { throw new IllegalArgumentException("请检查时间与时区"); }
        schedules.locked().settings=json.writeValueAsString(cfg);
        return ApiResponse.ok(cfg);
    }
    static final Set<String> OPEN_RESEARCH = Set.of("QUEUED","RESEARCHING");
    static final Set<AmazonKeywordBatchJobStatus> OPEN_JOBS = Set.of(AmazonKeywordBatchJobStatus.PENDING,
            AmazonKeywordBatchJobStatus.CLAIMED,AmazonKeywordBatchJobStatus.RUNNING,AmazonKeywordBatchJobStatus.PAUSED);

    boolean busy() {
        return runs.existsByStatusIn(OPEN_RESEARCH) || jobs.countByStatusIn(OPEN_JOBS)>0;
    }
    @PostMapping("/claim") @Transactional
    public ApiResponse<?> claim() throws Exception {
        var schedule=schedules.locked();
        var cfg=read(schedule);
        schedule.heartbeat=Instant.now();
        if(schedule.workPlan!=null || schedule.activeCampaign!=null) return ApiResponse.ok(Map.of());
        if(cfg.enabled && cfg.autoGrade>0 && schedule.lastRun!=null && !schedule.lastRun.equals(schedule.reviewRun)) {
            var run=runs.findById(schedule.lastRun).orElse(null);
            if(run!=null && run.getJobId()!=null && run.getCreatedAt().isAfter(Instant.now().minus(Duration.ofDays(1)))) {
                var job=jobs.findById(run.getJobId()).orElseThrow();
                if(job.getStatus()==AmazonKeywordBatchJobStatus.COMPLETED && job.getCompletedAt()!=null) {
                    var terms=json.readValue(run.getActionsJson(),ResearchDispatch.class).terms();
                    var limit=org.springframework.data.domain.PageRequest.of(0,cfg.autoGrade);
                    var ids=Boolean.TRUE.equals(job.getStoppedByUser())?List.<Long>of():job.getReceiptCount()!=null
                            ?candidates.receivedCandidates(job.getId(),terms,limit)
                            :candidates.scheduledCandidates(job.getCreatedAt(),job.getCompletedAt(),terms,limit);
                    schedule.reviewRun=run.getId();
                    schedule.reviewCount=ids.size();
                    if(!ids.isEmpty()) return ApiResponse.ok(Map.of("reviewIds",ids));
                }
            }
        }
        return ApiResponse.ok(tick(schedule, cfg, Instant.now()));
    }
    Map<String,String> tick(Instant now) {
        var s = schedules.locked();
        s.heartbeat=now;
        var cfg=read(s);
        if(!cfg.enabled) return Map.of();
        return tick(s,cfg,now);
    }
    private Map<String,String> tick(SelectionSchedule s,Settings cfg,Instant now) {
        if(!cfg.enabled) return Map.of();
        var slot=cfg.due(now.atZone(ZoneId.of(cfg.zone)));
        if(slot==null) return Map.of();
        var day=slot.toLocalDate().toString();
        if(s.lastSlot!=null && day.compareTo(s.lastSlot)<0) return Map.of();
        if(day.equals(s.lastSlot)) {
            // Only retry unclaimed tabs. Once opened, recovery must use the original conversation.
            if(s.attempts>=3 || now.isBefore(s.leaseUntil) ||
                    !runs.findById(s.lastRun).map(r -> "QUEUED".equals(r.getStatus())).orElse(false)) return Map.of();
        } else {
            if(busy()) return Map.of();
            var run=new ResearchRun();
            run.setId(UUID.randomUUID().toString());
            run.setMode(ResearchMode.FYNDIQ);
            run.setDirection(("瑞典铺货，优先轻小、扁平、低体积重、低售后、可合装。尝试不同细分需求，避免同款换色。运费占净收入上限 "
                    +cfg.freightPct+"%，贡献率下限 "+cfg.marginPct+"%。缺报价只作观察。"+cfg.direction).strip());
            run.setCreatedAt(now);
            run.setStatus("QUEUED");
            run.setTermBudget(cfg.terms);
            run.setPageBudget(cfg.pages);
            run.setSampleAllowed(cfg.observeSample);
            runs.save(run);
            s.lastSlot=day;
            s.lastRun=run.getId();
            s.attempts=0;
        }
        s.attempts++;
        s.leaseUntil=now.plusSeconds(180);
        return Map.of("id",s.lastRun);
    }
}
