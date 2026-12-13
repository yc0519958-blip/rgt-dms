package com.rgt.dms.research;

import com.rgt.dms.security.DeviceAccess;
import com.rgt.dms.dto.*;
import com.rgt.dms.domain.entity.*;
import com.rgt.dms.domain.enums.*;
import com.rgt.dms.repository.PickRecords;
import com.rgt.dms.service.CandidateItemService;
import com.rgt.dms.repository.UserAccountRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import org.junit.jupiter.api.Test;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:planner;MODE=PostgreSQL;DB_CLOSE_DELAY=-1","rgt.ai-match.dispatch-enabled=false"})
@Transactional
class PlannerIntegrationTest {
    @Autowired SelectionPlanner planner;
    @Autowired ResearchWorker worker;
    @Autowired DeviceAccess devices;
    @Autowired UserAccountRepository users;
    @Autowired TradeController trade;
    @Autowired com.rgt.dms.service.AmazonKeywordBatchJobService jobs;
    @Autowired com.rgt.dms.repository.CandidateItemRepository candidates;
    @Autowired ResearchRuns runs;
    @Autowired PickDesk desk;
    @Autowired PickRecords records;
    @Autowired CandidateItemService items;
    @Autowired PickCampaigns campaigns;
    @Autowired SelectionSchedules schedules;
    private static final PickDesk.Pulse IDLE=new PickDesk.Pulse(null,null,0,null,false);

    private CandidateItem seed(int index) {
        var item=new CandidateItem();
        item.setSite("US"); item.setPlatform(Platform.AMAZON);
        item.setReferenceAsin("B%09d".formatted(index));
        item.setMainImageUrl("https://example.org/"+index+".jpg");
        item.setTitle("Tool "+index);
        item.setSourceDataJson("{\"weight\":20,\"weightUnit\":\"g\",\"attrs\":{\"sellerCount\":3}}");
        return candidates.save(item);
    }

    @Test void sixHundredUniqueApprovalsExcludeRejectionsAndSurviveSync() {
        for(int i=1;i<=601;i++) seed(i);
        var input=new PickDesk.Start(UUID.randomUUID(),"",600);
        desk.start(input);
        desk.start(input);
        assertThrows(IllegalArgumentException.class,()->desk.start(new PickDesk.Start(UUID.randomUUID(),"",1)));
        var now=Instant.now();
        // An in-flight v1.9 job keeps its old target when upgrading.
        var legacy=campaigns.findById(input.requestId().toString()).orElseThrow();
        legacy.chinaFirst=null;
        legacy.stockSent=null;
        legacy.poolGoal=null;
        var wave=desk.step(IDLE,now);
        var seen=new HashSet<Long>();
        for(int size:new int[]{180,180,180,61}) {
            var ids=(List<?>)wave.get("reviewIds");
            assertEquals(size,ids.size());
            assertTrue(desk.step(IDLE,now.plusSeconds(1)).isEmpty());
            String key=(String)wave.get("wave");
            assertTrue(desk.step(new PickDesk.Pulse(key,"paused",0,"登录",false),now).isEmpty());
            assertTrue(desk.step(IDLE,now.plusSeconds(240)).isEmpty());
            for(Object id:ids) {
                assertTrue(seen.add((Long)id));
                items.updateGrade((Long)id,seen.size()==1?SelectionGrade.DISQUALIFIED:SelectionGrade.QUALIFIED,"原因");
            }
            wave=desk.step(new PickDesk.Pulse(key,"completed",size,"",false),now);
        }
        assertTrue(wave.isEmpty());
        assertEquals(601,seen.size());
        assertNull(schedules.findById(1).orElseThrow().activeCampaign);
        String id=input.requestId().toString();
        assertEquals("DONE",campaigns.findById(id).orElseThrow().phase);
        assertEquals(600,records.countByCampaignIdAndGrade(id,SelectionGrade.QUALIFIED));
        assertEquals(1L,((Map<?,?>)desk.desk("excluded",0,null,null).getData()).get("total"));
        var data=(Map<?,?>)desk.desk("today",0,null,null).getData();
        assertEquals(600L,data.get("approved"));
        var totals=(Map<?,?>)((List<?>)data.get("tasks")).getFirst();
        assertEquals(600L,totals.get("passed"));
        assertEquals(601L,totals.get("reviewed"));
        var card=(PickRecord)((List<?>)data.get("items")).getFirst();
        assertEquals("20 g",card.weight);
        assertEquals("3",card.sellerCount);
        var today=LocalDate.now(ZoneId.of("Asia/Shanghai"));
        assertEquals(600,desk.ready(today).getData().size());
        assertEquals(1,items.syncQualifiedToClean(List.of(card.candidateId)).get("synced"));
        assertNotNull(records.findById(card.asin).orElseThrow().rawId);
        assertEquals(599,desk.ready(today).getData().size());
        assertTrue(desk.quoteAsins().getData().contains(card.asin));
        assertEquals(600L,((Map<?,?>)desk.desk("today",0,null,null).getData()).get("approved"));
    }

