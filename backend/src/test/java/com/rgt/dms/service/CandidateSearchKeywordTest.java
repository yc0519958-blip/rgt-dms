package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.SelectionGrade;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.CandidateItemRepository;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;

import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest
class CandidateSearchKeywordTest {
    @Autowired CandidateItemRepository repository;
    @Autowired EntityManager entityManager;

    @Test
    void keepsEachSearchTermOnTheOriginalCandidateAndFiltersByWholeTerm() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        CandidateItemService candidates = new CandidateItemService(repository, null, mapper);
        var ingest = new ExtensionIngestService(null, null, null, candidates, mapper);
        var request = new ExtensionIngestRequest();
        request.setPlatform(Platform.AMAZON);
        request.setPlatformProductId("B000001234");
        request.setTitle("Original");
        request.setImageUrls(java.util.List.of("https://example.org/image.jpg"));
        request.setProductUrl("https://www.amazon.com/dp/B000001234");
        request.setAttrs(Map.of("keyword", "sink rack"));
        long id = (Long) ingest.ingest(request).get("candidateId");
        request.setTitle("Replacement");
        for (String term : new String[]{"dish rack", " DISH RACK "}) {
            request.setAttrs(Map.of("keyword", term));
            assertEquals(true, ingest.ingest(request).get("skipped"));
        }
        request.setAttrs(Map.of());
        ingest.ingest(request);
        entityManager.flush();
        entityManager.clear();
        CandidateItem item = candidates.get(id);
        assertEquals("Original", item.getTitle());
        assertEquals(Set.of("sink rack", "dish rack"), item.getSearchKeywords());
        assertEquals(java.util.List.of("B000001234"),
                candidates.recordSearchHits("US", java.util.List.of("B000001234", "B000005678"), "shelf"));
        assertTrue(candidates.recordSearchHits("DE", java.util.List.of("B000001234"), "regal").isEmpty());
        assertTrue(item.getSearchKeywords().contains("shelf"));
        assertEquals(1, candidates.search(Platform.AMAZON, null, null, false, null, false, "DISH RACK", 0, 10).getTotal());
        assertEquals(0, candidates.search(Platform.AMAZON, null, null, false, null, false, "rack", 0, 10).getTotal());
        assertEquals(java.util.List.of(id), candidates.selectionIds(Platform.AMAZON, null, SelectionGrade.PENDING, "sink rack"));
        assertEquals(1, candidates.deleteAllItems());
        assertEquals(0, repository.count());
    }

    @Test
    void recoversLegacySearchUrlsWithoutInventingTermsForDirectLinks() {
        var candidates = new CandidateItemService(repository, null, new ObjectMapper());
        CandidateItem legacy = new CandidateItem();
        legacy.setPlatform(Platform.AMAZON);
        legacy.setTitle("Legacy");
        legacy.setSourceDataJson("{\"attrs\":{\"searchUrl\":\"https://www.amazon.com/s?k=bags+%26+bins\"}}");
        repository.saveAndFlush(legacy);
        candidates.backfillKeywordPage(0);
        entityManager.flush();
        entityManager.clear();
        assertEquals(Set.of("bags & bins"), candidates.get(legacy.getId()).getSearchKeywords());
        assertNull(CandidateItemService.keywordFrom(Map.of("searchUrl", "https://www.amazon.com/dp/B000001234")));
    }
}
