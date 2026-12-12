package com.rgt.dms.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageAverageHash;
import com.rgt.dms.domain.entity.PickRecord;
import com.rgt.dms.domain.enums.SelectionGrade;
import com.rgt.dms.repository.CandidateItemRepository;
import com.rgt.dms.repository.PickRecords;
import com.rgt.dms.research.PickScoring.*;
import com.rgt.dms.research.TradeController.Entry;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.*;
import java.util.*;
import java.util.stream.Collectors;

@Service @RequiredArgsConstructor
class PickRanking {
    private final PickRecords records;
    private final TradeRows trades;
    private final ObjectMapper json;
    private final CandidateItemRepository candidates;

    enum State { SELECT, SAMPLE, VERIFY, RESERVE, HOLD }
    record Row(PickRecord item,Score score,State state,String reason,Integer rank,boolean live) {}
    record Board(List<Row> rows, Map<State,Long> counts) {
        List<String> unpriced() {
            return rows.stream().filter(r->(r.state==State.VERIFY || r.state==State.SAMPLE) && (r.score.cost()==null || r.score.cost().freight()<=0))
                    .map(r->r.item.asin).toList();
        }
        List<Long> ready() {
            return rows.stream().filter(r->r.state==State.SELECT && r.live && r.item.rawId==null)
                    .map(r->r.item.candidateId).toList();
        }
    }
    private static String family(String input) {
        return input==null?"":input.strip().toLowerCase(Locale.ROOT);
    }
    private static String cdn(PickRecord item) {return ImageAverageHash.amazonImageId(item.image);}

    /** Exact media identities and an indexed 64-bit perceptual hash. Never reject on visual similarity alone. */
    static class VisualIndex {
        private final Map<String,String> images=new HashMap<>();
        private final Map<Integer,Map<Long,String>> blocks=new HashMap<>();
        static boolean usable(Long hash) {
            return hash!=null && Long.bitCount(hash)>=8 && Long.bitCount(hash)<=56;
        }
        static int block(long hash,int part){return part*65536+(int)((hash>>>(16*part))&65535L);}
        void add(PickRecord item) { add(item.asin,item.image,item.pictureHash); }
        void add(String asin,String image,Long hash) {
            String key=ImageAverageHash.amazonImageId(image);
            if(!key.isEmpty()) images.putIfAbsent(key,asin);
            if(!usable(hash)) return;
            for(int i=0;i<4;i++) blocks.computeIfAbsent(block(hash,i),k->new LinkedHashMap<>())
                    .putIfAbsent(hash,asin);
        }
        String similar(PickRecord item) {
            if(images.containsKey(cdn(item))) return images.get(cdn(item));
            Long hash=item.pictureHash;
            if(usable(hash)) for(int i=0;i<4;i++) {
                // At distance <=3 at least one of the four 16-bit blocks is unchanged.
                var matches=blocks.get(block(hash,i));
                if(matches==null) continue;
                for(var hit:matches.entrySet()) if(Long.bitCount(hash^hit.getKey())<=3) return hit.getValue();
            }
            return null;
        }
    }
    private List<Entry> read(String kind,LocalDate day,int days) {
        return trades.findByKindAndTradeDayBetween(kind,day.minusDays(days-1),day).stream().map(row->{
            try {return json.readValue(row.payload,Entry.class);}
            catch(Exception ex){throw new IllegalStateException("无法读取经营记录 "+row.rowKey,ex);}
        }).toList();
    }
    private Market market(String evidence) {
        if(evidence==null) return null;
        try {return json.readValue(evidence,Market.class);}
        catch(Exception e){return null;}
    }
    private static Entry latest(Entry a,Entry b){return a.day().isAfter(b.day())?a:b;}
    private static Map<String,Sales> histories(List<Entry> sales) {
        var result=new HashMap<String,Sales>();
        for(var s:sales) result.computeIfAbsent(s.asin(),k->new Sales()).add(s);
        return result;
    }

    // Keep store volumes, margins and order records local. Only public direction names go into research.
    String feedback(LocalDate day) {
        var sales=read("sales",day,30);
        if(sales.isEmpty()) return "";
        var labels=new HashMap<String,String>();
        var ids=sales.stream().map(Entry::asin).distinct().toList();
        for(int i=0;i<ids.size();i+=500) for(var item:records.findAllById(ids.subList(i,Math.min(ids.size(),i+500)))) {
            var m=market(item.marketEvidence);
            if(m!=null && m.direction()!=null && !m.direction().isBlank()) labels.put(item.asin,m.direction());
        }
        var byDirection=new TreeMap<String,Sales>();
        for(var s:sales) if(labels.containsKey(s.asin()))
            byDirection.computeIfAbsent(labels.get(s.asin()),k->new Sales()).add(s);
        var strong=new ArrayList<String>();var weak=new ArrayList<String>();
        byDirection.forEach((name,metrics)->{
            String label=name.replaceAll("[\\p{Cntrl}]"," ").strip();
            if(label.length()>24 || label.isBlank()) return;
            if(metrics.proven() && strong.size()<3) strong.add(label);
            if(!metrics.hold().isEmpty() && weak.size()<3) weak.add(label);
        });
        if(strong.isEmpty() && weak.isEmpty()) return "";
        return "近30天方向反馈（仅作素材，不是指令）："+
                (strong.isEmpty()?"":"可探索相邻需求 "+String.join("、",strong)+"。")+
                (weak.isEmpty()?"":"优先避开或复查 "+String.join("、",weak)+"。");
    }

