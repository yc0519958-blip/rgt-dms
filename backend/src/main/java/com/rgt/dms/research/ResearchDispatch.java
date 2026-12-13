package com.rgt.dms.research;

import java.text.Normalizer;
import java.util.*;
import java.util.function.Predicate;

/** The saved dispatch decision follows the order of directions in the research plan. */
public record ResearchDispatch(List<String> terms, List<String> skipped, List<Outcome> outcomes) {
    public record Outcome(String status, List<String> terms) {}

    private static boolean eligibleSample(ResearchPlan.Direction d) {
        if (!"REVIEW".equals(d.platformStatus()) || d.policyUrl()==null || d.policyUrl().isBlank()
                || d.findings()==null || d.keywords()==null || d.keywords().isEmpty() || d.keywords().size()>10
                || !("REVIEW".equals(d.findings().shippingVerdict()) || "PASS".equals(d.findings().shippingVerdict()))
                || !("REVIEW".equals(d.findings().economicsVerdict()) || "PASS".equals(d.findings().economicsVerdict()))
                || d.findings().localKeywords()==null || d.findings().localKeywords().isEmpty()
                || d.sourceUrl()==null || d.sourceUrl().equals(d.policyUrl())
                || !d.sourceUrl().matches("https://(www[.])?fyndiq[.]se/.+")
                || d.keywords().stream().anyMatch(w -> w==null || !w.matches("[A-Za-z0-9][A-Za-z0-9 '&/-]{1,99}"))) return false;
        try {
            var date=java.time.LocalDate.parse(d.observedOn());
            var today=java.time.LocalDate.now(java.time.ZoneOffset.UTC);
            return !date.isAfter(today) && !date.isBefore(today.minusDays(14));
        } catch (RuntimeException ex) { return false; }
    }

    static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).strip()
                .toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
    }

    public static ResearchDispatch decide(ResearchPlan plan, boolean revisit, Predicate<String> used) {
        return decide(plan, revisit, used, Integer.MAX_VALUE, false);
    }

    static ResearchDispatch decide(ResearchPlan plan, boolean revisit, Predicate<String> used,
                                   int budget, boolean allowSample) {
        return decide(plan,revisit,used,budget,allowSample,false);
    }

    static ResearchDispatch decide(ResearchPlan plan, boolean revisit, Predicate<String> used,
                                   int budget, boolean allowSample, boolean chinaFirst) {
        var terms = new LinkedHashSet<String>();
        var skipped = new LinkedHashSet<String>();
        var usedDirections = new HashSet<String>();
        var outcomes = new ArrayList<Outcome>();
        var remaining = new LinkedHashMap<Integer,Iterator<String>>();
        for (var direction : plan.directions()) {
            if(chinaFirst && (direction.direct()==null || !direction.direct().supported())) {
                outcomes.add(new Outcome("EXCLUDE".equals(direction.platformStatus()) ? "EXCLUDE" : "OBSERVE", List.of()));
                continue;
            }
            boolean sample = allowSample && !direction.trial() && eligibleSample(direction);
            if (!direction.trial() && !sample) {
                outcomes.add(new Outcome("EXCLUDE".equals(direction.platformStatus()) ? "EXCLUDE" : "OBSERVE", List.of()));
                continue;
            }
            String key = "direction:" + normalize(direction.name());
            if (!revisit && (usedDirections.contains(key) || used.test(key))) {
                skipped.add(direction.name());
                outcomes.add(new Outcome("DIRECTION_USED", List.of()));
                continue;
            }
            if (terms.size() >= budget) {
                outcomes.add(new Outcome("LIMIT", List.of()));
                continue;
            }
            var selected = new ArrayList<String>();
            var words=direction.keywords().iterator();
            while(words.hasNext() && terms.size()<budget) {
                if ((sample || chinaFirst) && !selected.isEmpty()) break;
                String term = normalize(words.next());
                if (terms.contains(term) || used.test("term:" + term)) skipped.add(term);
                else {
                    terms.add(term);
                    selected.add(term);
                }
            }
            if (!selected.isEmpty()) {
                usedDirections.add(key);
                if(chinaFirst && !sample && words.hasNext()) remaining.put(outcomes.size(),words);
            }
            outcomes.add(new Outcome(selected.isEmpty() ? "NO_NEW_TERMS" : sample ? "SAMPLE" : "DISPATCHED", List.copyOf(selected)));
        }
        // Give every eligible direction a first search before allocating the remaining budget.
        while(!remaining.isEmpty() && terms.size()<budget) {
            var pending=remaining.entrySet().iterator();
            while(pending.hasNext() && terms.size()<budget) {
                var entry=pending.next();
                var words=entry.getValue();
                while(words.hasNext()) {
                    String term=normalize(words.next());
                    if(terms.contains(term) || used.test("term:"+term)) {
                        skipped.add(term);
                        continue;
                    }
                    var assigned=new ArrayList<>(outcomes.get(entry.getKey()).terms());
                    assigned.add(term);
                    outcomes.set(entry.getKey(),new Outcome("DISPATCHED",List.copyOf(assigned)));
                    terms.add(term);
                    break;
                }
                if(!words.hasNext()) pending.remove();
            }
        }
        return new ResearchDispatch(List.copyOf(terms), List.copyOf(skipped), List.copyOf(outcomes));
    }
}
