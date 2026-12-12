package com.rgt.dms.research;

import java.net.URI;
import java.time.LocalDate;
import java.util.*;

/** Evidence is a market signal. A listing's rank alone is not a conversion metric. */
public record ResearchPlan(List<Direction> directions) {
    /** Product-level screening, never an authorization for a merchant to ship from China. */
    public record Direct(String product, String productBasis, String parcel, String parcelBasis) {
        boolean excluded(){return "EXCLUDE".equals(product) || "EXCLUDE".equals(parcel);}
        boolean supported(){
            return "FIT".equals(product) && "FIT".equals(parcel)
                    && productBasis!=null && !productBasis.isBlank() && parcelBasis!=null && !parcelBasis.isBlank();
        }
    }
    public record Signals(String demand, String rivalry, String utility, String season,
                          String demandBasis, String rivalryBasis, String utilityBasis, String seasonBasis, Direct direct) {
        public Signals(String demand,String rivalry,String utility,String season,String demandBasis,String rivalryBasis,
                       String utilityBasis,String seasonBasis) {
            this(demand,rivalry,utility,season,demandBasis,rivalryBasis,utilityBasis,seasonBasis,null);
        }
    }

    public record Findings(String assignment, String objection, String economics, String nextAction,
                           String economicsVerdict, String shippingVerdict, List<String> localKeywords, String usSourceUrl, Signals signals) {
        public Findings(String assignment,String objection,String economics,String nextAction,
                        String economicsVerdict,String shippingVerdict,List<String> localKeywords,String usSourceUrl) {
            this(assignment,objection,economics,nextAction,economicsVerdict,shippingVerdict,localKeywords,usSourceUrl,null);
        }
    }

    public record Direction(String name, String need, String demand, String competition,
                            String painPoint, String differentiation, String shipping,
                            String sourceUrl, String observedOn, List<String> keywords, boolean trial,
                            String communityUrl, String communityInsight, String platformStatus,
                            String platformReason, String policyUrl, Findings findings) {
        Direct direct(){return findings==null || findings.signals==null?null:findings.signals.direct;}
        Direction reviewed(boolean eligible, String check, Set<String> sources, String policy) {
            boolean excluded = direct()!=null && direct().excluded() || "EXCLUDE".equals(platformStatus) || findings != null &&
                    ("EXCLUDE".equals(findings.shippingVerdict) || "EXCLUDE".equals(findings.economicsVerdict));
            String verdict = excluded ? "EXCLUDE" : check.isEmpty() ? platformStatus : "REVIEW";
            return new Direction(name, need, demand, competition, painPoint, differentiation, shipping,
                    cited(sourceUrl, sources), observedOn, keywords, eligible && !excluded, cited(communityUrl, sources),
                    communityInsight, verdict,
                    check.isEmpty() ? platformReason : check, policy,
                    findings == null ? null : new Findings(findings.assignment, findings.objection, findings.economics,
                            findings.nextAction, findings.economicsVerdict, findings.shippingVerdict, findings.localKeywords, cited(findings.usSourceUrl, sources), findings.signals));
        }
    }

    private static String cited(String url, Set<String> sources) {
        return url != null && safeUrl(url) && sources.contains(url) ? url : "";
    }

    static String officialPolicy(String url, Set<String> sources, boolean fyndiq) {
        if (cited(url, sources).isEmpty()) return "";
        URI uri = URI.create(url);
        var hosts = fyndiq ? Set.of("fyndiq.se", "support.fyndiq.se", "www.fyndiq.se", "merchant.fyndiq.se")
                : Set.of("sell.amazon.com", "sellercentral.amazon.com");
        boolean official = hosts.contains(uri.getHost().toLowerCase(Locale.ROOT));
        return official && uri.getPath().length() > 1 ? url : "";
    }

