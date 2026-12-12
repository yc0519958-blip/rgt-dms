package com.rgt.dms.research;

import com.rgt.dms.domain.entity.PickRecord;
import com.rgt.dms.research.PickScoring.*;
import com.rgt.dms.research.TradeController.Entry;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PickScoringTest {
    final LocalDate day=LocalDate.of(2026,12,13);
    final SelectionPlanner.Settings cfg=new SelectionPlanner.Settings(false,Set.of(1),"Asia/Shanghai","06:00",
            180,4,2,"",false,0,20,30,20);
    final ResearchPlan.Signals signals=new ResearchPlan.Signals("POPULAR","LOW","DISTINCT","PEAK","人气第 3 位","比较含运价","独立收纳","冬季通勤");
    final Market market=new Market("收纳袋","https://fyndiq.se/test",day.toString(),signals);
    Entry quote(double ship,double length){
        return new Entry(day,"B000000001","group",List.of(100d,30d,5d,80d,length,4d,3d,6000d,ship,200d,100d,2d));
    }
    Score score(Market evidence,Entry offer,Sales history){
        return PickScoring.score(evidence,offer,history,null,"",day,cfg);
    }
    @Test void neverRescaleUnknownAndRequireLocalEvidence(){
        var empty=score(null,null,new Sales());
        assertEquals(0,empty.points());
        assertEquals(100,empty.factors().stream().mapToInt(Factor::max).sum());
        assertEquals(2,empty.verify().size());
        assertFalse(empty.eligible());
        var quote=quote(12,10);
        for(var bad:List.of(new Market("","https://amazon.com/test",day.toString(),signals),
                new Market("",market.source(),day.minusDays(14).toString(),signals),
                new Market("",market.source(),day.plusDays(1).toString(),signals),
                new Market("",market.source(),day.toString(),null)))
            assertFalse(score(bad,quote,new Sales()).eligible());
        assertFalse(score(market,new Entry(day.minusDays(14),quote.asin(),"",quote.numbers()),new Sales()).eligible());
        assertTrue(score(market,quote,new Sales()).eligible());
    }
    @Test void packageAndEconomicsGatesAreIndependentOfScore(){
        assertTrue(score(market,quote(30,60),new Sales()).eligible());
        assertFalse(score(market,quote(30.01,60),new Sales()).eligible());
        assertFalse(score(market,quote(10,60.1),new Sales()).eligible());
        var bulky=new Entry(day,"B000000001","",List.of(100d,30d,5d,80d,40d,30d,10d,6000d,10d,200d,100d,2d));
        var result=score(market,bulky,new Sales());
        assertEquals(2000,result.cost().grams());
        assertEquals(46,result.cost().freight());
        assertEquals(2,result.hold().size());
        var season=new ResearchPlan.Signals("REVIEWS","LOW","USEFUL","OFF","当地 6 条评价","报价","用途","已错过交付");
        assertFalse(score(new Market("",market.source(),market.day(),season),quote(5,20),new Sales()).eligible());
    }
    @Test void salesAreWeightedByVisitsAndNeverInventedForNewItems(){
        var sales=new Sales();
        for(int i=0;i<3;i++) sales.add(new Entry(day.minusDays(i),"B000000001","g",
                List.of(100d,40d,2d,2d,0d,10d)));
        var proven=score(null,quote(10,10),sales);
        assertTrue(proven.eligible());
        assertEquals(25,proven.factors().get(0).points());
        assertEquals(10,proven.factors().get(4).points());
        var related=PickScoring.score(null,quote(10,10),new Sales(),sales,"g",day,cfg);
        assertEquals(3,related.factors().get(4).points());
        assertFalse(related.eligible());
        sales.refunds=2;
        assertFalse(score(market,quote(2,20),sales).eligible());
        sales.refunds=0;
        sales.profit=-1;
        assertFalse(score(market,quote(2,20),sales).eligible());
    }
    static PickRecord product(int n){
        var p=new PickRecord();p.asin="B%09d".formatted(n);p.candidateId=(long)n;return p;
    }
    @Test void bestSixHundredComeFromTheWholePoolNotArrivalOrder(){
        var pool=new ArrayList<PickRecord>();
        var scores=new HashMap<String,Score>();var live=new HashSet<Long>();
        for(int i=1;i<=1200;i++) {
            var p=product(i);pool.add(p);live.add(p.candidateId);
            scores.put(p.asin,score(market,quote(i<=600?29:10,20),new Sales()));
        }
        var board=PickRanking.order(pool,scores,600,live,Set.of(),new HashMap<>(),new PickRanking.VisualIndex());
        assertEquals(600,board.ready().size());
        assertEquals(600,board.counts().get(PickRanking.State.RESERVE));
        assertTrue(board.ready().stream().allMatch(n->n>600));
        Collections.reverse(pool);
        assertEquals(board.ready(),PickRanking.order(pool,scores,600,live,Set.of(),new HashMap<>(),new PickRanking.VisualIndex()).ready());
    }
    @Test void sameGroupAndSimilarPhotoCannotFillTarget(){
        var pool=List.of(product(1),product(2),product(3),product(4),product(5));
        var scores=new HashMap<String,Score>();
        for(var p:pool) scores.put(p.asin,PickScoring.score(market,quote(12,10),new Sales(),null,p.candidateId<=2?"family":"",day,cfg));
        pool.get(0).pictureHash=0x5a5957a4341298abL;
        pool.get(2).pictureHash=pool.get(0).pictureHash^0x10101L;
        var board=PickRanking.order(pool,scores,5,Set.of(1L,2L,3L,4L,5L),Set.of(pool.get(3).asin),new HashMap<>(),new PickRanking.VisualIndex());
        assertEquals(List.of(1L,5L),board.ready());
        assertEquals(1,board.counts().get(PickRanking.State.VERIFY));
        assertEquals(2,board.counts().get(PickRanking.State.HOLD));
    }
}
