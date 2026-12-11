package com.rgt.dms.research;

import java.net.URI;
import java.time.LocalDate;
import java.util.*;

/** Evidence is a market signal. A listing's rank alone is not a conversion metric. */
public record ResearchPlan(List<Direction> directions) {
    public record Direction(String name, String need, String demand, String competition,
                            String painPoint, String differentiation, String shipping,
                            String sourceUrl, String observedOn, List<String> keywords, boolean trial,
                            String communityUrl, String communityInsight) {}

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
