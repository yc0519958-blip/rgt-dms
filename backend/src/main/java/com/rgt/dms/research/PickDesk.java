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
    private final ObjectMapper json;
    private static final int MAX_ROUNDS=12;
    private static final int WAVE_SIZE=180;

    public record Start(@NotNull UUID requestId,@NotNull @Size(max=180) String direction,
                        @Min(1) @Max(3000) int target) {}
    public record Plan(@NotNull @Pattern(regexp="OFF|DAILY|ONCE") String mode,
                       @NotBlank @Pattern(regexp="[0-9]{2}:[0-9]{2}") String time,
                       @NotNull LocalDate firstDay,@NotNull @Size(max=180) String direction,
                       @Min(1) @Max(3000) int target) {}
    public record Pulse(String wave,String status,int cursor,String error,boolean collecting) {}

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
    @GetMapping("/desk") @Transactional(readOnly=true)
    public ApiResponse<?> desk(@RequestParam(defaultValue="today") String view,
                               @RequestParam(defaultValue="0") int page) {
        var s=schedules.findById(1).orElseThrow();
        var zone=zone(s);
        var today=LocalDate.now(zone);
        var start=today.atStartOfDay(zone).toInstant();
        var end=today.plusDays(1).atStartOfDay(zone).toInstant();
        var limit=PageRequest.of(Math.max(0,page),24);
        var approved=SelectionGrade.QUALIFIED;
        var list=switch(view){
            case "history" -> records.findByGradeOrderByReviewedAtDescAsin(approved,limit);
            case "excluded" -> records.findByGradeOrderByReviewedAtDescAsin(SelectionGrade.DISQUALIFIED,limit);
            case "check" -> records.findByGradeOrderByReviewedAtDescAsin(SelectionGrade.CONDITIONAL,limit);
            default -> records.findByGradeAndApprovedAtGreaterThanEqualAndApprovedAtLessThanOrderByApprovedAtDescAsin(approved,start,end,limit);
        };
        var cards=list.getContent();
        var quotes=new HashMap<String,TradeController.Entry>();
        var keys=new ArrayList<String>();
        for(var p:cards) for(int i=0;i<14;i++) keys.add("quote:"+p.asin+":"+today.minusDays(i));
        for(var row:trades.findAllById(keys)) {
            try{
                var q=json.readValue(row.payload,TradeController.Entry.class);
                quotes.merge(q.asin(),q,(a,b)->a.day().isAfter(b.day())?a:b);
            }catch(Exception ex){throw new IllegalStateException("无法读取商品报价",ex);}
        }
        var result=new LinkedHashMap<String,Object>();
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
        result.put("external",planner.busy());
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
            if(qualified(c)>=c.target) finish(s,c,"DONE","已达到初审通过目标",now);
            else finish(s,c,"SHORT","已到截止时间，未完成数量保留在记录中",now);
            return Map.of();
        }
        boolean working=Set.of("preparing","waiting","paused").contains(Objects.toString(pulse.status,""));
        if(c.wave!=null) {
            if(c.wave.equals(pulse.wave)) {
                c.waveState=pulse.status;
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
        long needed=c.target-qualified(c);
        if(needed<=0){
            finish(s,c,"DONE","已达到初审通过目标",now);
            return Map.of();
        }
        if(working || pulse.collecting){
            c.message=pulse.collecting?"等待当前采集结束，若已暂停请到平台采集继续":
                    "paused".equals(pulse.status)?"已有审核暂停，请到候选数据继续":"等待当前审核完成";
            return Map.of();
        }
        if(c.researchId!=null && c.remaining==null) {
            var r=runs.findById(c.researchId).orElseThrow();
            if("QUEUED".equals(r.getStatus())) {
                if(now.isBefore(c.retryAt)) return Map.of();
                if(c.attempts>=3){
                    c.message="研究页未打开，请到市场选品打开原任务"; return Map.of();
                }
                return launch(c,now);
            }
            if("RESEARCHING".equals(r.getStatus())){
                c.message="RECOVERY".equals(r.getWebStage())?"研究中断，去市场选品恢复原对话":"ChatGPT 网页正在调查瑞典市场";
                return Map.of();
            }
            if(!Set.of("OBSERVE","DISPATCHED").contains(r.getStatus())){
                finish(s,c,"STOPPED","研究已取消或失败，请查看原研究",now);return Map.of();
            }
            c.jobId=r.getJobId();
            List<Long> next=List.of();
            if(c.jobId!=null) {
                var job=jobs.findById(c.jobId).orElseThrow();
                if(job.getStatus()==AmazonKeywordBatchJobStatus.FAILED) {
                    finish(s,c,"SHORT","关键词采集失败，请到平台采集查看原因",now);return Map.of();
                }
                if(job.getStatus()!=AmazonKeywordBatchJobStatus.COMPLETED || job.getCompletedAt()==null) {
                    c.phase="COLLECT";c.message=job.getStatus()==AmazonKeywordBatchJobStatus.PAUSED?"采集已暂停，请到平台采集继续":"正在采集 Amazon US 商品";return Map.of();
                }
                try {
                    var terms=json.readValue(r.getActionsJson(),ResearchDispatch.class).terms();
                    next=candidates.scheduledCandidates(job.getCreatedAt(),job.getCompletedAt(),terms,PageRequest.of(0,5000));
                }catch(com.fasterxml.jackson.core.JsonProcessingException e){throw new IllegalStateException("无法读取派单词",e);}
            }
            c.collected+=next.size();
            c.emptyRounds=next.isEmpty()?c.emptyRounds+1:0;
            c.remaining=encode(next);
        }
        if(planner.busy()) {c.message="等待已有研究或关键词任务结束";return Map.of();}
        if(c.sent>=Math.max(180,c.target*10) || c.emptyRounds>=3) {
            finish(s,c,"SHORT","连续三轮没有可审新款或已达送审上限，请调整方向",now);return Map.of();
        }
        int size=(int)Math.min(Math.min(WAVE_SIZE,needed),Math.max(180,c.target*10)-c.sent);
        var remaining=ids(c.remaining);
        if(remaining.isEmpty() && c.direction.isBlank()){
            remaining.addAll(candidates.availableForWeb(c.id,PageRequest.of(0,Math.max(180,size))));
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
                if(!localMarket.isEmpty()) item.setLocalCompetition(item.getSearchKeywords().stream()
                        .map(k->localMarket.get(k.strip().toLowerCase(Locale.ROOT)))
                        .filter(Objects::nonNull).findFirst().orElse(null));
                item.setCampaignId(c.id); review.add(item.getId());
            }
            if(review.isEmpty()) {c.message="跳过已处理的商品，继续检查下一批";return Map.of();}
            c.wave=UUID.randomUUID().toString();
            c.waveState=null;c.waveDone=0;c.waveSize=review.size();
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
        r.setMode(c.direction.isBlank()?ResearchMode.FYNDIQ:ResearchMode.FOCUS_FYNDIQ);
        r.setRevisit(!c.direction.isBlank());
        r.setTermBudget(needed<=5?1:8); r.setPageBudget(needed<=5?1:3);
        var rules=planner.read(s);
        r.setDirection(("瑞典铺货第 "+(++c.rounds)+" 轮。运费偏高，优先轻小、扁平、低体积重、可合装。运费占比上限 "+
                rules.freightPct()+"%，贡献率下限 "+rules.marginPct()+"%。缺证据只作观察，寻找未用英文词。"+
                (c.direction.isBlank()?"自主发现不同需求。":"只研究以下方向："+c.direction)).strip());
        runs.save(r);
        c.researchId=r.getId();c.jobId=null;c.remaining=null;c.attempts=0;
        return launch(c,now);
    }

    private Map<String,String> competition(PickCampaign c) {
        if(c.researchId==null) return Map.of();
        var run=runs.findById(c.researchId).orElseThrow();
        if(run.getPlanJson()==null || run.getActionsJson()==null) return Map.of();
        try {
            var directions=json.readValue(run.getPlanJson(),ResearchPlan.class).directions();
            var actions=json.readValue(run.getActionsJson(),ResearchDispatch.class).outcomes();
            var byKeyword=new HashMap<String,String>();
            for(int i=0;i<Math.min(actions.size(),directions.size());i++){
                var d=directions.get(i);
                if(d.competition()==null || d.competition().isBlank()) continue;
                for(String term:actions.get(i).terms())
                    byKeyword.put(term,d.name()+" · "+d.observedOn()+" · "+d.competition());
            }
            return byKeyword;
        } catch(com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("无法读取市场研究",e);
        }
    }
    private Map<String,Object> sendWave(PickCampaign c,Instant now) {
        c.phase="REVIEW"; c.message="等待扩展提交本批商品"; c.attempts++; c.retryAt=now.plusSeconds(180);
        return Map.of("reviewIds",ids(c.waveIds),"wave",c.wave,"direction",c.direction);
    }
    private Map<String,Object> launch(PickCampaign c,Instant now) {
        c.phase="RESEARCH"; c.message="等待打开 ChatGPT 研究页"; c.attempts++; c.retryAt=now.plusSeconds(180);
        return Map.of("id",c.researchId);
    }
}
