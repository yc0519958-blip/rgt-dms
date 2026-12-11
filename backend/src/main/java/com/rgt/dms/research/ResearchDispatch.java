package com.rgt.dms.research;

import java.text.Normalizer;
import java.util.*;
import java.util.function.Predicate;

/** The saved dispatch decision follows the order of directions in the research plan. */
public record ResearchDispatch(List<String> terms, List<String> skipped, List<Outcome> outcomes) {
    public record Outcome(String status, List<String> terms) {}

    static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).strip()
                .toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
    }

    public static ResearchDispatch decide(ResearchPlan plan, boolean revisit, Predicate<String> used) {
        var terms = new LinkedHashSet<String>();
        var skipped = new LinkedHashSet<String>();
        var usedDirections = new HashSet<String>();
        var outcomes = new ArrayList<Outcome>();
        for (var direction : plan.directions()) {
            if (!direction.trial()) {
                outcomes.add(new Outcome("EXCLUDE".equals(direction.platformStatus()) ? "EXCLUDE" : "OBSERVE", List.of()));
                continue;
            }
            String key = "direction:" + normalize(direction.name());
            if (!revisit && (usedDirections.contains(key) || used.test(key))) {
                skipped.add(direction.name());
                outcomes.add(new Outcome("DIRECTION_USED", List.of()));
                continue;
            }
            var selected = new ArrayList<String>();
            for (var raw : direction.keywords()) {
                String term = normalize(raw);
                if (terms.contains(term) || used.test("term:" + term)) skipped.add(term);
                else {
                    terms.add(term);
                    selected.add(term);
                }
            }
            if (!selected.isEmpty()) usedDirections.add(key);
            outcomes.add(new Outcome(selected.isEmpty() ? "NO_NEW_TERMS" : "DISPATCHED", List.copyOf(selected)));
        }
        return new ResearchDispatch(List.copyOf(terms), List.copyOf(skipped), List.copyOf(outcomes));
    }
}
