package com.rgt.dms.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.CandidateItemRepository;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CandidateItemServiceTest {

    private final CandidateItemRepository repository = mock(CandidateItemRepository.class);
    private final CandidateItemService service = new CandidateItemService(repository, null, new ObjectMapper().findAndRegisterModules(), org.mockito.Mockito.mock(ListingHistory.class), org.mockito.Mockito.mock(PickArchive.class));

    @Test
    void savesAmazonSourceFieldsAndKeepsEachMarketplaceSeparate() throws Exception {
        CandidateItem usItem = new CandidateItem();
        when(repository.findFirstByPlatformAndSiteAndReferenceAsinOrderByIdDesc(Platform.AMAZON, "US", "B012345678"))
                .thenReturn(Optional.of(usItem));
        when(repository.save(any(CandidateItem.class))).thenAnswer(invocation -> invocation.getArgument(0));

        CandidateItem savedUs = service.upsertFromAmazonIngest(request("US", "USD"));
        CandidateItem savedDe = service.upsertFromAmazonIngest(request("DE", "EUR"));

        assertNotSame(savedUs, savedDe);
        assertEquals("US", savedUs.getSite());
        assertEquals("DE", savedDe.getSite());
        JsonNode snapshot = new ObjectMapper().readTree(savedUs.getSourceDataJson());
        assertEquals("USD", snapshot.path("currency").asText());
        assertEquals("blue", snapshot.path("color").asText());
        assertEquals("seller-sprite", snapshot.path("attrs").path("source").asText());
        assertEquals(340, snapshot.path("attrs").path("sales30dParent").asInt());
        assertTrue(snapshot.path("imageUrls").isArray());
        assertFalse(snapshot.path("capturedAt").isMissingNode());
    }

    private ExtensionIngestRequest request(String site, String currency) {
        ExtensionIngestRequest request = new ExtensionIngestRequest();
        request.setPlatform(Platform.AMAZON);
        request.setPlatformProductId("b012345678");
        request.setTitle("Test product");
        request.setPrice(new BigDecimal("19.99"));
        request.setCurrency(currency);
        request.setColor("blue");
        request.setImageUrls(List.of("https://example.test/image.jpg"));
        request.setSource("browser-extension-search");
        request.setAttrs(Map.of("site", site, "source", "seller-sprite", "sales30dParent", 340));
        return request;
    }
}
