import com.rgt.dms.research.ResearchDispatch;
import com.rgt.dms.research.ResearchPlan;
import java.util.List;
import java.util.Set;

public class ResearchDispatchCheck {
    static ResearchPlan.Direction direction(String name, boolean trial, String... terms) {
        return new ResearchPlan.Direction(name, "", "", "", "", "", "", "", "", List.of(terms), trial, "", "", "REVIEW", "", "", null);
    }

    public static void main(String[] args) {
        var plan = new ResearchPlan(List.of(
                direction("Storage", true, "used term"),
                direction("Storage", true, "Desk  Tray", "desk tray"),
                direction("Travel", true, "desk tray", "travel bag"),
                direction("Archived", true, "new term"),
                direction("Watch", false, "watch term")));
        var used = Set.of("direction:archived", "term:used term");
        var result = ResearchDispatch.decide(plan, false, used::contains);
        if (!result.terms().equals(List.of("desk tray", "travel bag"))) throw new AssertionError(result);
        var expected = List.of(
                new ResearchDispatch.Outcome("NO_NEW_TERMS", List.of()),
                new ResearchDispatch.Outcome("DISPATCHED", List.of("desk tray")),
                new ResearchDispatch.Outcome("DISPATCHED", List.of("travel bag")),
                new ResearchDispatch.Outcome("DIRECTION_USED", List.of()),
                new ResearchDispatch.Outcome("OBSERVE", List.of()));
        if (!result.outcomes().equals(expected)) throw new AssertionError(result);
        if (!ResearchDispatch.decide(plan, true, used::contains).terms()
                .equals(List.of("desk tray", "travel bag", "new term"))) throw new AssertionError();
        System.out.println("Dispatch decisions passed");
    }
}
