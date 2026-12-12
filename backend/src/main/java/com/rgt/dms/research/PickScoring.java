package com.rgt.dms.research;

import java.net.URI;
import java.time.LocalDate;
import java.util.*;
import com.rgt.dms.research.TradeController.Entry;

/** Only points supported by observations count. Missing factors never inflate the denominator. */
final class PickScoring {
    private PickScoring() {}

    record Market(String direction,String source,String day,ResearchPlan.Signals signals,String policy,String researchId) {
        Market(String direction,String source,String day,ResearchPlan.Signals signals){
            this(direction,source,day,signals,null,null);
        }
        static Market from(ResearchPlan.Direction d,String researchId) {
            return new Market(d.name(),d.sourceUrl(),d.observedOn(),d.findings()==null?null:d.findings().signals(),d.policyUrl(),researchId);
        }
        boolean hasPolicy() {
            return !Objects.equals(source,policy) && ResearchPlan.officialPolicy(policy,
                    policy==null?Set.of():Set.of(policy),true).length()>0;
        }
        boolean recent(LocalDate asOf) {
            try {
                if(!ResearchPlan.safeUrl(source)) return false;
                var url=URI.create(source);
                var date=LocalDate.parse(day);
                return Set.of("fyndiq.se","www.fyndiq.se","merchant.fyndiq.se").contains(url.getHost().toLowerCase(Locale.ROOT))
                        && url.getPath().length()>1 && !date.isAfter(asOf) && !date.isBefore(asOf.minusDays(13));
            } catch(RuntimeException malformed) { return false; }
        }
    }
    record Cost(double grams,double freight,double share,double profit,double margin,double longest) {
        static Cost calculate(List<Double> n) {
            double volume=Math.ceil(n.get(4)*n.get(5)*n.get(6)*1000/n.get(7)-1e-8);
            double grams=Math.max(n.get(3),volume);
            double freight=n.get(8)+Math.ceil(Math.max(0,grams-n.get(9))/n.get(10))*n.get(11);
            double profit=n.get(0)-n.get(1)-n.get(2)-freight;
            return new Cost(grams,freight,freight/n.get(0),profit,profit/n.get(0),
                    Math.max(n.get(4),Math.max(n.get(5),n.get(6))));
        }
    }
    static final class Sales {
        final Set<LocalDate> days=new HashSet<>();
        double impressions,visits,converted,orders,refunds,profit;
        void add(Entry row) {
            var n=row.numbers();
            days.add(row.day());
            impressions+=n.get(0); visits+=n.get(1); converted+=n.get(2);
            orders+=n.get(3); refunds+=n.get(4); profit+=n.get(5);
        }
        boolean proven(){return days.size()>=3 && visits>=100 && orders>=3 && profit>0 && hold().isEmpty();}
        String hold(){
            if(profit<0) return "近30天实际亏损";
            if(orders>0 && refunds/orders>=0.2) return "退款率达到20%";
            if(visits>=100 && converted==0) return "至少100次访问无成交";
            if(impressions>=500 && visits==0) return "至少500次曝光无访问";
            return "";
        }
    }
    record Fit(String direction,String productBasis,String parcelBasis,String policy) {}
    record Factor(String label,int points,int max,String basis){}
    record Score(int points,List<Factor> factors,List<String> hold,List<String> verify,Cost cost,
                 String source,String observedOn,String family,String manualSource,String manualDay,Fit fit,String researchId) {
        boolean awaitingQuoteOnly(){
            return fit!=null && hold.isEmpty() && verify.size()==1 && (cost==null || cost.freight()<=0)
                    && Set.of("待核价","更新14天内报价","复核实际运费").contains(verify.getFirst());
        }
        boolean eligible(){return hold.isEmpty() && verify.isEmpty();}
    }
    private static int basis(String kind,String proof,Map<String,Integer> values) {
        return kind==null || proof==null || proof.isBlank() ? 0 : values.getOrDefault(kind,0);
    }
    private static String fmt(String format,Object... args) {return String.format(Locale.ROOT,format,args);}
    private static String detail(int points,String text) {return points==0?"缺少可核对依据":text;}
    static Score score(Market market,Entry quote,Sales sales,Sales related,String family,LocalDate today,
                       SelectionPlanner.Settings cfg) {
        return score(market,null,quote,sales,related,family,today,cfg,false);
    }
    static Score score(Market market,Market manual,Entry quote,Sales sales,Sales related,String family,
                       LocalDate today,SelectionPlanner.Settings cfg,boolean chinaFirst) {
        var hold=new ArrayList<String>();
        var verify=new ArrayList<String>();
        var parts=new ArrayList<Factor>();
        var recent=market!=null && market.recent(today);
        var s=recent?market.signals():null;
        Fit fit=null;
        if(chinaFirst) {
            var direct=s==null?null:s.direct();
            if(direct!=null && direct.excluded()) hold.add("平台品类或中国直发条件不符");
            else if(direct==null || !direct.supported()) verify.add("需核对品类限制及中国直发包裹条件");
            else if(!market.hasPolicy()) verify.add("缺少适用的 Fyndiq 官方品类依据");
            else fit=new Fit(market.direction(),direct.productBasis(),direct.parcelBasis(),market.policy());
        }
        boolean userSource=manual!=null && manual.recent(today);
        var demandEvidence=userSource?manual.signals():s;
        int demand=demandEvidence==null?0:basis(demandEvidence.demand(),demandEvidence.demandBasis(),Map.of("POPULAR",18,"REVIEWS",12));
        if(demand>0 && !demandEvidence.demandBasis().matches("(?s).*[1-9].*")) demand=0;
        String demandNote=demand>0?demandEvidence.demandBasis():"无近期瑞典人气或同款评价依据";
        if(sales.orders>sales.refunds) {
            demand=sales.orders-sales.refunds>=3?25:20;
            demandNote=fmt("近30天本款订单 %.0f，退款 %.0f",sales.orders,sales.refunds);
        }
        if(demand==0) verify.add("补瑞典需求依据");
        parts.add(new Factor("瑞典需求",demand,25,demandNote));
        Cost cost=null;
        int freight=0,profit=0;
        String shippingNote="待补完整报价",profitNote=shippingNote;
        if(quote==null || quote.day().isAfter(today) || quote.day().isBefore(today.minusDays(13))) {
            verify.add(quote==null?"待核价":"更新14天内报价");
        } else {
            cost=Cost.calculate(quote.numbers());
            if(cost.longest()>60) hold.add("包装最长边超过60厘米");
            if(cost.freight()<=0) verify.add("复核实际运费");
            else {
                if(cost.share()*100>cfg.freightPct()+1e-8) hold.add("运费占比超过"+cfg.freightPct()+"%");
                if(cost.profit()<=0 || cost.margin()*100+1e-8<cfg.marginPct()) hold.add("贡献非正或低于"+cfg.marginPct()+"%");
                freight=(int)Math.round(25*Math.max(0,1-cost.share()));
                profit=(int)Math.round(15*Math.clamp(cost.margin()/0.4,0,1));
                shippingNote=fmt("计费 %.0f g · 运费 ¥%.2f，占净收入 %.1f%%",cost.grams(),cost.freight(),cost.share()*100);
                profitNote=fmt("预计每单贡献 ¥%.2f，贡献率 %.1f%%",cost.profit(),cost.margin()*100);
            }
        }
        parts.add(new Factor("直发运费",freight,25,shippingNote));
        parts.add(new Factor("预计贡献",profit,15,profitNote));
        int competition=s==null?0:basis(s.rivalry(),s.rivalryBasis(),Map.of("LOW",10,"MEDIUM",6,"HIGH",1));
        parts.add(new Factor("当地竞争",competition,10,detail(competition,s==null?null:s.rivalryBasis())));
        int conversion=0;
        String history="暂无本款经营数据";
        if(!sales.days.isEmpty()) {
            if(!sales.hold().isEmpty()) hold.add(sales.hold());
            else if(sales.proven()) conversion=5+(int)Math.round(5*Math.min(1,sales.converted/sales.visits/0.05));
            else if(sales.orders>0 && sales.profit>0) conversion=2;
            history=fmt("本款 %d 天 · %.0f 次访问 · %.0f 个订单 · ",sales.days.size(),sales.visits,sales.orders)
                    +(sales.visits>0?fmt("成交转化 %.2f%%",sales.converted/sales.visits*100):"无转化分母");
        } else if(related!=null && related.proven()) {
            conversion=3;
            history="同款组近30天有稳定正贡献，本款尚无成交记录";
        } else if(related!=null && !related.hold().isEmpty()) {
            history="同款组"+related.hold();
            verify.add(history+"，需复盘");
        }
        parts.add(new Factor("历史转化",conversion,10,history));
        int utility=s==null?0:basis(s.utility(),s.utilityBasis(),Map.of("DISTINCT",10,"USEFUL",6));
        parts.add(new Factor("实用性",utility,10,detail(utility,s==null?null:s.utilityBasis())));
        int season=s==null?0:basis(s.season(),s.seasonBasis(),Map.of("PEAK",5,"STABLE",3,"OFF",-1));
        if(season<0) hold.add("预计错过需求窗口");
        parts.add(new Factor("未来60天",Math.max(0,season),5,detail(season,s==null?null:s.seasonBasis())));
        return new Score(parts.stream().mapToInt(Factor::points).sum(),parts,hold,verify,cost,
                recent?market.source():null,recent?market.day():null,family,
                userSource?manual.source():null,userSource?manual.day():null,fit,market==null?null:market.researchId());
    }
}
