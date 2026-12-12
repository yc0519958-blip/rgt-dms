package com.rgt.dms.config;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.RawProductRepository;
import com.rgt.dms.service.CandidateItemService;
import com.rgt.dms.service.PayloadFieldExtractor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
public class AmazonCandidateBackfill implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AmazonCandidateBackfill.class);

    private final RawProductRepository rawProducts;
    private final CandidateItemService candidates;
    private final PayloadFieldExtractor extractor;
    private final ObjectMapper mapper;
    private final TransactionTemplate transactions;

    public AmazonCandidateBackfill(RawProductRepository rawProducts, CandidateItemService candidates,
                                   PayloadFieldExtractor extractor, ObjectMapper mapper,
                                   TransactionTemplate transactions) {
        this.rawProducts = rawProducts;
        this.candidates = candidates;
        this.extractor = extractor;
        this.mapper = mapper;
        this.transactions = transactions;
    }

    @Override
    public void run(ApplicationArguments args) {
        long afterId = 0;
        long keywordCursor = 0;
        do {
            keywordCursor = candidates.backfillKeywordPage(keywordCursor);
        } while (keywordCursor != 0);
        int synced = 0;
        int failed = 0;
        while (true) {
            List<Long> ids = rawProducts.findPendingCandidateSyncIds(
                    Platform.AMAZON, ProductStatus.RAW, afterId, PageRequest.of(0, 100));
            if (ids.isEmpty()) break;
            for (Long id : ids) {
                try {
                    if (Boolean.TRUE.equals(transactions.execute(status -> sync(id)))) synced++;
                } catch (RuntimeException e) {
                    failed++;
                    log.warn("Could not sync Amazon RAW {} to candidates: {}", id, e.getMessage());
                }
                afterId = id;
            }
        }
        if (synced > 0 || failed > 0) {
            log.info("Legacy Amazon RAW backfill: synced={}, failed={}", synced, failed);
        }
    }

    private boolean sync(Long id) {
        RawProduct raw = rawProducts.lockById(id).orElse(null);
        if (raw == null || raw.getPlatform() != Platform.AMAZON || raw.getStatus() != ProductStatus.RAW
                || raw.getDirectCapturedAt() != null || raw.getCandidateSyncedAt() != null || Boolean.TRUE.equals(raw.getFromCandidate())) return false;
        if (isFromCandidatePayload(raw.getPayloadJson())) {
            // Already sourced from 候选数据 — keep in clean queue, do not re-import.
            raw.setFromCandidate(true);
            raw.setCandidateSyncedAt(Instant.now());
            return false;
        }

        candidates.backfillAmazonCandidate(toRequest(raw), raw.getCreatedAt());
        raw.setCandidateSyncedAt(Instant.now());
        return true;
    }

    private boolean isFromCandidatePayload(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) return false;
        try {
            JsonNode node = mapper.readTree(payloadJson);
            JsonNode attrs = node.get("attrs");
            if (attrs == null || attrs.isNull()) return false;
            if (attrs.path("fromCandidate").asBoolean(false)) return true;
            return "candidate-qualified".equalsIgnoreCase(attrs.path("source").asText(""));
        } catch (Exception e) {
            return false;
        }
    }

    private ExtensionIngestRequest toRequest(RawProduct raw) {
        JsonNode payload;
        try {
            payload = mapper.readTree(raw.getPayloadJson());
        } catch (IOException e) {
            throw new IllegalArgumentException("无效的 Amazon 原始采集数据", e);
        }
        if (payload == null || !payload.isObject() || payload.isEmpty()) {
            throw new IllegalArgumentException("Amazon 原始采集数据为空");
        }
        var fields = extractor.extract(raw.getPayloadJson());
        JsonNode originalAttrs = payload.path("attrs");
        Map<String, Object> attrs = new LinkedHashMap<>();
        if (originalAttrs.isObject()) {
            attrs.putAll(mapper.convertValue(originalAttrs, new TypeReference<Map<String, Object>>() {}));
        }
        attrs.put("legacyRawId", raw.getId());
        if (raw.getJobId() != null) attrs.put("crawlJobId", raw.getJobId());

        ExtensionIngestRequest req = new ExtensionIngestRequest();
        req.setPlatform(Platform.AMAZON);
        req.setPlatformProductId(raw.getPlatformProductId());
        req.setSku(fields.sku);
        req.setTitle(fields.title);
        req.setCopywriting(fields.copywriting);
        req.setPrice(fields.price);
        req.setCurrency(fields.currency);
        req.setSize(fields.size);
        req.setColor(fields.color);
        req.setWeight(fields.weight);
        req.setWeightUnit(fields.weightUnit);
        req.setProductUrl(fields.productUrl);
        req.setPurchaseUrl(fields.purchaseUrl);
        req.setImageUrls(fields.imageUrls);
        req.setCategoryPath(fields.categoryPath);
        req.setSource(originalAttrs.path("source").asText("legacy-amazon-raw"));
        req.setAvailability(originalAttrs.path("availability").asText(null));
        if (originalAttrs.path("selectedVariant").isBoolean()) {
            req.setSelectedVariant(originalAttrs.path("selectedVariant").booleanValue());
        }
        req.setAttrs(attrs);
        return req;
    }
}
