package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.PickRecord;
import com.rgt.dms.domain.enums.SelectionGrade;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.repository.*;
import java.time.Instant;

public interface PickRecords extends JpaRepository<PickRecord,String> {
    @Query("""
        select p.candidateId from PickRecord p join CandidateItem c on c.id=p.candidateId
        where p.grade=com.rgt.dms.domain.enums.SelectionGrade.QUALIFIED
          and c.selectionGrade=p.grade and upper(c.referenceAsin)=p.asin
          and p.rawId is null and p.approvedAt>=:begin and p.approvedAt<:end order by p.candidateId
        """)
    java.util.List<Long> ready(Instant begin, Instant end);
    @Query("select p.asin from PickRecord p where p.grade=com.rgt.dms.domain.enums.SelectionGrade.QUALIFIED order by p.approvedAt desc,p.asin")
    java.util.List<String> recentAsins(Pageable limit);
    long countByGradeAndApprovedAtGreaterThanEqualAndApprovedAtLessThan(SelectionGrade grade, Instant begin, Instant end);
    long countByCampaignIdAndGrade(String campaign,SelectionGrade grade);
    java.util.List<PickRecord> findByCampaignIdAndGrade(String campaign,SelectionGrade grade);
    interface Delivered {
        String getAsin();
        String getImage();
        Long getPictureHash();
    }
    @Query("""
        select p.asin as asin,p.image as image,p.pictureHash as pictureHash from PickRecord p
        where p.rawId is not null and p.grade=com.rgt.dms.domain.enums.SelectionGrade.QUALIFIED
          and (p.campaignId is null or p.campaignId<>:id) order by p.asin
        """)
    java.util.List<Delivered> deliveredOutside(String id);
    interface Totals {
        String getCampaign();
        long getReviewed();
        long getPassed();
    }
    @Query("""
        select p.campaignId as campaign, count(p) as reviewed,
            sum(case when p.grade=com.rgt.dms.domain.enums.SelectionGrade.QUALIFIED then 1 else 0 end) as passed
        from PickRecord p where p.campaignId in :ids group by p.campaignId
        """)
    java.util.List<Totals> totals(java.util.List<String> ids);
    Page<PickRecord> findByGradeAndApprovedAtGreaterThanEqualAndApprovedAtLessThanOrderByApprovedAtDescAsin(
            SelectionGrade grade,Instant begin,Instant end,Pageable page);
    Page<PickRecord> findByGradeOrderByReviewedAtDescAsin(SelectionGrade grade,Pageable page);
}
