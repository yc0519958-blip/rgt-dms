package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.SelectionGrade;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.Set;
import org.hibernate.annotations.BatchSize;

@Getter
@Setter
@Entity
@Table(name = "candidate_items", indexes=@Index(name="idx_candidate_collection_job",columnList="collectionJobId,id"))
public class CandidateItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform platform;

    @Column(length = 120)
    private String di;

    @Column(length = 1000)
    private String mainImageUrl;

    @Column(length = 200)
    private String imageNote;

    @Column(length = 2000)
    private String imageSourceUrl;

    @Column(length = 1000)
    private String linkUrl;

    @Column(nullable = false, length = 500)
    private String title;

    @Column(length = 200)
    private String category;

    @Column(length = 64)
    private String referenceAsin;

    @Column(length = 64)
    private String site;

    @Column(length = 200)
    private String productDirection;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "candidate_search_keywords", joinColumns = @JoinColumn(name = "candidate_id"))
    @Column(name = "keyword", nullable = false, columnDefinition = "text")
    @BatchSize(size = 100)
    private Set<String> searchKeywords = new LinkedHashSet<>();

    public void addSearchKeyword(String keyword) {
        if (keyword == null || keyword.isBlank()) return;
        String term = keyword.trim();
        if (searchKeywords.stream().noneMatch(term::equalsIgnoreCase)) searchKeywords.add(term);
    }

    /** Full source snapshot for marketplace-specific fields that do not fit the common candidate columns. */
    @Column(columnDefinition = "text")
    private String sourceDataJson;

    /** 选品评级：待评级 / 审核通过 / 待人工复核 / 审核未通过 */
    @Enumerated(EnumType.STRING)
    @Column(length = 32)
    private SelectionGrade selectionGrade = SelectionGrade.PENDING;

    @Column(length = 500)
    private String selectionNote;

    @Column(length = 64)
    private String selectionBatchId;
    private String campaignId;
    private Long collectionJobId;
    @Column(columnDefinition="text")
    private String collectionKeyword;
    @Column(columnDefinition="text")
    private String localCompetition;
    @com.fasterxml.jackson.annotation.JsonIgnore @Column(columnDefinition="text")
    private String marketEvidence;
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Long pictureHash;

    /** Same-looking main-image cluster label e.g. G01; null when not in a multi-item group. */
    @Column(length = 16)
    private String visualGroup;

    private Instant selectionCheckedAt;

    /** When this candidate was last copied into 标准化清洗; never removed from候选 on sync. */
    private Instant syncedToCleanAt;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    @PreUpdate
    public void onUpdate() {
        this.updatedAt = Instant.now();
    }
}