    @Test void scheduleRunsOnlyOnceAndKeepsOneItemFocus() throws Exception {
        seed(14);
        var zone=ZoneId.of("Asia/Shanghai");
        var tomorrow=LocalDate.now(zone).plusDays(1);
        var start=tomorrow.atTime(6,0).atZone(zone).toInstant();
        desk.setPlan(new PickDesk.Plan("ONCE","06:00",tomorrow,"洗衣袋",1));
        assertTrue(desk.step(IDLE,start.minusSeconds(1)).isEmpty());
        var claim=desk.step(IDLE,start);
        assertNotNull(claim.get("id"));
        assertTrue(desk.step(IDLE,start.plusSeconds(30)).isEmpty());
        assertEquals(claim,desk.step(IDLE,start.plusSeconds(181)));
        assertTrue(worker.open((String)claim.get("id")).get("prompt").contains("洗衣袋"));
        String id=schedules.findById(1).orElseThrow().activeCampaign;
        assertEquals(1,campaigns.findById(id).orElseThrow().target);
        desk.stop(id);
        assertTrue(desk.step(IDLE,start.plusSeconds(250)).isEmpty());
        assertTrue(desk.step(IDLE,start.plus(Duration.ofDays(1))).isEmpty());
        assertTrue(planner.claim().getData() instanceof Map<?,?> m && m.isEmpty());
    }

    @Test void overdueResearchDoesNotBlockTheNextDay() {
        var day=LocalDate.now(ZoneId.of("Asia/Shanghai")).plusDays(1);
        var start=day.atTime(6,0).atZone(ZoneId.of("Asia/Shanghai")).toInstant();
        desk.setPlan(new PickDesk.Plan("DAILY","06:00",day,"洗衣袋",600));
        String stale=(String)desk.step(IDLE,start).get("id");
        worker.open(stale);
        var tomorrow=start.plus(Duration.ofDays(1));
        assertTrue(desk.step(IDLE,tomorrow).isEmpty());
        assertEquals("CANCELLED",runs.findById(stale).orElseThrow().getStatus());
        var next=desk.step(IDLE,tomorrow.plusSeconds(60));
        assertNotNull(next.get("id"));
        assertNotEquals(stale,next.get("id"));
    }

