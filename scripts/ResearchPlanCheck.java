import com.rgt.dms.research.ResearchPlan;
import java.time.LocalDate;
import java.util.*;
public class ResearchPlanCheck {
  static final LocalDate TODAY = LocalDate.of(2026,12,11);
  static final String URL = "https://example.com/market";
  static ResearchPlan plan(String date, List<String> terms, boolean trial) {
    return new ResearchPlan(List.of(new ResearchPlan.Direction("direction","need","demand","competition","pain","difference","shipping",URL,date,terms,trial,"","","REVIEW","","",null)));
  }
  static void reject(Runnable action) {
    try { action.run(); } catch (IllegalArgumentException expected) { return; }
    throw new AssertionError("Expected rejected research");
  }
  public static void main(String[] args) {
    if (!plan("2026-12-10",List.of("Desk Organizer","desk organizer"),true).trialKeywords(Set.of(URL),TODAY).equals(List.of("desk organizer"))) throw new AssertionError();
    reject(()->plan("2026-11-01",List.of("desk organizer"),true).trialKeywords(Set.of(URL),TODAY));
    reject(()->plan("2026-12-12",List.of("desk organizer"),true).trialKeywords(Set.of(URL),TODAY));
    reject(()->plan("2026-12-10",List.of("desk organizer"),true).trialKeywords(Set.of(),TODAY));
    reject(()->plan("2026-12-10",List.of("https://bad.example"),true).trialKeywords(Set.of(URL),TODAY));
    if (!plan("",List.of(),false).trialKeywords(Set.of(URL),TODAY).isEmpty()) throw new AssertionError();
    System.out.println("ResearchPlan: 6 checks passed");
  }
}