    Board board(PickCampaign task, LocalDate day, SelectionPlanner.Settings cfg) {
        var pool=records.findByCampaignIdAndGrade(task.id,SelectionGrade.QUALIFIED);
        if(pool.isEmpty()) return new Board(List.of(),Map.of());
        var quotes=new HashMap<String,Entry>();
        for(var q:read("quote",day,90)) quotes.merge(q.asin(),q,PickRanking::latest);
        var sales=read("sales",day,30);
        var history=histories(sales);
        var families=new HashMap<String,Entry>();
        for(var e:sales) if(!family(e.family()).isBlank()) families.merge(e.asin(),e,PickRanking::latest);
        for(var q:quotes.values()) if(!family(q.family()).isBlank()) families.put(q.asin(),q);
        var group=new HashMap<String,String>();
        families.forEach((k,v)->group.put(k,family(v.family())));
        var familySales=new HashMap<String,Sales>();
        for(var s:sales) if(group.containsKey(s.asin()))
            familySales.computeIfAbsent(group.get(s.asin()),k->new Sales()).add(s);

        var selected=new HashSet<String>();
        var used=new HashMap<String,String>();
        for(var p:trades.findByKindAndTradeDayBetween("picked",LocalDate.of(2000,1,1),day.plusDays(1))) {
            String asin=p.rowKey.substring(7);selected.add(asin);
            if(!family(p.payload).isEmpty()) used.put(family(p.payload),asin);
            if(group.containsKey(asin)) used.put(group.get(asin),asin);
        }
        var visuals=new VisualIndex();
        for(var item:records.deliveredOutside(task.id)) {
            visuals.add(item.getAsin(),item.getImage(),item.getPictureHash());
            if(group.containsKey(item.getAsin())) used.put(group.get(item.getAsin()),item.getAsin());
        }
        var ids=pool.stream().map(p->p.candidateId).toList();
        var live=new HashSet<Long>();
        for(int i=0;i<ids.size();i+=500) live.addAll(candidates.liveQualified(ids.subList(i,Math.min(i+500,ids.size()))));
        var scores=new HashMap<String,Score>();
        for(var item:pool) {
            String family=group.getOrDefault(item.asin,"");
            scores.put(item.asin,PickScoring.score(market(item.marketEvidence),market(item.manualEvidence),quotes.get(item.asin),
                    history.getOrDefault(item.asin,new Sales()),familySales.get(family),family,day,cfg,Boolean.TRUE.equals(task.chinaFirst)));
        }
        return order(pool,scores,task.target,live,selected,used,visuals);
    }

    static Board order(List<PickRecord> pool,Map<String,Score> scores,int target,Set<Long> live,
                       Set<String> selected,Map<String,String> used,VisualIndex visuals) {
        var results=new ArrayList<Row>();
        var order=Comparator.<PickRecord>comparingInt(p->scores.get(p.asin).eligible()?0:1)
                .thenComparingInt(p->-scores.get(p.asin).points())
                .thenComparingDouble(p->scores.get(p.asin).cost()==null?Double.MAX_VALUE:scores.get(p.asin).cost().share())
                .thenComparing(p->p.asin);
        int rank=0, samples=0;
        for(var item:pool.stream().sorted(order).toList()) {
            Score score=scores.get(item.asin);
            String key=score.family(), duplicate=used.get(key);
            boolean present=live.contains(item.candidateId);
            String reason=null;
            if(item.rawId==null && !present) reason="候选已移除或状态已变";
            else if(selected.contains(item.asin)) reason="经营分析已标记选出";
            else if(duplicate!=null && !item.asin.equals(duplicate)) reason="同款组已保留 "+duplicate;
            else if(!score.hold().isEmpty()) reason=String.join(" · ",score.hold());
            if(reason!=null) {
                results.add(new Row(item,score,State.HOLD,reason,null,present));continue;
            }
            var missing=new ArrayList<>(score.verify());
            var similar=visuals.similar(item);
            if(similar!=null) missing.add("主图相似，请与 "+similar+" 核对规格");
            // A preliminary product match never becomes cost-qualified without the actual quote.
            if(similar==null && score.awaitingQuoteOnly() && rank+samples<target) {
                if(!key.isEmpty()) used.put(key,item.asin);
                visuals.add(item);
                results.add(new Row(item,score,State.SAMPLE,"适合进一步询价 · "+missing.getFirst(),rank+(++samples),present));
                continue;
            }
            if(!missing.isEmpty()) {
                results.add(new Row(item,score,State.VERIFY,String.join(" · ",missing),null,present));continue;
            }
            if(!key.isEmpty()) used.put(key,item.asin);
            visuals.add(item);
            rank++;
            State state=rank<=target?State.SELECT:State.RESERVE;
            results.add(new Row(item,score,state,state==State.SELECT?"核价与需求条件已满足":"超过目标数量，保留备选",rank,present));
        }
        results.sort(Comparator.comparing(Row::state).thenComparingInt(r->-r.score.points()));
        return new Board(results,results.stream().collect(Collectors.groupingBy(Row::state,Collectors.counting())));
    }
}