    @Test void focusedDeskReviewsOnlyNewMatchingResultsAndShowsCompetition() {
        seed(75);
        desk.start(new PickDesk.Start(UUID.randomUUID(),"洗衣袋",1));
        var now=Instant.now();
        String id=(String)desk.step(IDLE,now).get("id");
        worker.open(id);
        String source="https://fyndiq.se/test", policy="https://support.fyndiq.se/test";
        var signals=new ResearchPlan.Signals("REVIEWS",null,null,null,"瑞典有 7 条同款评价",null,null,null,FIT);
        var findings=new ResearchPlan.Findings("调查","反对","成本未知","询价","REVIEW","REVIEW",List.of("tvätt"),null,signals);
        var direction=new ResearchPlan.Direction("洗衣袋","需求","依据","当地竞品","痛点","理由","运费待核查",
                source,LocalDate.now(ZoneOffset.UTC).toString(),List.of("wash bags"),false,"","","REVIEW","待询价",policy,findings);
        var run=worker.apply(id,new ResearchPlan(List.of(direction)),Set.of(source,policy));
        var match=seed(77);
        match.addSearchKeyword("wash bags");
        seed(78).addSearchKeyword("shoes");
        candidates.flush();
        jobs.complete(run.getJobId(),new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        var request=desk.step(IDLE,now.plusSeconds(90));
        assertEquals(List.of(match.getId()),request.get("reviewIds"));
        items.updateGrade(match.getId(),SelectionGrade.QUALIFIED,"轻薄");
        assertTrue(records.findById(match.getReferenceAsin()).orElseThrow().competition.contains("当地竞品"));
    }

    @Autowired PickRanking ranking;

    @Test void rankingRecomputesAfterQuotesAndDoesNotPassUnpricedToCleaning() {
        var date=LocalDate.now(ZoneId.of("Europe/Stockholm"));
        var now=Instant.now();
        var older=seed(8);
        var second=seed(9);
        String id=UUID.randomUUID().toString();
        desk.start(new PickDesk.Start(UUID.fromString(id),"",2));
        var task=campaigns.findById(id).orElseThrow();
        assertEquals(4,task.poolGoal);
        // An existing stock-queue task is not silently converted during upgrade.
        task.chinaFirst=null;
        task.stockSent=0;
        var wave=desk.step(IDLE,now);
        assertEquals(2,((List<?>)wave.get("reviewIds")).size());
        items.updateGrade(older.getId(),SelectionGrade.QUALIFIED,"初审");
        items.updateGrade(second.getId(),SelectionGrade.QUALIFIED,"初审");
        var next=desk.step(new PickDesk.Pulse((String)wave.get("wave"),"completed",2,null,false),now.plusSeconds(30));
        assertNotNull(next.get("id"));
        assertThrows(IllegalArgumentException.class,()->desk.rankedReady(id));
        desk.stop(id);
        assertTrue(desk.rankedReady(id).getData().isEmpty());
        assertEquals(2,desk.unpriced(id).getData().size());
        String asin=older.getReferenceAsin();
        desk.evidence(asin,new PickDesk.Observation("https://fyndiq.se/test",date,"REVIEWS",7,"瑞典站同规格"));
        var price=new TradeController.Entry(date,asin,"A",List.of(100d,25d,5d,80d,20d,5d,10d,6000d,15d,200d,100d,1d));
        trade.save("quote",new TradeController.Batch(List.of(price)));
        assertEquals(List.of(older.getId()),desk.rankedReady(id).getData());
        assertEquals(List.of(second.getReferenceAsin()),desk.unpriced(id).getData());
        var result=(Map<?,?>)desk.desk("rank",0,id,PickRanking.State.SELECT).getData();
        assertEquals(1L,result.get("total"));
        assertEquals(1,items.syncQualifiedToClean(desk.rankedReady(id).getData()).get("synced"));
        assertTrue(desk.rankedReady(id).getData().isEmpty());
        var board=ranking.board(task,date,planner.read(schedules.findById(1).orElseThrow()));
        assertEquals(1,board.counts().get(PickRanking.State.SELECT));
        assertEquals(1,board.counts().get(PickRanking.State.VERIFY));
    }

    @Test void oneRoundCanSelectTheLaterLowerFreightProductWithWebEvidence() {
        var date=LocalDate.now(ZoneId.of("Europe/Stockholm"));
        var now=Instant.now();
        var id=UUID.randomUUID();
        desk.start(new PickDesk.Start(id,"洗衣袋",2));
        String research=(String)desk.step(IDLE,now).get("id");
        assertTrue(worker.open(research).get("prompt").contains("demandBasis"));
        String source="https://fyndiq.se/test",policy="https://support.fyndiq.se/test";
        var signals=new ResearchPlan.Signals("REVIEWS","MEDIUM","DISTINCT","STABLE",
                "瑞典同款 6 条评价","三个同规格竞品","拉链保护","四季常用",
                new ResearchPlan.Direct("FIT","同规格普通织物","FIT","柔软可压扁"));
        var findings=new ResearchPlan.Findings("调查","反对","成本未知","询价","REVIEW","REVIEW",List.of("tvätt"),null,signals);
        var d=new ResearchPlan.Direction("洗衣袋","需求","依据","竞争","痛点","理由","直发",
                source,date.toString(),List.of("delicate wash bags"),false,"","","REVIEW","待询价",policy,findings);
        var r=worker.apply(research,new ResearchPlan(List.of(d)),Set.of(source,policy));
        var stock=new ArrayList<CandidateItem>();
        for(int i=1;i<=4;i++) {
            var item=seed(i);
            item.addSearchKeyword("delicate wash bags");
            stock.add(item);
        }
        candidates.flush();
        jobs.complete(r.getJobId(),new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        var wave=desk.step(IDLE,now.plusSeconds(120));
        assertEquals(4,((List<?>)wave.get("reviewIds")).size());
        for(int i=0;i<stock.size();i++){
            var item=stock.get(i);
            items.updateGrade(item.getId(),SelectionGrade.QUALIFIED,"用途明确");
            var q=new TradeController.Entry(date,item.getReferenceAsin(),"",List.of(100d,25d,5d,80d,20d,5d,10d,6000d,30d-6*i,200d,100d,1d));
            trade.save("quote",new TradeController.Batch(List.of(q)));
        }
        desk.step(new PickDesk.Pulse((String)wave.get("wave"),"completed",4,null,false),now.plusSeconds(200));
        assertEquals(List.of(stock.get(3).getId(),stock.get(2).getId()),desk.rankedReady(id.toString()).getData());
        var board=ranking.board(campaigns.findById(id.toString()).orElseThrow(),date,planner.read(schedules.findById(1).orElseThrow()));
        assertEquals(12,board.rows().getFirst().score().factors().getFirst().points());
        assertEquals(source,board.rows().getFirst().score().source());
        assertTrue(board.rows().stream().allMatch(row -> r.getId().equals(row.score().researchId())));
        assertEquals(2,board.counts().get(PickRanking.State.RESERVE));
    }

    @Test void localPerformanceFeedsOnlyPublicDirectionsIntoResearch() {
        var item=seed(51);
        item.setMarketEvidence("{\"direction\":\"自行车座套\"}");
        items.updateGrade(item.getId(),SelectionGrade.QUALIFIED,"适配");
        var day=LocalDate.now(ZoneId.of("Europe/Stockholm"));
        for(int i=0;i<3;i++){
            var sale=new TradeController.Entry(day.minusDays(i),item.getReferenceAsin(),"",
                    List.of(120d,55d,2d,2d,0d,99d));
            trade.save("sales",new TradeController.Batch(List.of(sale)));
        }
        var note=ranking.feedback(day);
        assertTrue(note.contains("相邻需求 自行车座套"));
        assertFalse(note.contains("99"));
        assertFalse(note.contains(item.getReferenceAsin()));
        var bad=new TradeController.Entry(day,item.getReferenceAsin(),"",List.of(120d,55d,2d,2d,2d,-400d));
        trade.save("sales",new TradeController.Batch(List.of(bad)));
        desk.start(new PickDesk.Start(UUID.randomUUID(),"",1));
        var request=desk.step(IDLE,Instant.now());
        assertTrue(worker.open((String)request.get("id")).get("prompt").contains("优先避开或复查 自行车座套"));
    }

    private ResearchRun research(String id, String term, ResearchPlan.Direct direct) {
        var prompt=worker.open(id).get("prompt");
        assertTrue(prompt.contains("店铺中国直发权限尚未确认"));
        assertTrue(prompt.contains("productBasis"));
        String source="https://fyndiq.se/test",policy="https://support.fyndiq.se/test";
        var signals=new ResearchPlan.Signals("REVIEWS","MEDIUM","USEFUL","STABLE","瑞典同款 8 条评价",
                "对比三款","耐洗","全年",direct);
        var findings=new ResearchPlan.Findings("调查","异议","待核价","补证","REVIEW","REVIEW",List.of("tvätt"),null,signals);
        var d=new ResearchPlan.Direction(term,"需求","依据","竞争","痛点","理由","直发",source,
                LocalDate.now(ZoneId.of("Europe/Stockholm")).toString(),List.of(term),false,"","","REVIEW","待询价",policy,findings);
        return worker.apply(id,new ResearchPlan(List.of(d)),Set.of(source,policy));
    }
    private static final ResearchPlan.Direct FIT=new ResearchPlan.Direct("FIT","无品牌普通网袋","FIT","可平铺，无液体");
    private void complete(ResearchRun run) {
        candidates.flush();
        jobs.complete(run.getJobId(),new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
    }
    @Test void dailyReplenishesAndDoesNotReofferAlreadyReviewedProducts() {
        var old=seed(30);
        var zone=ZoneId.of("Asia/Shanghai");
        var day=LocalDate.now(zone).plusDays(1);
        var start=day.atTime(8,0).atZone(zone).toInstant();
        desk.setPlan(new PickDesk.Plan("DAILY","06:00",day,"",1));
        var run=desk.step(IDLE,start);
        assertNotNull(run.get("id"));
        assertFalse(run.containsKey("reviewIds"));
        assertEquals(run,desk.step(IDLE,start.plusSeconds(240)));
        var firstRun=research((String)run.get("id"),"wash bags",FIT);
        var first=seed(33);first.addSearchKeyword("wash bags");
        complete(firstRun);
        var wave=desk.step(IDLE,start.plusSeconds(270));
        assertEquals(List.of(first.getId()),wave.get("reviewIds"));
        items.updateGrade(first.getId(),SelectionGrade.QUALIFIED,"可压扁");
        var done=new PickDesk.Pulse((String)wave.get("wave"),"completed",1,null,false);
        assertTrue(desk.step(done,start.plusSeconds(280)).isEmpty());
        assertTrue(desk.step(done,start.plusSeconds(600)).isEmpty());
        var tomorrow=start.plus(Duration.ofDays(1));
        var next=desk.step(done,tomorrow);
        var second=research((String)next.get("id"),"sock wash bags",FIT);
        var duplicate=seed(33);duplicate.addSearchKeyword("sock wash bags");
        var other=seed(40);other.addSearchKeyword("sock wash bags");
        complete(second);
        desk.step(done,tomorrow.plusSeconds(30)); // skip duplicate even with a one-item budget
        assertEquals(List.of(other.getId()),desk.step(done,tomorrow.plusSeconds(60)).get("reviewIds"));
        assertNull(old.getCampaignId());
    }

    @Test void noQuoteStillGivesPreliminaryShortlistButNeverClearsApproval() {
        seed(11);
        var id=UUID.randomUUID();
        desk.start(new PickDesk.Start(id,"",5));
        var now=Instant.now();
        var launch=desk.step(IDLE,now);
        assertNotNull(launch.get("id"));
        assertFalse(launch.containsKey("reviewIds"));
        var run=research((String)launch.get("id"),"mesh bags",FIT);
        for(int i=0;i<10;i++) seed(70+i).addSearchKeyword("mesh bags");
        complete(run);
        var wave=desk.step(IDLE,now.plusSeconds(60));
        for(Object key:(List<?>)wave.get("reviewIds")) items.updateGrade((Long)key,SelectionGrade.QUALIFIED,"可折叠");
        desk.step(new PickDesk.Pulse((String)wave.get("wave"),"completed",10,null,false),now.plusSeconds(90));
        var result=(Map<?,?>)desk.desk("rank",0,id.toString(),PickRanking.State.SAMPLE).getData();
        assertEquals(5L,result.get("total"));
        assertEquals(10,desk.unpriced(id.toString()).getData().size());
        assertTrue(desk.rankedReady(id.toString()).getData().isEmpty());
    }
    @Test void uncertainOrMissingProductAndParcelFactsDoNotLaunchAmazon() {
        var now=Instant.now();
        desk.start(new PickDesk.Start(UUID.randomUUID(),"",137));
        var first=desk.step(IDLE,now);
        var missing=research((String)first.get("id"),"unknown product",null);
        assertNull(missing.getJobId());
        var second=desk.step(IDLE,now.plusSeconds(60));
        var uncertain=research((String)second.get("id"),"unknown size",new ResearchPlan.Direct("FIT","日用品","CHECK","疑似大件"));
        assertNull(uncertain.getJobId());
        var third=desk.step(IDLE,now.plusSeconds(120));
        var incomplete=research((String)third.get("id"),"missing basis",new ResearchPlan.Direct("FIT","日用品","FIT"," "));
        assertNull(incomplete.getJobId());
        assertTrue(desk.step(IDLE,now.plusSeconds(180)).isEmpty());
        assertNull(schedules.findById(1).orElseThrow().activeCampaign);
    }

    @Test void platformOrParcelExclusionCannotDispatchEvenAsAnObservation() {
        var now=Instant.now();
        desk.start(new PickDesk.Start(UUID.randomUUID(),"",20));
        var first=desk.step(IDLE,now);
        var blocked=research((String)first.get("id"),"sample one",new ResearchPlan.Direct("EXCLUDE","品类限制","FIT","轻薄"));
        assertNull(blocked.getJobId());assertTrue(blocked.getActionsJson().contains("EXCLUDE"));
        var next=desk.step(IDLE,now.plusSeconds(60));
        var second=research((String)next.get("id"),"sample two",new ResearchPlan.Direct("FIT","日用品","EXCLUDE","大件"));
        assertNull(second.getJobId());assertTrue(second.getActionsJson().contains("EXCLUDE"));
    }

    @Test void observationSamplingFeedsOnlyFreshCandidatesToOneReview() throws Exception {
        var now=Instant.now();
        var local=now.atZone(ZoneOffset.UTC);
        planner.update(new SelectionPlanner.Settings(true,Set.of(local.getDayOfWeek().getValue()),"UTC",
                local.toLocalTime().toString().substring(0,5),30,1,2,"",true,18,20,30,20));
        var id=planner.tick(now).get("id");
        String source="https://fyndiq.se/test", policy="https://support.fyndiq.se/test";
        var findings=new ResearchPlan.Findings("调查","反对","成本未知","询价","REVIEW","REVIEW",List.of("tvätt"),null);
        var d=new ResearchPlan.Direction("洗衣袋","需求","依据","竞争","痛点","理由","运费待核查",
                source,local.toLocalDate().toString(),List.of("wash bags","new bags"),false,"","","REVIEW","待询价",policy,findings);
        var run=worker.apply(id,new ResearchPlan(List.of(d)),Set.of(source,policy));
        assertTrue(run.getActionsJson().contains("SAMPLE"));
        assertEquals(List.of("wash bags"),jobs.get(run.getJobId()).get("keywords"));
        assertEquals(2,jobs.get(run.getJobId()).get("endPage"));
        var candidate=new com.rgt.dms.domain.entity.CandidateItem();
        candidate.setReferenceAsin("B000000001");
        candidate.setSite("US");
        candidate.setTitle("Wash bags");
        candidate.setPlatform(com.rgt.dms.domain.enums.Platform.AMAZON);
        candidate.setMainImageUrl("https://example.org/image.jpg");
        candidate.addSearchKeyword("wash bags");
        candidates.saveAndFlush(candidate);
        jobs.complete(run.getJobId(),new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        assertEquals(Map.of("reviewIds",List.of(candidate.getId())),planner.claim().getData());
        assertEquals(Map.of(),planner.claim().getData());
    }

    @Test void scheduleRespectsWindowAndRecoversOnlyUnopenedTabs() throws Exception {
        var now=Instant.parse("2026-12-14T00:03:00Z");
        assertTrue(planner.tick(now).isEmpty());
        planner.update(new SelectionPlanner.Settings(true,Set.of(1),"Asia/Shanghai","08:00",60,2,1,"",true,0,20,30,20));
        assertTrue(planner.tick(now.minusSeconds(300)).isEmpty());
        assertTrue(planner.tick(now.plusSeconds(3600)).isEmpty());
        var claim=planner.tick(now);
        assertNotNull(claim.get("id"));
        assertTrue(planner.tick(now.plusSeconds(60)).isEmpty());
        assertEquals(claim,planner.tick(now.plusSeconds(190)));
        assertTrue(worker.open(claim.get("id")).get("prompt").contains("30%"));
        assertTrue(planner.tick(now.plusSeconds(390)).isEmpty());
        worker.cancel(claim.get("id"));
        assertTrue(planner.tick(now.plusSeconds(600)).isEmpty());
        assertTrue(planner.tick(now.plus(Duration.ofDays(1))).isEmpty());
        assertNotEquals(claim,planner.tick(now.plus(Duration.ofDays(7))));
    }
    @Test void revocationTakesEffectWithoutRestart() {
        var owner=users.findByUsername("admin").orElseThrow().getId();
        var token=devices.pair(devices.issue(owner));
        assertEquals("admin",devices.identify(token,"/api/planner/claim"));
        assertEquals("admin",devices.identify(token,"/api/planner/work"));
        assertNull(devices.identify(token,"/api/planner/plan"));
        assertNull(devices.identify(token,"/api/devices"));
        devices.revoke(owner,devices.list(owner).getFirst().id());
        assertNull(devices.identify(token,"/api/planner/claim"));
    }
    @Test void dailyImportsReplaceAndRejectDuplicateLines() {
        var day=LocalDate.now();
        var entry=new TradeController.Entry(day,"B000000000","a",List.of(100d,10d,1d,1d,0d,15d));
        var batch=new TradeController.Batch(List.of(entry));
        trade.save("sales",batch);
        trade.save("sales",batch);
        var result=(Map<?,?>)trade.report(day,7).getData();
        assertEquals(List.of(entry),result.get("sales"));
        assertThrows(IllegalArgumentException.class,()->trade.save("sales",new TradeController.Batch(List.of(entry,entry))));
    }

    @Autowired com.rgt.dms.repository.AmazonKeywordBatchJobRepository batchJobs;
    private PickFlow.Flow flow() {
        return (PickFlow.Flow)((Map<?,?>)desk.desk("rank",0,null,null).getData()).get("flow");
    }
    private com.rgt.dms.dto.AmazonBatchProgress report(String batch,String word,String status,int count) {
        return new com.rgt.dms.dto.AmazonBatchProgress(batch,List.of(
                new com.rgt.dms.dto.AmazonBatchProgress.Term(word,status,1,12,count,12-count,"")));
    }

    @Test void unrelatedResearchAndPausedJobsAreNamedAndClearingBothStartsExactlyOnce() {
        var old=new ResearchRun();
        old.setId(UUID.randomUUID().toString());
        old.setStatus("RESEARCHING");
        old.setDirection("旧研究");
        old.setWebStage("RECOVERY");
        old.setCreatedAt(Instant.now().minusSeconds(3600));
        runs.save(old);
        var request=new com.rgt.dms.dto.AmazonKeywordBatchCreateRequest();
        request.setKeywords(List.of("old bags"));
        var jobId=(Long)jobs.create(request).get("id");
        jobs.claim(); jobs.markPaused(jobId);
        var now=Instant.now();
        desk.start(new PickDesk.Start(UUID.randomUUID(),"",30));
        assertTrue(desk.step(IDLE,now).isEmpty());
        var first=flow();
        assertEquals(old.getId(),first.otherResearch().getFirst().id());
        assertEquals("RECOVERY",first.otherResearch().getFirst().stage());
        assertEquals("PAUSED",first.otherJobs().getFirst().status());
        assertTrue(first.rounds().isEmpty());
        worker.cancel(old.getId());
        assertTrue(desk.step(IDLE,now.plusSeconds(1)).isEmpty());
        jobs.complete(jobId,new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        var started=desk.step(IDLE,now.plusSeconds(2));
        assertNotNull(started.get("id"));
        assertTrue(desk.step(IDLE,now.plusSeconds(3)).isEmpty());
        assertEquals(1,flow().rounds().size());
        assertTrue(flow().otherResearch().isEmpty());
        assertTrue(flow().otherJobs().isEmpty());
    }

    @Test void dispatchIsVisibleBeforeNextDeskPollAndDelayedHeartbeatCannotReplaceFinalReport() {
        var now=Instant.now();
        var id=UUID.randomUUID();
        desk.start(new PickDesk.Start(id,"",30));
        String runId=(String)desk.step(IDLE,now).get("id");
        var run=research(runId,"travel bags",FIT);
        var first=flow().rounds().getFirst();
        assertEquals(List.of("travel bags"),first.terms());
        assertEquals("SAMPLE",first.directions().getFirst().status());
        assertEquals("PENDING",first.job().status());
        assertTrue(first.job().tasks().isEmpty());
        assertNull(first.candidates());
        assertTrue(flow().otherJobs().isEmpty());
        var jobId=run.getJobId();
        jobs.claim();
        var partial=report("batch-1","travel bags","RUNNING",2);
        jobs.progress(jobId,partial);
        var pulse=new PickDesk.Pulse(null,null,0,null,true);
        assertTrue(desk.step(pulse,now.plusSeconds(15)).isEmpty());
        assertEquals("COLLECT",campaigns.findById(id.toString()).orElseThrow().phase);
        assertEquals(2,flow().rounds().getFirst().job().tasks().getFirst().ingestedCount());
        seed(501).addSearchKeyword("travel bags");
        candidates.flush();
        var done=new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest();
        done.setProgress(report("batch-1","travel bags","COMPLETED",4));
        jobs.complete(jobId,done);
        jobs.progress(jobId,partial);
        done.setOk(false);
        jobs.complete(jobId,done);
        assertEquals(4,flow().rounds().getFirst().job().tasks().getFirst().ingestedCount());
        var wave=desk.step(IDLE,now.plusSeconds(45));
        assertTrue(wave.containsKey("reviewIds"));
        assertEquals(1,flow().rounds().getFirst().candidates());
        assertEquals("COMPLETED",flow().rounds().getFirst().job().status());
        desk.stop(id.toString());
        var history=(PickFlow.Flow)((Map<?,?>)desk.desk("rank",0,id.toString(),null).getData()).get("historyFlow");
        assertEquals(4,history.rounds().getFirst().job().tasks().getFirst().ingestedCount());
    }

    @Test void distributeTermsBeforeSpendingTheEntireBudgetOnOneDirection() {
        var signals=new ResearchPlan.Signals(null,null,null,null,null,null,null,null,FIT);
        var f=new ResearchPlan.Findings("调查","异议","报价","核对","PASS","PASS",List.of("tvätt"),null,signals);
        var directions=List.of("mesh","sock","shoe").stream().map(name->new ResearchPlan.Direction(name,
                "需求","依据","竞争","痛点","理由","直发",null,null,
                List.of(name+" bags",name+" cases",name+" covers"),true,"","","TRIAL_OK","核实",null,f)).toList();
        var plan=ResearchDispatch.decide(new ResearchPlan(directions),true,k->k.equals("term:sock bags"),5,false,true);
        assertEquals(List.of("mesh bags","sock cases","shoe bags","mesh cases","sock covers"),plan.terms());
        assertEquals(List.of("sock cases","sock covers"),plan.outcomes().get(1).terms());
        assertEquals(List.of("sock bags"),plan.skipped());
    }

    @Test void explicitListsRotateAndPreserveEachRoundsUnsentTerms() {
        var now=Instant.now();
        String list="旅行鞋袋、内衣袋、护照套、行李牌、束口袋、折叠衣架、洗衣网袋、袜子夹、被角绑带、衣架连接钩、裤脚贴、拉链头、理线带、线缆标签、耳机包、鼠标收纳袋";
        assertEquals(4,PickFlow.groups(list).size());
        assertEquals(1,PickFlow.groups("洗衣网袋，轻薄，无品牌，无电池，无液体，黑色").size());
        desk.start(new PickDesk.Start(UUID.randomUUID(),list,30));
        var start=desk.step(IDLE,now);
        for(int i=1;i<=3;i++) {
            var r=research((String)start.get("id"),"unused word "+i,null);
            assertEquals("OBSERVE",r.getStatus());
            start=desk.step(IDLE,now.plusSeconds(i*60L));
        }
        var result=flow();
        assertTrue(result.remainingGroups().isEmpty());
        assertEquals("鼠标收纳袋",result.rounds().getFirst().requested());
        assertEquals(4,result.rounds().size());
        assertTrue(result.rounds().getLast().directions().getFirst().reason().contains("待核实"));
        assertEquals("unused word 1",result.rounds().getLast().directions().getFirst().keywords().getFirst());
        assertTrue(result.rounds().getLast().terms().isEmpty());
        assertNull(result.rounds().getLast().job());
    }

    @Test void onlyConfirmedUnchangedStaleJobCanBeClosed() {
        var request=new com.rgt.dms.dto.AmazonKeywordBatchCreateRequest();
        request.setKeywords(List.of("old bags"));
        var id=(Long)jobs.create(request).get("id");
        jobs.claim();
        var job=batchJobs.findById(id).orElseThrow();
        assertThrows(IllegalArgumentException.class,()->desk.release(id,new PickDesk.Release(PickFlow.updated(job))));
        job.setClaimedAt(Instant.now().minusSeconds(1100));
        var stale=new PickDesk.Release(PickFlow.updated(job));
        assertTrue(PickFlow.stale(job));
        jobs.progress(id,report("now","old bags","RUNNING",2));
        assertThrows(IllegalArgumentException.class,()->desk.release(id,stale));
        job.setReportedAt(Instant.now().minusSeconds(950));
        desk.release(id,new PickDesk.Release(PickFlow.updated(job)));
        jobs.complete(id,new com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest());
        assertEquals("FAILED",jobs.get(id).get("status"));
    }

    @Autowired com.rgt.dms.service.ExtensionIngestService ingestion;
    @Autowired com.rgt.dms.service.CandidateSelectionService selection;

    private ExtensionIngestBatchRequest incoming(Long jobId,String word,String asin) {
        var item=new ExtensionIngestRequest();
        item.setPlatform(Platform.AMAZON);
        item.setPlatformProductId(asin);
        item.setProductUrl("https://www.amazon.com/dp/"+asin);
        item.setImageUrls(List.of("https://example.org/placeholder.jpg"));
        item.setTitle("Mesh wash bag");
        item.setPrice(new java.math.BigDecimal("14.95"));
        item.setAttrs(Map.of("keyword",word,"rating",4.2,"reviewCount",19));
        var batch=new ExtensionIngestBatchRequest();
        batch.setDispatch(new ExtensionIngestBatchRequest.Dispatch(jobId,"extension-1",word));
        batch.setItems(List.of(item));
        return batch;
    }

    private com.sun.net.httpserver.HttpServer photos;

    @org.junit.jupiter.api.AfterEach void closePhotos() {
        if(photos!=null) photos.stop(0);
    }

    private String testPhoto() throws Exception {
        photos=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        var out=new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(96,96,1),"PNG",out);
        photos.createContext("/sample.png",exchange->{
            exchange.sendResponseHeaders(200,out.size());
            try(var body=exchange.getResponseBody()) {out.writeTo(body);}
        });
        photos.start();
        return "http://127.0.0.1:"+photos.getAddress().getPort()+"/sample.png";
    }

    @Test void partialFailureStillDeliversVerifiedReceiptsToMatrixThenRanksOnlyReviewedItems() throws Exception {
        var id=UUID.randomUUID();
        desk.start(new PickDesk.Start(id,"洗衣袋",1));
        var now=Instant.now();
        var run=research((String)desk.step(IDLE,now).get("id"),"mesh wash bag",FIT);
        var job=run.getJobId();
        jobs.claim();
        // A manual collection during the same time window, even with a matching term, must not enter this run.
        seed(406).addSearchKeyword("mesh wash bag");
        var request=incoming(job,"mesh wash bag","B123456780");
        request.getItems().getFirst().setImageUrls(List.of(testPhoto()));
        ingestion.ingestBatch(request);
        ingestion.ingestBatch(request);
        var other=incoming(job,"mesh wash bag","B123456781");
        other.getItems().getFirst().setImageUrls(List.of());
        ingestion.ingestBatch(other);
        candidates.flush();
        var batch=flow().rounds().getFirst().job();
        assertEquals(2,batch.receipts());
        var rows=(Map<?,?>)desk.receipts(run.getId(),0).getData();
        assertEquals(2L,rows.get("total"));
        var result=new AmazonKeywordBatchCompleteRequest();
        result.setOk(false);
        result.setError("Later page failed");
        jobs.complete(job,result);
        var wave=desk.step(IDLE,now.plusSeconds(32));
        assertEquals(1,flow().rounds().getFirst().candidates());
        var ids=(List<?>)wave.get("reviewIds");
        assertEquals(1,ids.size());
        var candidate=(Long)ids.getFirst();
        var task=(String)wave.get("wave");
        var query=new CandidateSelectionMatrixRequest();
        query.setCandidateIds(List.of(candidate));
        var matrix=selection.createMatrix(query);
        try {
            assertFalse(matrix.getGroups().getFirst().getCells().getFirst().isMissingImage());
            assertTrue(matrix.getPrompt().contains("B123456780"));
            assertTrue(matrix.getPrompt().contains("14.95 USD"));
            assertTrue(matrix.getPrompt().contains("reviewCount 19"));
            assertFalse(matrix.getPrompt().contains("B123456781"));
            assertFalse(matrix.getPrompt().contains("B000000406"));
            assertTrue(java.nio.file.Files.size(selection.resolveFile(matrix.getBatchId(),"group-1.png"))>1000);
            var m=new PickDesk.Matrix(matrix.getBatchId(),"submitted",1);
            desk.step(new PickDesk.Pulse(task,"waiting",0,null,false,m),now.plusSeconds(43));
            assertEquals("submitted",campaigns.findById(id.toString()).orElseThrow().submission);
            var review=new CandidateSelectionApplyRequest();
            review.setBatchId(matrix.getBatchId());
            var row=new CandidateSelectionApplyRequest.Item();
            row.setId(candidate);row.setGrade("QUALIFIED");row.setNote("洗衣防缠绕，轻薄可折叠");
            review.setItems(List.of(row));
            assertEquals(1,selection.apply(review).getUpdated());
            assertTrue(desk.step(new PickDesk.Pulse(task,"completed",1,null,false),now.plusSeconds(65)).isEmpty());
            var list=(List<?>)desk.delivery(id.toString()).getData();
            assertEquals(1,list.size());
            var pick=(PickRanking.Row)list.getFirst();
            assertEquals("B123456780",pick.item().asin);
            assertEquals("mesh wash bag",pick.item().keyword);
            assertEquals(PickRanking.State.SAMPLE,pick.state());
            assertTrue(desk.rankedReady(id.toString()).getData().isEmpty());
        } finally {
            var dir=selection.resolveFile(matrix.getBatchId(),"group-1.png").getParent();
            for(String filename:List.of("matrix.json","group-1.png","group-1.svg"))
                java.nio.file.Files.deleteIfExists(dir.resolve(filename));
            java.nio.file.Files.deleteIfExists(dir);
        }
    }

    @Test void failedAfterDuplicatePageContinuesButUserStopDoesNot() {
        var id=UUID.randomUUID();
        var now=Instant.now();
        desk.start(new PickDesk.Start(id,"洗衣袋",30));
        var action=desk.step(IDLE,now);
        for(int i=1;i<=2;i++) {
            var term="mesh wash bag "+i;
            var job=research((String)action.get("id"),term,FIT).getJobId();
            jobs.claim();
            var running=new AmazonKeywordBatchRunningRequest();
            running.setTrackReceipts(true);
            running.setBatchId("batch-"+i);
            jobs.markRunning(job,running);
            var done=new AmazonKeywordBatchCompleteRequest();
            done.setOk(false);
            done.setProgress(report("batch-"+i,term,i==1?"FAILED":"CANCELLED",0));
            jobs.complete(job,done);
            action=desk.step(IDLE,now.plusSeconds(i*30L));
            if(i==1) assertNotNull(action.get("id"));
        }
        assertTrue(action.isEmpty());
        var campaign=campaigns.findById(id.toString()).orElseThrow();
        assertEquals(2,campaign.rounds);
        assertEquals(0,campaign.sent);
        assertEquals("STOPPED",campaign.phase);
    }

    @Test void wrongTermCannotBeUsedToAttachUnrelatedProducts() {
        var request=new AmazonKeywordBatchCreateRequest();
        request.setKeywords(List.of("wash bag"));
        var id=(Long)jobs.create(request).get("id");
        jobs.claim();
        assertThrows(IllegalArgumentException.class,()->ingestion.ingestBatch(incoming(id,"travel case","B123456780")));
    }
}
