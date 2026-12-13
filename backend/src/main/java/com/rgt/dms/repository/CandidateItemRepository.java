package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.SelectionGrade;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface CandidateItemRepository extends JpaRepository<CandidateItem, Long> {

    @Query("select c.id from CandidateItem c where c.id in :ids and c.selectionGrade=com.rgt.dms.domain.enums.SelectionGrade.QUALIFIED")
    List<Long> liveQualified(Collection<Long> ids);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<CandidateItem> findFirstByPlatformAndSiteAndReferenceAsinOrderByIdDesc(Platform platform, String site, String referenceAsin);

    @Query("""
            SELECT UPPER(c.referenceAsin) FROM CandidateItem c
            WHERE c.platform = :platform
              AND (:site IS NULL OR c.site = :site)
              AND UPPER(c.referenceAsin) IN :asins
            """)
    List<String> findExistingReferenceAsins(@Param("platform") Platform platform,
                                            @Param("site") String site,
                                            @Param("asins") Collection<String> asins);

    @Query("""
            select c.id from CandidateItem c where c.platform = :platform and c.id > :afterId
              and c.sourceDataJson is not null and c.searchKeywords is empty order by c.id
            """)
    List<Long> keywordBackfillIds(Platform platform, long afterId, Pageable pageable);

    interface Received {
        Long getId();
        String getReferenceAsin();
        String getTitle();
        String getMainImageUrl();
        String getCollectionKeyword();
        String getCampaignId();
        com.rgt.dms.domain.enums.SelectionGrade getSelectionGrade();
    }
    org.springframework.data.domain.Page<Received> findByCollectionJobIdOrderByIdDesc(Long jobId, Pageable page);

    @Query("""
        select c.id from CandidateItem c where c.collectionJobId=:jobId
          and c.platform=com.rgt.dms.domain.enums.Platform.AMAZON and c.site='US'
          and c.selectionGrade=com.rgt.dms.domain.enums.SelectionGrade.PENDING
          and c.mainImageUrl is not null and trim(c.mainImageUrl)<>''
          and c.campaignId is null and c.collectionKeyword in :terms order by c.id
        """)
    List<Long> receivedCandidates(long jobId,Collection<String> terms,Pageable limit);

    @Query("""
        select distinct c.id from CandidateItem c join c.searchKeywords k
        where c.platform=com.rgt.dms.domain.enums.Platform.AMAZON and c.site='US'
          and c.selectionGrade=com.rgt.dms.domain.enums.SelectionGrade.PENDING
          and c.mainImageUrl is not null and trim(c.mainImageUrl)<>''
          and c.collectionJobId is null and c.createdAt>=:start and c.createdAt<=:finish and lower(k) in :terms order by c.id
        """)
    List<Long> scheduledCandidates(java.time.Instant start, java.time.Instant finish,
                                    Collection<String> terms, Pageable pageable);
    @Query("""
        select c.id from CandidateItem c
        where c.platform=com.rgt.dms.domain.enums.Platform.AMAZON and c.site='US'
          and c.selectionGrade=com.rgt.dms.domain.enums.SelectionGrade.PENDING
          and c.referenceAsin is not null and length(c.referenceAsin)=10
          and c.mainImageUrl is not null and trim(c.mainImageUrl)<>''
          and (c.campaignId is null or c.campaignId<>:campaign)
          and not exists(select p.asin from PickRecord p where p.asin=upper(c.referenceAsin))
        order by c.id desc
        """)
    List<Long> availableForWeb(String campaign,Pageable page);


    String FILTERS = """
            FROM CandidateItem c
            WHERE (:platform IS NULL OR c.platform = :platform)
              AND (:grade IS NULL OR c.selectionGrade = :grade
                   OR (:pendingIncludesNull = true AND c.selectionGrade IS NULL))
              AND (:withImage = false OR (c.mainImageUrl IS NOT NULL AND TRIM(c.mainImageUrl) <> ''))
              AND (:visualGroup IS NULL OR c.visualGroup = :visualGroup)
              AND (:onlyGrouped = false OR (c.visualGroup IS NOT NULL AND TRIM(c.visualGroup) <> ''))
              AND (:keyword IS NULL OR EXISTS (SELECT k FROM CandidateItem s JOIN s.searchKeywords k
                   WHERE s.id = c.id AND LOWER(k) = :keyword))
              AND (:pattern IS NULL OR c.id = :id
                   OR LOWER(c.di) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.title) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.category) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.referenceAsin) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.productDirection) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.site) LIKE :pattern ESCAPE '!'
                   OR LOWER(c.visualGroup) LIKE :pattern ESCAPE '!')
            """;
    /** Grouped rows first (G01…), then ungrouped; within group keep newest. */
    String ORDER = """
             ORDER BY CASE WHEN c.visualGroup IS NULL OR TRIM(c.visualGroup) = '' THEN '~~~' ELSE c.visualGroup END ASC,
                      c.updatedAt DESC, c.id DESC
            """;

    @Query(value = "SELECT c " + FILTERS + ORDER, countQuery = "SELECT COUNT(c) " + FILTERS)
    Page<CandidateItem> search(@Param("platform") Platform platform,
                               @Param("pattern") String pattern,
                               @Param("id") Long id,
                               @Param("grade") SelectionGrade grade,
                               @Param("pendingIncludesNull") boolean pendingIncludesNull,
                               @Param("withImage") boolean withImage,
                               @Param("visualGroup") String visualGroup,
                               @Param("keyword") String keyword,
                               @Param("onlyGrouped") boolean onlyGrouped,
                               Pageable pageable);

    @Query("SELECT c.id " + FILTERS + ORDER)
    List<Long> searchIds(@Param("platform") Platform platform,
                         @Param("pattern") String pattern,
                         @Param("id") Long id,
                         @Param("grade") SelectionGrade grade,
                         @Param("pendingIncludesNull") boolean pendingIncludesNull,
                         @Param("withImage") boolean withImage,
                         @Param("visualGroup") String visualGroup,
                               @Param("keyword") String keyword,
                         @Param("onlyGrouped") boolean onlyGrouped);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM CandidateItem c WHERE c.id IN :ids ORDER BY c.id")
    List<CandidateItem> lockByIds(@Param("ids") Collection<Long> ids);

    long countByIdInAndSelectionBatchId(Collection<Long> ids, String batchId);

    long deleteByPlatform(Platform platform);

    long countByPlatform(Platform platform);

    List<CandidateItem> findByPlatformAndMainImageUrlIsNotNullOrderByIdAsc(Platform platform);

    List<CandidateItem> findBySelectionGradeOrderByIdAsc(SelectionGrade selectionGrade);

    List<CandidateItem> findByIdInAndSelectionGrade(Collection<Long> ids, SelectionGrade selectionGrade);

    @Query("""
            SELECT c FROM CandidateItem c
            WHERE c.mainImageUrl IS NOT NULL AND TRIM(c.mainImageUrl) <> ''
            ORDER BY c.id ASC
            """)
    List<CandidateItem> findAllWithMainImageOrderByIdAsc();

    @Modifying(clearAutomatically = true)
    @Query("UPDATE CandidateItem c SET c.visualGroup = NULL WHERE (:platform IS NULL OR c.platform = :platform)")
    int clearVisualGroups(@Param("platform") Platform platform);

    @Query("""
            SELECT c FROM CandidateItem c
            WHERE (:platform IS NULL OR c.platform = :platform)
              AND (c.selectionGrade IS NULL OR c.selectionGrade = :pending)
            ORDER BY c.id ASC
            """)
    List<CandidateItem> findPendingForRuleDisqualify(@Param("platform") Platform platform,
                                                     @Param("pending") SelectionGrade pending);

    @Query("""
            SELECT c FROM CandidateItem c
            WHERE (:platform IS NULL OR c.platform = :platform)
              AND c.selectionGrade = :grade
              AND c.selectionNote IN :notes
            ORDER BY c.id ASC
            """)
    List<CandidateItem> findByPlatformAndGradeAndNotes(@Param("platform") Platform platform,
                                                       @Param("grade") SelectionGrade grade,
                                                       @Param("notes") Collection<String> notes);
}
