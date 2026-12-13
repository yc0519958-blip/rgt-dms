package com.rgt.dms.research;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.domain.entity.*;
import com.rgt.dms.domain.enums.*;
import com.rgt.dms.repository.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.time.*;
import java.util.*;

@RestController @RequestMapping("/api/planner") @RequiredArgsConstructor
public class PickDesk {
    private final SelectionSchedules schedules;
    private final SelectionPlanner planner;
    private final PickCampaigns campaigns;
    private final CandidateItemRepository candidates;
    private final PickRecords records;
    private final ResearchRuns runs;
    private final AmazonKeywordBatchJobRepository jobs;
    private final TradeRows trades;
    private final PickRanking ranking;
    private final PickFlow flow;
    private final ObjectMapper json;
    private static final int MAX_ROUNDS=12;
    private static final int WAVE_SIZE=180;

    public record Start(@NotNull UUID requestId,@NotNull @Size(max=180) String direction,
                        @Min(1) @Max(3000) int target) {}
    public record Plan(@NotNull @Pattern(regexp="OFF|DAILY|ONCE") String mode,
                       @NotBlank @Pattern(regexp="[0-9]{2}:[0-9]{2}") String time,
                       @NotNull LocalDate firstDay,@NotNull @Size(max=180) String direction,
                       @Min(1) @Max(3000) int target) {}
    public record Matrix(String id,String submission,int size) {}
    public record Pulse(String wave,String status,int cursor,String error,boolean collecting,Matrix matrix) {
        public Pulse(String wave,String status,int cursor,String error,boolean collecting) {
            this(wave,status,cursor,error,collecting,null);
        }
    }

