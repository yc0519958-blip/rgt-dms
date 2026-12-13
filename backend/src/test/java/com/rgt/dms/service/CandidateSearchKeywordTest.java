package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.SelectionGrade;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.dto.ExtensionIngestBatchRequest;
import com.rgt.dms.repository.RawProductRepository;
import com.rgt.dms.repository.ProductRepository;
import com.rgt.dms.repository.CategoryRuleRepository;
import com.rgt.dms.repository.TagRepository;
import com.rgt.dms.repository.ProductTagRepository;
import static org.mockito.Mockito.mock;
import com.rgt.dms.domain.enums.ProductStatus;
import org.springframework.data.domain.PageRequest;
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
    @Autowired RawProductRepository raws;
    @Autowired com.rgt.dms.repository.SeenListings seen;
    private ListingHistory history;
    @org.junit.jupiter.api.BeforeEach void initHistory() { history = new ListingHistory(seen,entityManager); }
    @Autowired ProductRepository products;
    @Autowired CategoryRuleRepository rules;
    @Autowired TagRepository tags;
    @Autowired ProductTagRepository productTags;

    private Map<String, Object> search(ExtensionIngestService ingest, ExtensionIngestRequest request) {
        var batch = new ExtensionIngestBatchRequest();
        batch.setItems(java.util.List.of(request));
        return (Map<String, Object>) ((java.util.List<?>) ingest.ingestBatch(batch).get("items")).getFirst();
    }

    @Test
    void keepsEachSearchTermOnTheOriginalCandidateAndFiltersByWholeTerm() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        CandidateItemService candidates = new CandidateItemService(repository, null, mapper, history, mock(PickArchive.class));
        var ingest = new ExtensionIngestService(null, null, null, candidates, mapper, history, null);
        var request = new ExtensionIngestRequest();
        request.setPlatform(Platform.AMAZON);
        request.setPlatformProductId("B000001234");
        request.setTitle("Original");
        request.setImageUrls(java.util.List.of("https://example.org/image.jpg"));
        request.setProductUrl("https://www.amazon.com/dp/B000001234");
        request.setAttrs(Map.of("keyword", "sink rack"));
        long id = (Long) search(ingest, request).get("candidateId");
        request.setTitle("Replacement");
        for (String term : new String[]{"dish rack", " DISH RACK "}) {
            request.setAttrs(Map.of("keyword", term));
            assertEquals(true, search(ingest, request).get("skipped"));
        }
        request.setAttrs(Map.of());
        search(ingest, request);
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
        assertEquals("history", search(ingest,request).get("destination"));
        assertEquals(0, repository.count());
    }

    @Test
    void directCaptureIsVisibleAfterReloadAndIndependentOfSearch() {
        var mapper = new ObjectMapper().findAndRegisterModules();
        var service = new ExtensionIngestService(raws, null, null,
                new CandidateItemService(repository, null, mapper, history, mock(PickArchive.class)), mapper, history, null);
        var request = new ExtensionIngestRequest();
        request.setPlatform(Platform.AMAZON);
        request.setPlatformProductId("B000001234");
        request.setTitle("Search");
        request.setProductUrl("https://www.amazon.com/dp/B000001234");
        request.setImageUrls(java.util.List.of("https://example.org/image.jpg"));
        assertEquals("candidate-data", search(service, request).get("destination"));
        assertEquals(0, raws.count());
        request.setTitle("Detail");
        var receipt = service.ingest(request);
        assertEquals("clean", receipt.get("destination"));
        assertEquals(ProductStatus.RAW, receipt.get("status"));
        assertEquals(receipt.get("id"), service.ingest(request).get("id"));
        assertEquals(1, raws.count());
        var variants = new ExtensionIngestBatchRequest();
        variants.setDetailVariants(true);
        request.setPlatformProductId("B000005678");
        variants.setItems(java.util.List.of(request));
        service.ingestBatch(variants);
        entityManager.flush();
        entityManager.clear();
        var page = PageRequest.of(0, 10);
        assertTrue(raws.findPendingCandidateSyncIds(Platform.AMAZON, ProductStatus.RAW, 0L, page).isEmpty());
        assertEquals(2, raws.search(ProductStatus.RAW, Platform.ALIBABA_1688, null, null, page).getTotalElements());
        assertEquals(2, raws.countVisibleInCleanQueue(ProductStatus.RAW, Platform.ALIBABA_1688));
        assertEquals("Search", repository.findAll().getFirst().getTitle());
        assertEquals(1, repository.count());
        var cleaner = new CleanPipelineService(raws, products, rules, tags, productTags,
                new PayloadFieldExtractor(mapper), new ProductCodeGenerator(products),
                mock(AiMatchService.class), mapper, null);
        var product = cleaner.cleanOne((Long) receipt.get("id"));
        assertEquals("Detail", product.getTitle());
        assertEquals("B000001234", product.getPlatformProductId());
        assertEquals(1, raws.countVisibleInCleanQueue(ProductStatus.RAW, Platform.ALIBABA_1688));
    }

    @Test
    void recoversLegacySearchUrlsWithoutInventingTermsForDirectLinks() {
        var candidates = new CandidateItemService(repository, null, new ObjectMapper(), history, mock(PickArchive.class));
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