    /** An unsupported recommendation may be displayed but must never create a collection job. */
    ResearchPlan reviewWebReply(Set<String> sources, LocalDate today, ResearchMode mode) {
        return reviewWebReply(sources,today,mode,false);
    }
    ResearchPlan reviewWebReply(Set<String> sources, LocalDate today, ResearchMode mode, boolean chinaFirst) {
        if (directions == null || directions.isEmpty() || directions.size() > 10)
            throw new IllegalArgumentException("方案需要一至十个方向");
        var reviewed = new ArrayList<Direction>();
        for (var d : directions) {
            if (d == null) throw new IllegalArgumentException("方向为空");
            boolean fyndiq = mode != null && mode.targetsFyndiq();
            var policy = officialPolicy(d.policyUrl, sources, fyndiq);
            boolean eligible = d.trial && "TRIAL_OK".equals(d.platformStatus)
                    && d.platformReason != null && !d.platformReason.isBlank() && !policy.isEmpty();
            String check = d.trial && !eligible && "TRIAL_OK".equals(d.platformStatus)
                    ? "未能核对目标市场的适用官方规则和审核说明，已转为观察。" : "";
            if(d.direct()!=null && d.direct().excluded()) {
                reviewed.add(d.reviewed(false,"平台品类或包裹条件不适合中国直发，排除该方向。",sources,policy));
                continue;
            }
            if(chinaFirst && eligible && (d.direct()==null || !d.direct().supported())) {
                eligible=false;
                check="平台品类或中国直发包裹依据不足，仅作观察。";
            }
            if (eligible && mode != null) {
                var f = d.findings;
                if (f == null || Arrays.asList(f.assignment, f.objection, f.economics, f.nextAction).stream()
                        .anyMatch(s -> s == null || s.isBlank())) {
                    check = "缺少调查任务、反对依据、成本判断或行动结论。";
                } else if (!"PASS".equals(f.economicsVerdict) || !"PASS".equals(f.shippingVerdict)) {
                    check = "运营或物流尚未确认成本、包装及交期，不能派单。";
                } else if (fyndiq && (cited(d.sourceUrl, sources).isEmpty() ||
                        !Set.of("fyndiq.se", "www.fyndiq.se", "merchant.fyndiq.se").contains(
                                URI.create(d.sourceUrl).getHost().toLowerCase(Locale.ROOT)) || URI.create(d.sourceUrl).getPath().length() < 2 ||
                        Objects.equals(d.sourceUrl, policy) || f.localKeywords == null ||
                        f.localKeywords.stream().noneMatch(s -> s != null && !s.isBlank()))) {
                    check = "缺少 Fyndiq 瑞典站市场依据或瑞典语核查词，待补证。";
                } else if (mode == ResearchMode.US_TO_FYNDIQ && (cited(f.usSourceUrl, sources).isEmpty() ||
                        Objects.equals(f.usSourceUrl, d.sourceUrl) || Objects.equals(f.usSourceUrl, d.communityUrl))) {
                    check = "缺少独立的美国趋势来源，待补证。";
                }
                eligible = check.isEmpty();
            }
            if (eligible) {
                try {
                    new ResearchPlan(List.of(d)).trialKeywords(sources, today);
                } catch (IllegalArgumentException | java.time.DateTimeException e) {
                    eligible = false;
                    check = "市场来源、日期或搜索词未通过校验，已转为观察。";
                }
            }
            reviewed.add(d.reviewed(eligible, check, sources, policy));
        }
        var result = new ResearchPlan(List.copyOf(reviewed));
        result.trialKeywords(sources, today);
        return result;
    }

    public List<String> trialKeywords(Set<String> consulted, LocalDate today) {
        if (directions == null || directions.isEmpty() || directions.size() > 10)
            throw new IllegalArgumentException("方案需要一至十个方向");
        var words = new LinkedHashSet<String>();
        for (var d : directions) {
            if (d == null) throw new IllegalArgumentException("方向为空");
            for (var field : Arrays.asList(d.name, d.need, d.demand, d.competition, d.painPoint, d.differentiation, d.shipping))
                if (field == null || field.isBlank() || field.length() > 1200) throw new IllegalArgumentException("方案字段不完整");
            if (d.communityUrl != null && !d.communityUrl.isBlank() &&
                    (!safeUrl(d.communityUrl) || !consulted.contains(d.communityUrl)))
                throw new IllegalArgumentException("社区出处未核实");
            if (d.name.length() > 150) throw new IllegalArgumentException("方向名称过长");
            if (d.sourceUrl != null && !d.sourceUrl.isBlank() &&
                    (!safeUrl(d.sourceUrl) || !consulted.contains(d.sourceUrl)))
                throw new IllegalArgumentException("市场出处未核实");
            if (!d.trial) continue;
            if (d.sourceUrl == null || d.sourceUrl.equals(d.communityUrl)) throw new IllegalArgumentException("缺少独立市场依据");
            if (!consulted.contains(d.sourceUrl) || !safeUrl(d.sourceUrl))
                throw new IllegalArgumentException("试采方向缺少本次检索来源");
            if (d.observedOn == null) throw new IllegalArgumentException("试采方向缺少观察日期");
            LocalDate observed = LocalDate.parse(d.observedOn);
            if (observed.isAfter(today) || observed.isBefore(today.minusDays(14)))
                throw new IllegalArgumentException("试采方向证据日期不在最近14天");
            if (d.keywords == null || d.keywords.isEmpty() || d.keywords.size() > 10)
                throw new IllegalArgumentException("每方向需要一至十个搜索词");
            for (String word : d.keywords) {
                if (word == null || !word.matches("[A-Za-z0-9][A-Za-z0-9 '&/-]{1,99}"))
                    throw new IllegalArgumentException("搜索词应为英文商品短语");
                words.add(word.strip().replaceAll(" +", " ").toLowerCase(Locale.ROOT));
            }
        }
        return List.copyOf(words);
    }

    static boolean safeUrl(String value) {
        try {
            URI uri = URI.create(value);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null;
        } catch (RuntimeException e) { return false; }
    }
}