    private Plan plan(SelectionSchedule s) {
        if(s.workPlan==null) return null;
        try { return json.readValue(s.workPlan,Plan.class); }
        catch(Exception e){ throw new IllegalStateException("无法读取选品计划",e); }
    }
    private ZoneId zone(SelectionSchedule s){ return ZoneId.of(planner.read(s).zone()); }
    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch(Exception e){ throw new IllegalStateException("无法保存选品进度",e); }
    }
    private List<Long> ids(String value) {
        if(value==null) return new ArrayList<>();
        try { return json.readValue(value,new TypeReference<ArrayList<Long>>(){}); }
        catch(Exception e){ throw new IllegalStateException("无法恢复选品进度",e); }
    }
    @PutMapping("/plan") @Transactional
    public ApiResponse<?> setPlan(@RequestBody @Valid Plan plan) {
        var s=schedules.locked();
        try{ LocalTime.parse(plan.time); }
        catch(DateTimeException e){ throw new IllegalArgumentException("请选择有效时间"); }
        if(!plan.mode.equals("OFF") && plan.firstDay.isBefore(LocalDate.now(zone(s))))
            throw new IllegalArgumentException("开始日期已经过去，请刷新后重试");
        if(plan.mode.equals("ONCE") && plan.firstDay.toString().equals(s.lastWorkDay))
            throw new IllegalArgumentException("当天已自动启动过，请使用立即选品或选择其他日期");
        s.workPlan=encode(plan);
        return ApiResponse.ok(plan);
    }
    @PostMapping("/start") @Transactional
    public ApiResponse<?> start(@RequestBody @Valid Start input) {
        var s=schedules.locked();
        var old=campaigns.findById(input.requestId.toString());
        if(old.isPresent()) return ApiResponse.ok(old.get());
        if(s.activeCampaign!=null) throw new IllegalArgumentException("已有选品任务，请先查看运行任务");
        var c=create(s,input.requestId.toString(),input.direction,input.target,false,Instant.now());
        return ApiResponse.ok(c);
    }
    private PickCampaign create(SelectionSchedule s,String id,String direction,int target,boolean scheduled,Instant now) {
        var c=new PickCampaign();
        c.id=id; c.direction=direction.strip(); c.started=now; c.target=target;
        c.scheduled=scheduled;
        c.poolGoal=target==1?1:target*2;
        c.chinaFirst=true;
        c.deadline=scheduled?now.atZone(zone(s)).toLocalDate().plusDays(1).atStartOfDay(zone(s)).toInstant():now.plus(Duration.ofHours(24));
        c.phase="WAIT"; c.message="等待扩展领取";
        s.activeCampaign=id;
        return campaigns.save(c);
    }
    private void finish(SelectionSchedule s,PickCampaign c,String phase,String message,Instant now) {
        c.phase=phase; c.message=message; c.finished=now; s.activeCampaign=null;
        c.remaining=null; c.waveIds=null;
    }
    private void cancelUnfinishedResearch(PickCampaign c) {
        if(c.researchId!=null) runs.lockRun(c.researchId).ifPresent(r->{
            if(Set.of("QUEUED","RESEARCHING").contains(r.getStatus())) r.setStatus("CANCELLED");
        });
    }
    @PostMapping("/stop/{id}") @Transactional
    public ApiResponse<?> stop(@PathVariable String id) {
        var s=schedules.locked();
        if(!id.equals(s.activeCampaign)) throw new IllegalArgumentException("当前任务已变化，请刷新");
        var c=campaigns.findById(id).orElseThrow();
        cancelUnfinishedResearch(c);
        finish(s,c,"STOPPED","已停止追加；已派出的采集与审核可在各自页面处理",Instant.now());
        return ApiResponse.ok(c);
    }
    public record Release(@NotNull Instant updated) {}
    @PostMapping("/release/{jobId}") @Transactional
    public ApiResponse<?> release(@PathVariable Long jobId,@Valid @RequestBody Release request) {
        var job=jobs.lockJob(jobId).orElseThrow(()->new IllegalArgumentException("找不到采集单"));
        if(!PickFlow.stale(job) || !PickFlow.updated(job).equals(request.updated()))
            throw new IllegalArgumentException("采集状态已变化，请刷新后核对");
        job.setStatus(AmazonKeywordBatchJobStatus.FAILED);
        job.setStoppedByUser(true);
        job.setErrorMessage("用户确认原扩展已停止，结束失联采集单");
        job.setCompletedAt(Instant.now());
        return ApiResponse.ok(Map.of());
    }
    private long qualified(PickCampaign c) {
        return records.countByCampaignIdAndGrade(c.id,SelectionGrade.QUALIFIED);
    }
    private List<Map<String,Object>> summaries() {
        var recent=campaigns.findTop12ByOrderByStartedDesc();
        if(recent.isEmpty()) return List.of();
        var totals=new HashMap<String,PickRecords.Totals>();
        for(var row:records.totals(recent.stream().map(c->c.id).toList())) totals.put(row.getCampaign(),row);
        return recent.stream().map(c->{
            var count=totals.get(c.id);
            return Map.<String,Object>of("task",c,"passed",count==null?0:count.getPassed(),
                    "reviewed",count==null?0:count.getReviewed());
        }).toList();
    }
    @GetMapping("/ready") @Transactional(readOnly=true)
    public ApiResponse<List<Long>> ready(@RequestParam LocalDate day) {
        var zone=zone(schedules.findById(1).orElseThrow());
        return ApiResponse.ok(records.ready(day.atStartOfDay(zone).toInstant(),day.plusDays(1).atStartOfDay(zone).toInstant()));
    }
    @GetMapping("/quote-asins") @Transactional(readOnly=true)
    public ApiResponse<List<String>> quoteAsins() {
        return ApiResponse.ok(records.recentAsins(PageRequest.of(0,1000)));
    }
    private PickCampaign campaign(String id) {
        return campaigns.findById(id).orElseThrow(()->new IllegalArgumentException("找不到选品任务"));
    }
    private static LocalDate businessDay() {
        return LocalDate.now(ZoneId.of("Europe/Stockholm"));
    }
    public record Observation(@NotBlank @Size(max=900) String source, @NotNull LocalDate day,
                              @NotNull @Pattern(regexp="POPULAR|REVIEWS") String kind,
                              @Min(1) @Max(10000000) int value, @NotBlank @Size(max=160) String description) {}
    @PostMapping("/evidence/{asin}") @Transactional
    public ApiResponse<?> evidence(@PathVariable String asin,@Valid @RequestBody Observation data) {
        var p=records.findById(asin).orElseThrow(()->new IllegalArgumentException("商品不存在"));
        if(p.grade!=SelectionGrade.QUALIFIED) throw new IllegalArgumentException("请先完成初审");
        var basis="人工核查 · "+("POPULAR".equals(data.kind)?"人气第"+data.value+"位":data.value+"条评价")+" · "+data.description.strip();
        var signal=new ResearchPlan.Signals(data.kind,null,null,null,basis,null,null,null);
        var market=new PickScoring.Market(null,data.source,data.day.toString(),signal);
        if(!market.recent(businessDay())) throw new IllegalArgumentException("请填近14天的瑞典站商品或类目链接和核查日期");
        p.manualEvidence=encode(market);
        return ApiResponse.ok(Map.of());
    }
    @GetMapping("/receipts/{runId}") @Transactional(readOnly=true)
    public ApiResponse<?> receipts(@PathVariable String runId,@RequestParam(defaultValue="0") int page) {
        var run=runs.findById(runId).orElseThrow(()->new IllegalArgumentException("找不到研究任务"));
        if(run.getCampaignId()==null || run.getJobId()==null) throw new IllegalArgumentException("该轮没有关联的采集单");
        var rows=candidates.findByCollectionJobIdOrderByIdDesc(run.getJobId(),PageRequest.of(Math.max(0,page),12));
        return ApiResponse.ok(Map.of("items",rows.getContent(),"total",rows.getTotalElements()));
    }

    @GetMapping("/ranking/{id}/delivery") @Transactional(readOnly=true)
    public ApiResponse<?> delivery(@PathVariable String id) {
        var task=campaign(id);
        if(task.finished==null) throw new IllegalArgumentException("选品还在运行，结束后可下载完整清单");
        var board=ranking.board(task,businessDay(),planner.read(schedules.findById(1).orElseThrow()));
        return ApiResponse.ok(board.rows().stream()
                .filter(row->row.state()==PickRanking.State.SELECT || row.state()==PickRanking.State.SAMPLE)
                .sorted(Comparator.comparingInt(PickRanking.Row::rank)).toList());
    }

    @GetMapping("/ranking/{id}/ready") @Transactional(readOnly=true)
    public ApiResponse<List<Long>> rankedReady(@PathVariable String id) {
        var task=campaign(id);
        if(task.finished==null) throw new IllegalArgumentException("仍在比较候选，请等任务结束再批量移交");
        return ApiResponse.ok(ranking.board(task,businessDay(),planner.read(schedules.findById(1).orElseThrow())).ready());
    }
    @GetMapping("/ranking/{id}/quotes") @Transactional(readOnly=true)
    public ApiResponse<List<String>> unpriced(@PathVariable String id) {
        var board=ranking.board(campaign(id),businessDay(),planner.read(schedules.findById(1).orElseThrow()));
        return ApiResponse.ok(board.unpriced());
    }
    @GetMapping("/desk") @Transactional(readOnly=true)
    public ApiResponse<?> desk(@RequestParam(defaultValue="today") String view,
                               @RequestParam(defaultValue="0") int page,
                               @RequestParam(required=false) String campaignId,
                               @RequestParam(required=false) PickRanking.State bucket) {
        var s=schedules.findById(1).orElseThrow();
        var zone=zone(s);
        var today=LocalDate.now(zone);
        var start=today.atStartOfDay(zone).toInstant();
        var end=today.plusDays(1).atStartOfDay(zone).toInstant();
        var limit=PageRequest.of(Math.max(0,page),24);
        var approved=SelectionGrade.QUALIFIED;
        var result=new LinkedHashMap<String,Object>();
        Page<PickRecord> list;
        if(s.activeCampaign!=null) result.put("flow",flow.read(campaign(s.activeCampaign)));
        if(view.equals("rank")){
            var task=campaignId==null?campaigns.findFirstByOrderByStartedDesc().orElse(null):campaign(campaignId);
            list=Page.empty(limit);
            if(task!=null) {
                if(!task.id.equals(s.activeCampaign)) result.put("historyFlow",flow.read(task));
                var board=ranking.board(task,businessDay(),planner.read(s));
                var filtered=board.rows().stream().filter(r->bucket==null || r.state()==bucket).toList();
                var rows=filtered.stream().skip(limit.getOffset()).limit(limit.getPageSize()).toList();
                list=new PageImpl<>(rows.stream().map(PickRanking.Row::item).toList(),limit,filtered.size());
                var verdicts=new HashMap<String,Object>();
                rows.forEach(r->verdicts.put(r.item().asin,Map.of("score",r.score(),"state",r.state(),
                        "reason",r.reason(),"rank",r.rank()==null?0:r.rank())));
                result.put("board",Map.of("task",task,"counts",board.counts(),"size",board.rows().size(),
                        "ready",board.ready().size(),"unpriced",board.unpriced().size(),"verdicts",verdicts,"day",businessDay()));
            }
        } else list=switch(view){
            case "history" -> records.findByGradeOrderByReviewedAtDescAsin(approved,limit);
            case "excluded" -> records.findByGradeOrderByReviewedAtDescAsin(SelectionGrade.DISQUALIFIED,limit);
            case "check" -> records.findByGradeOrderByReviewedAtDescAsin(SelectionGrade.CONDITIONAL,limit);
            default -> records.findByGradeAndApprovedAtGreaterThanEqualAndApprovedAtLessThanOrderByApprovedAtDescAsin(approved,start,end,limit);
        };
        var cards=list.getContent();
        var quotes=new HashMap<String,TradeController.Entry>();
        var quoteDay=businessDay();
        var keys=new ArrayList<String>();
        for(var p:cards) for(int i=0;i<14;i++) keys.add("quote:"+p.asin+":"+quoteDay.minusDays(i));
        for(var row:trades.findAllById(keys)) {
            try{
                var q=json.readValue(row.payload,TradeController.Entry.class);
                quotes.merge(q.asin(),q,(a,b)->a.day().isAfter(b.day())?a:b);
            }catch(Exception ex){throw new IllegalStateException("无法读取商品报价",ex);}
        }
        result.put("items",cards);
        result.put("liveIds",candidates.findAllById(cards.stream().map(p->p.candidateId).toList()).stream().map(CandidateItem::getId).toList());
        result.put("quotes",quotes);
        result.put("total",list.getTotalElements());
        result.put("approved",records.countByGradeAndApprovedAtGreaterThanEqualAndApprovedAtLessThan(approved,start,end));
        result.put("zone",zone.getId()); result.put("day",today); result.put("tomorrow",today.plusDays(1));
        result.put("lastDay",s.lastWorkDay); result.put("plan",plan(s));
        result.put("legacy",s.workPlan==null && planner.read(s).enabled());
        result.put("heartbeat",s.deskHeartbeat);
        result.put("active",s.activeCampaign);
        result.put("tasks",summaries());
        var active=(PickFlow.Flow)result.get("flow");
        result.put("external",active==null?planner.busy():!active.otherResearch().isEmpty() || !active.otherJobs().isEmpty());
        return ApiResponse.ok(result);
    }

    @PostMapping("/work") @Transactional
    public ApiResponse<?> work(@RequestBody Pulse pulse) {
        return ApiResponse.ok(step(pulse,Instant.now()));
    }
    Map<String,Object> step(Pulse pulse,Instant now) {
        var s=schedules.locked();
        s.deskHeartbeat=now;
        s.heartbeat=now;
        var plan=plan(s);
        var local=now.atZone(zone(s));
        var day=local.toLocalDate();
        if(s.activeCampaign==null && plan!=null && !plan.mode.equals("OFF")
                && !day.isBefore(plan.firstDay) && (plan.mode.equals("DAILY")||day.equals(plan.firstDay))
                && !local.toLocalTime().isBefore(LocalTime.parse(plan.time))
                && !day.toString().equals(s.lastWorkDay)) {
            s.lastWorkDay=day.toString();
            create(s,UUID.randomUUID().toString(),plan.direction,plan.target,true,now);
        }
        if(s.activeCampaign==null) return plan==null?Map.of("legacy",true):Map.of();
        var c=campaigns.findById(s.activeCampaign).orElseThrow();
        if(!now.isBefore(c.deadline)) {
            cancelUnfinishedResearch(c);
            if(qualified(c)>=c.target) finish(s,c,"DONE","已到截止时间，综合排名按现有资料计算",now);
            else finish(s,c,"SHORT","已到截止时间，未完成数量保留在记录中",now);
            return Map.of();
        }
        boolean working=Set.of("preparing","waiting","paused").contains(Objects.toString(pulse.status,""));
        if(c.wave!=null) {
            if(c.wave.equals(pulse.wave)) {
                c.waveState=pulse.status;
                var m=pulse.matrix;
                if(m!=null && m.id!=null && m.id.matches("CS-[A-Z0-9]{12}") && m.size>0 && m.size<=c.waveSize) {
                    c.matrixId=m.id;
                    c.matrixSize=m.size;
                    c.submission="submitted".equals(m.submission)?"submitted":
                            "attempted".equals(m.submission)?"attempted":"preparing";
                } else {
                    c.matrixId=null; c.matrixSize=null; c.submission=null;
                }
                c.waveDone=Math.min(c.waveSize,Math.max(0,pulse.cursor));
                if("stopped".equals(pulse.status)){
                    finish(s,c,"STOPPED","网页审核已停止",now); return Map.of();
                }
                if(!"completed".equals(pulse.status)) {
                    c.message="paused".equals(pulse.status)?"网页审核暂停，请到候选数据继续":"ChatGPT 网页正在逐组审核";
                    if("paused".equals(pulse.status) && pulse.error!=null)
                        c.message+=" · "+pulse.error.substring(0,Math.min(300,pulse.error.length()));
                    return Map.of();
                }
                c.wave=null; c.waveIds=null;
            } else {
                if(working || now.isBefore(c.retryAt)) return Map.of();
                if(c.waveState!=null || c.attempts>=3) {
                    c.message="审核连接中断，请检查候选数据中的原任务，避免重复发送";
                    return Map.of();
                }
                return sendWave(c,now);
            }
        }
        long needed=(c.poolGoal==null?c.target:c.poolGoal)-qualified(c);
        if(needed<=0){
            finish(s,c,"DONE","初审完成，补报价或经营数据后排名会更新",now);
            return Map.of();
        }
        var current=c.researchId!=null && c.remaining==null ? runs.findById(c.researchId).orElseThrow() : null;
        if(current!=null && current.getCampaignId()==null) {
            current.setCampaignId(c.id);
            current.setCampaignRound(c.rounds);
        }
        if(working || pulse.collecting) {
            if(pulse.collecting && current!=null && current.getJobId()!=null) {
                var job=jobs.findById(current.getJobId()).orElseThrow();
                if(SelectionPlanner.OPEN_JOBS.contains(job.getStatus())) {
                    collecting(c,job); return Map.of();
                }
            }
            c.phase="WAIT";
            c.message=pulse.collecting?"等待扩展当前采集结束，请到平台采集查看":
                    "paused".equals(pulse.status)?"已有审核暂停，请到候选数据继续":"等待当前审核完成";
            return Map.of();
        }
        if(current!=null) {
            var r=current;
            if("QUEUED".equals(r.getStatus())) {
                if(now.isBefore(c.retryAt)) return Map.of();
                if(c.attempts>=3){
                    c.message="研究页未打开，请到调查记录打开原任务"; return Map.of();
                }
                return launch(c,now);
            }
            if("RESEARCHING".equals(r.getStatus())){
                c.message="RECOVERY".equals(r.getWebStage())?"研究中断，去调查记录恢复原对话":"ChatGPT 网页正在调查瑞典市场";
                return Map.of();
            }
            if(!Set.of("OBSERVE","DISPATCHED").contains(r.getStatus())){
                finish(s,c,"STOPPED","研究已取消或失败，请查看原研究",now);return Map.of();
            }
            c.jobId=r.getJobId();
            List<Long> next=List.of();
            if(c.jobId!=null) {
                var job=jobs.findById(c.jobId).orElseThrow();
                if(Boolean.TRUE.equals(job.getStoppedByUser())) {
                    finish(s,c,"STOPPED","采集已手动停止，已入库商品保留在候选数据",now);return Map.of();
                }
                boolean failed=job.getStatus()==AmazonKeywordBatchJobStatus.FAILED;
                // A later page can fail after a completed page contained only duplicates.
                if(failed && (job.getReceiptCount()==null || job.getReceiptCount()==0)
                        && !flow.finishedPageWithoutNewItems(job)) {
                    finish(s,c,"SHORT","采集失败且没有确认入库的商品，请查看该轮失败原因",now);return Map.of();
                }
                if((!failed && job.getStatus()!=AmazonKeywordBatchJobStatus.COMPLETED) || job.getCompletedAt()==null) {
                    collecting(c,job);return Map.of();
                }
                try {
                    var terms=json.readValue(r.getActionsJson(),ResearchDispatch.class).terms();
                    var limit=PageRequest.of(0,5000);
                    next=job.getReceiptCount()!=null?candidates.receivedCandidates(job.getId(),terms,limit)
                            :candidates.scheduledCandidates(job.getCreatedAt(),job.getCompletedAt(),terms,limit);
                }catch(com.fasterxml.jackson.core.JsonProcessingException e){throw new IllegalStateException("无法读取派单词",e);}
            }
            r.setCandidateCount(next.size());
            c.collected+=next.size();
            c.emptyRounds=next.isEmpty()?c.emptyRounds+1:0;
            c.remaining=encode(next);
        }
        var groups=PickFlow.groups(c.direction);
        if(c.sent>=Math.max(180,c.target*10) || (c.emptyRounds>=3 && c.rounds>=groups.size())) {
            finish(s,c,"SHORT",c.emptyRounds>=3?"连续多轮没有可审新款，查看各轮未派词或未入库原因":"已达送审上限，请查看审核结果",now);
            return Map.of();
        }
        if(planner.busy()) {
            c.phase="WAIT"; c.message="其他任务正在占用队列，处理后自动继续";return Map.of();
        }
        int size=(int)Math.min(Math.min(WAVE_SIZE,needed),Math.max(180,c.target*10)-c.sent);
        var remaining=ids(c.remaining);
        // Existing jobs may finish their stock queues. New jobs only audit items from their own dispatch.
        int stockBudget=c.stockSent==null?Integer.MAX_VALUE:c.target-c.stockSent;
        if(!Boolean.TRUE.equals(c.chinaFirst) && remaining.isEmpty() && c.direction.isBlank() && stockBudget>0){
            remaining.addAll(candidates.availableForWeb(c.id,PageRequest.of(0,Math.min(stockBudget,size))));
            if(c.stockSent!=null) c.stockSent+=remaining.size();
        }
        if(!remaining.isEmpty()) {
            var slice=new ArrayList<>(remaining.subList(0,Math.min(size,remaining.size())));
            remaining.subList(0,slice.size()).clear();
            c.remaining=encode(remaining);
            var review=new ArrayList<Long>();
            var distinct=new HashSet<String>();
            var localMarket=competition(c);
            for(var item:candidates.lockByIds(slice)){
                if(item.getSelectionGrade()!=SelectionGrade.PENDING || item.getReferenceAsin()==null
                        || !distinct.add(item.getReferenceAsin().toUpperCase(Locale.ROOT))
                        || records.existsById(item.getReferenceAsin().toUpperCase(Locale.ROOT)))continue;
                if(Boolean.TRUE.equals(c.chinaFirst) && localMarket.isEmpty()) continue;
                if(!localMarket.isEmpty()) {
                    if(item.getCollectionJobId()!=null && !item.getCollectionJobId().equals(c.jobId)) continue;
                    var sourceTerms=item.getCollectionKeyword()==null?item.getSearchKeywords():Set.of(item.getCollectionKeyword());
                    var d=sourceTerms.stream().map(k->localMarket.get(k.strip().toLowerCase(Locale.ROOT)))
                            .filter(Objects::nonNull).findFirst().orElse(null);
                    if(d==null && Boolean.TRUE.equals(c.chinaFirst)) continue;
                    if(d!=null) {
                        item.setLocalCompetition(d.competition()==null?null:d.name()+" · "+d.observedOn()+" · "+d.competition());
                        item.setMarketEvidence(encode(PickScoring.Market.from(d,c.researchId)));
                    }
                }
                item.setCampaignId(c.id); review.add(item.getId());
            }
            if(review.isEmpty()) {c.message="跳过已处理的商品，继续检查下一批";return Map.of();}
            c.wave=UUID.randomUUID().toString();
            c.waveState=null;c.waveDone=0;c.waveSize=review.size();
            c.matrixId=null;c.submission=null;c.matrixSize=null;
            c.sent+=review.size();c.waveIds=encode(review);c.attempts=0;
            return sendWave(c,now);
        }
        if(c.rounds>=MAX_ROUNDS) {
            finish(s,c,"SHORT","本次已完成 12 轮研究，请查看缺口并决定是否继续",now);
            return Map.of();
        }
        var r=new ResearchRun();
        r.setId(UUID.randomUUID().toString());
        r.setCreatedAt(now);r.setStatus("QUEUED");r.setSampleAllowed(true);
        r.setChinaFirst(c.chinaFirst);
        r.setCampaignId(c.id);
        r.setCampaignRound(++c.rounds);
        var requested=groups.get((c.rounds-1)%groups.size());
        if(groups.size()>1) r.setRequestedGroup(requested);
        r.setMode(c.direction.isBlank()?ResearchMode.FYNDIQ:ResearchMode.FOCUS_FYNDIQ);
        r.setRevisit(!c.direction.isBlank());
        if(c.direction.isBlank()) r.setFeedback(ranking.feedback(now.atZone(ZoneId.of("Europe/Stockholm")).toLocalDate()));
        r.setTermBudget(needed<=5?1:8); r.setPageBudget(needed<=5?1:3);
        var rules=planner.read(s);
        r.setDirection(("Fyndiq 瑞典 · 中国直发选品第 "+c.rounds+" 轮，目标 "+c.target+
                " 款。优先轻小、扁平、低体积重、可合装。运费占比上限 "+
                rules.freightPct()+"%，贡献率下限 "+rules.marginPct()+"%。缺证据只作观察，寻找未用英文词。"+
                (c.direction.isBlank()?"自主发现不同需求。":"只研究以下方向："+requested)).strip());
        runs.save(r);
        c.researchId=r.getId();c.jobId=null;c.remaining=null;c.attempts=0;
        return launch(c,now);
    }

    private Map<String,ResearchPlan.Direction> competition(PickCampaign c) {
        if(c.researchId==null) return Map.of();
        var run=runs.findById(c.researchId).orElseThrow();
        if(run.getPlanJson()==null || run.getActionsJson()==null) return Map.of();
        try {
            var directions=json.readValue(run.getPlanJson(),ResearchPlan.class).directions();
            var actions=json.readValue(run.getActionsJson(),ResearchDispatch.class).outcomes();
            var byKeyword=new HashMap<String,ResearchPlan.Direction>();
            for(int i=0;i<Math.min(actions.size(),directions.size());i++){
                var d=directions.get(i);
                for(String term:actions.get(i).terms()) byKeyword.put(term,d);
            }
            return byKeyword;
        } catch(com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("无法读取市场研究",e);
        }
    }
    private void collecting(PickCampaign c, AmazonKeywordBatchJob job) {
        c.jobId=job.getId();
        c.phase="COLLECT";
        c.message="采集单 #"+c.jobId+" · "+switch(job.getStatus()) {
            case PENDING -> "等待扩展领取";
            case CLAIMED -> "扩展已领取，等待启动";
            case PAUSED -> "已暂停，请到平台采集继续";
            default -> "正在采集 Amazon US 商品";
        };
    }
    private Map<String,Object> sendWave(PickCampaign c,Instant now) {
        c.phase="REVIEW"; c.message="等待扩展提交本批商品"; c.attempts++; c.retryAt=now.plusSeconds(180);
        String focus=c.researchId==null?c.direction:runs.findById(c.researchId).map(ResearchRun::getRequestedGroup).orElse(c.direction);
        return Map.of("reviewIds",ids(c.waveIds),"wave",c.wave,"direction",focus);
    }
    private Map<String,Object> launch(PickCampaign c,Instant now) {
        c.phase="RESEARCH"; c.message="等待 ChatGPT 网页选品小组调查瑞典市场"; c.attempts++; c.retryAt=now.plusSeconds(180);
        return Map.of("id",c.researchId);
    }
}
