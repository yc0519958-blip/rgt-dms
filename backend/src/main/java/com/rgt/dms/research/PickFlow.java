package com.rgt.dms.research;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.AmazonKeywordBatchJob;
import com.rgt.dms.domain.enums.AmazonKeywordBatchJobStatus;
import com.rgt.dms.dto.AmazonBatchProgress;
import com.rgt.dms.repository.AmazonKeywordBatchJobRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.*;
import java.util.*;

/** Read the saved dispatch and the batch itself, even between extension heartbeats. */
@Component @RequiredArgsConstructor
class PickFlow {
    private final ResearchRuns runs;
    private final AmazonKeywordBatchJobRepository jobs;
    private final ObjectMapper json;

    record Direction(String name, List<String> keywords, String status, List<String> sent, String reason) {}
    record Batch(long id, String status, String site, List<String> terms, int firstPage, int lastPage,
                 Instant updated, boolean stale, String error, List<AmazonBatchProgress.Term> tasks,
                 Integer receipts, boolean stopped) {}
    record Round(String id, Integer number, String requested, String status, String stage,
                 Instant created, List<Direction> directions, List<String> terms, List<String> skipped,
                 Integer candidates, Batch job, String warning) {}
    record Pending(String id, String name, String status, String stage, Instant created) {}
    record Flow(String campaignId, List<Round> rounds, List<Pending> otherResearch, List<Batch> otherJobs,
                List<String> remainingGroups) {}

    // Only split a long, explicitly enumerated list. Commas inside a brief can be constraints.
    static List<String> groups(String direction) {
        var parts=Arrays.stream(direction.split("、")).map(String::strip).filter(s->!s.isBlank()).distinct().toList();
        if(parts.size()<=5 || parts.stream().anyMatch(s->s.length()>24)) return List.of(direction);
        var result=new ArrayList<String>();
        for(int i=0;i<parts.size();i+=5)
            result.add(String.join("、",parts.subList(i,Math.min(i+5,parts.size()))));
        return result;
    }

    static Instant updated(AmazonKeywordBatchJob job) {
        for(var time:Arrays.asList(job.getCompletedAt(),job.getReportedAt(),job.getStartedAt(),job.getClaimedAt()))
            if(time!=null) return time;
        return job.getCreatedAt();
    }

    static boolean stale(AmazonKeywordBatchJob job) {
        return SelectionPlanner.OPEN_JOBS.contains(job.getStatus()) && job.getStatus()!=AmazonKeywordBatchJobStatus.PENDING
                && updated(job).isBefore(Instant.now().minus(Duration.ofMinutes(15)));
    }

    private Batch batch(AmazonKeywordBatchJob j) {
        List<String> terms=List.of();
        List<AmazonBatchProgress.Term> tasks=List.of();
        String error=j.getErrorMessage();
        try {
            terms=List.of(json.readValue(j.getKeywordsJson(),String[].class));
            if(j.getProgressJson()!=null) tasks=json.readValue(j.getProgressJson(),AmazonBatchProgress.class).tasks();
        } catch(JsonProcessingException | RuntimeException ex) {
            error="明细无法读取，请核对平台采集记录";
        }
        return new Batch(j.getId(),j.getStatus().name(),j.getSite(),terms,j.getStartPage(),j.getEndPage(),
                updated(j),stale(j),error,tasks,j.getReceiptCount(),Boolean.TRUE.equals(j.getStoppedByUser()));
    }

    boolean finishedPageWithoutNewItems(AmazonKeywordBatchJob job) {
        if(!Integer.valueOf(0).equals(job.getReceiptCount())) return false;
        var tasks=batch(job).tasks();
        return tasks.stream().anyMatch(t->t.pagesDone()>0) && tasks.stream().allMatch(t->
                t.ingestedCount()==0 && ("COMPLETED".equals(t.status()) || "FAILED".equals(t.status())));
    }

    private String reason(ResearchPlan.Direction d, String status, boolean china) {
        if("OBSERVE".equals(status) && china && (d.direct()==null || !d.direct().supported()))
            return "平台品类或中国直发包裹条件待核实";
        return switch(status) {
            case "LIMIT" -> "本轮派词数已达上限";
            case "NO_NEW_TERMS" -> "没有未用过的搜索词";
            case "DIRECTION_USED" -> "已研究过该方向";
            case "EXCLUDE", "OBSERVE" -> Objects.toString(d.platformReason(),"未达到自动派单条件");
            default -> "";
        };
    }

    private Round round(ResearchRun r, Map<Long,Batch> linked) {
        var directions=new ArrayList<Direction>();
        List<String> terms=List.of(), skipped=List.of();
        var job=linked.get(r.getJobId());
        String warning=r.getJobId()!=null && job==null?"未找到关联采集单，请核对平台采集记录":r.getError();
        try {
            if(r.getPlanJson()!=null && r.getActionsJson()!=null) {
                var plan=json.readValue(r.getPlanJson(),ResearchPlan.class);
                var actions=json.readValue(r.getActionsJson(),ResearchDispatch.class);
                terms=actions.terms();
                skipped=actions.skipped();
                for(int i=0;i<plan.directions().size();i++) {
                    var d=plan.directions().get(i);
                    var out=actions.outcomes().get(i);
                    directions.add(new Direction(d.name(),d.keywords()==null?List.of():d.keywords(),
                            out.status(),out.terms(),reason(d,out.status(),Boolean.TRUE.equals(r.getChinaFirst()))));
                }
            }
        } catch(JsonProcessingException | RuntimeException ex) {
            warning="这轮方向明细不完整，请查看原研究";
        }
        return new Round(r.getId(),r.getCampaignRound(),r.getRequestedGroup(),r.getStatus(),r.getWebStage(),
                r.getCreatedAt(),directions,terms,skipped,r.getCandidateCount(),job,warning);
    }

    Flow read(PickCampaign task) {
        var research=new ArrayList<>(runs.findByCampaignIdOrderByCampaignRoundDesc(task.id));
        // A pre-upgrade task only recorded its most recent run id. Never guess older links by time.
        if(task.researchId!=null && research.stream().noneMatch(r->task.researchId.equals(r.getId())))
            runs.findById(task.researchId).ifPresent(r->research.add(0,r));
        var jobIds=research.stream().map(ResearchRun::getJobId).filter(Objects::nonNull).toList();
        var linked=new HashMap<Long,Batch>();
        if(!jobIds.isEmpty()) for(var job:jobs.findAllById(jobIds)) linked.put(job.getId(),batch(job));
        var rounds=research.stream().map(r->round(r,linked)).toList();
        var others=new ArrayList<Pending>();
        var queue=new ArrayList<Batch>();
        if(task.finished==null) {
            for(var r:runs.findByStatusInOrderByCreatedAtAsc(SelectionPlanner.OPEN_RESEARCH))
                if(!r.getId().equals(task.researchId))
                    others.add(new Pending(r.getId(),r.getDirection(),r.getStatus(),r.getWebStage(),r.getCreatedAt()));
            for(var j:jobs.findByStatusInOrderByCreatedAtAsc(SelectionPlanner.OPEN_JOBS))
                if(!linked.containsKey(j.getId())) queue.add(batch(j));
        }
        var groups=groups(task.direction);
        return new Flow(task.id,rounds,others,queue,groups.size()>1?groups.stream().skip(task.rounds).toList():List.of());
    }
}
