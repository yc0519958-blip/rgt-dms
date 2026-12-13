package com.rgt.dms.service;

import com.fasterxml.jackson.databind.*;
import com.rgt.dms.domain.entity.*;
import com.rgt.dms.domain.enums.*;
import com.rgt.dms.repository.PickRecords;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.Locale;

@Service @RequiredArgsConstructor
public class PickArchive implements ApplicationRunner {
    private final ObjectMapper mapper;
    private final PickRecords records;
    private final EntityManager em;
    private final TransactionTemplate transactions;

    public void record(CandidateItem item, Long rawId) {
        if (item.getPlatform()!=Platform.AMAZON || !"US".equalsIgnoreCase(item.getSite())
                || item.getReferenceAsin()==null || item.getReferenceAsin().isBlank()) return;
        String asin=item.getReferenceAsin().trim().toUpperCase(Locale.ROOT);
        var existing=records.findById(asin);
        var grade=item.getSelectionGrade();
        if (grade==null || grade==SelectionGrade.PENDING) {
            existing.filter(p->p.rawId==null).ifPresent(records::delete);
            return;
        }
        var p=existing.orElseGet(PickRecord::new);
        if (p.rawId!=null || (p.reviewedAt!=null && item.getSelectionCheckedAt()!=null &&
                item.getSelectionCheckedAt().isBefore(p.reviewedAt))) return;
        p.asin=asin;
        p.candidateId=item.getId();
        p.title=item.getTitle();
        p.image=item.getMainImageUrl();
        p.grade=grade;
        p.reason=item.getSelectionNote();
        p.rawId=rawId;
        p.reviewedAt=item.getSelectionCheckedAt()!=null?item.getSelectionCheckedAt():item.getUpdatedAt();
        if(p.approvedAt==null && grade==SelectionGrade.QUALIFIED) p.approvedAt=p.reviewedAt;
        p.campaignId=item.getCampaignId();
        p.competition=item.getLocalCompetition();
        p.marketEvidence=item.getMarketEvidence();
        p.pictureHash=item.getPictureHash();
        p.keyword=item.getCollectionKeyword()!=null && item.getCollectionKeyword().length()<=200
                ? item.getCollectionKeyword():item.getSearchKeywords().stream().filter(k->k!=null && k.length()<=200).findFirst().orElse(null);
        try {
            var src=mapper.readTree(item.getSourceDataJson());
            var attrs=src.path("attrs");
            if(src.path("weight").asDouble()>0 && !src.path("weightUnit").asText("").isBlank())
                p.weight=src.path("weight").asText()+" "+src.path("weightUnit").asText("");
            p.sellerCount=attrs.path("sellerCount").isNumber()?attrs.path("sellerCount").asText():null;
            p.reviews=attrs.path("reviewCount").isNumber()?attrs.path("reviewCount").asText():null;
        } catch (Exception ignored) { /* Old rows may lack a source snapshot. */ }
        records.save(p);
    }

    @Override public void run(ApplicationArguments args) {
        long cursor=0;
        while(true) {
            long after=cursor;
            Long next=transactions.execute(tx->{
                var page=em.createQuery("""
                    select c from CandidateItem c where c.platform=:platform and c.site='US' and c.id>:after
                    and c.selectionGrade<>:pending and c.referenceAsin is not null
                    and not exists (select p.asin from PickRecord p where p.asin=upper(c.referenceAsin))
                    order by c.id
                    """,CandidateItem.class).setParameter("after",after).setParameter("platform",Platform.AMAZON)
                    .setParameter("pending",SelectionGrade.PENDING).setMaxResults(250).getResultList();
                page.forEach(c->record(c,null));
                return page.isEmpty()?null:page.getLast().getId();
            });
            if(next==null) break;
            cursor=next;
        }
    }
}
