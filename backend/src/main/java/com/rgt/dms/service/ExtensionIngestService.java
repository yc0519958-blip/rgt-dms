package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.crawl.CollectedItem;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.ExtensionIngestBatchRequest;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.RawProductRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Browser extension ingest routes Amazon search to candidates and detail pages to RAW.
 * ALIBABA_1688 is auto-transferred into products (1688管理).
 */
@Service
public class ExtensionIngestService {

    private static final Logger log = LoggerFactory.getLogger(ExtensionIngestService.class);

    private final RawProductRepository rawProductRepository;
    private final CleanPipelineService cleanPipelineService;
    private final ImageSearchMatchService imageSearchMatchService;
    private final CandidateItemService candidateItemService;
    private final ObjectMapper objectMapper;
    private final ListingHistory history;
    private final AmazonKeywordBatchJobService jobs;

    public ExtensionIngestService(RawProductRepository rawProductRepository,
                                  CleanPipelineService cleanPipelineService,
                                  ImageSearchMatchService imageSearchMatchService,
                                  CandidateItemService candidateItemService,
                                  ObjectMapper objectMapper, ListingHistory history, AmazonKeywordBatchJobService jobs) {
        this.jobs = jobs;
        this.history = history;
        this.rawProductRepository = rawProductRepository;
        this.cleanPipelineService = cleanPipelineService;
        this.imageSearchMatchService = imageSearchMatchService;
        this.candidateItemService = candidateItemService;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public Map<String, Object> ingestBatch(ExtensionIngestBatchRequest batch) {
        List<Map<String, Object>> saved = new ArrayList<>();
        var dispatch=batch.getDispatch();
        if(dispatch!=null && batch.isDetailVariants()) throw new IllegalArgumentException("详情单抓不能关联搜索任务");
        var job=dispatch==null?null:jobs.forIngest(dispatch);
        for (ExtensionIngestRequest item : batch.getItems()) {
            if(job!=null) {
                var attrs=item.getAttrs()==null?Map.<String,Object>of():item.getAttrs();
                var keyword=CandidateItemService.keywordFrom(attrs);
                if(item.getPlatform()!=Platform.AMAZON || !job.getSite().equals(CandidateItemService.amazonSite(item))
                        || keyword!=null && !keyword.strip().equalsIgnoreCase(dispatch.keyword()))
                    throw new IllegalArgumentException("商品的站点或关键词与采集单不一致");
                var withTerm=new LinkedHashMap<>(attrs);
                withTerm.put("keyword",dispatch.keyword());
                item.setAttrs(withTerm);
            }
            var receipt=saveItem(item,!batch.isDetailVariants(),dispatch);
            if(job!=null && Boolean.TRUE.equals(receipt.get("candidateUpserted")))
                job.setReceiptCount(job.getReceiptCount()+1);
            saved.add(receipt);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("count", saved.size());
        result.put("items", saved);
        return result;
    }

    @Transactional
    public Map<String, Object> ingest(ExtensionIngestRequest req) {
        return saveItem(req, false, null);
    }

    private Map<String, Object> saveItem(ExtensionIngestRequest req, boolean searchBatch, ExtensionIngestBatchRequest.Dispatch dispatch) {
        String pid = req.getPlatformProductId().trim();
        if (req.getPlatform() == Platform.AMAZON) {
            pid = pid.toUpperCase(java.util.Locale.ROOT);
            req.setPlatformProductId(pid);
        }
        if (searchBatch && req.getPlatform() == Platform.AMAZON) {
            Map<String, Object> attrs = req.getAttrs() == null ? Map.of() : req.getAttrs();
            var existing = candidateItemService.findAmazonCandidate(req);
            if (existing.isPresent()) {
                existing.get().addSearchKeyword(CandidateItemService.keywordFrom(attrs));
                Map<String, Object> summary = new LinkedHashMap<>();
                summary.put("platform", Platform.AMAZON);
                summary.put("platformProductId", pid.trim().toUpperCase());
                summary.put("candidateUpserted", false);
                summary.put("skipped", true);
                summary.put("candidateId", existing.get().getId());
                summary.put("destination", "candidate-data");
                return summary;
            }
            if (!history.remember(CandidateItemService.amazonSite(req),pid)) {
                return Map.of("platform", Platform.AMAZON, "platformProductId",pid,
                        "destination","history","skipped",true,"candidateUpserted",false);
            }
            CandidateItem candidate = candidateItemService.upsertFromAmazonIngest(req);
            if(dispatch!=null) {
                candidate.setCollectionJobId(dispatch.jobId());
                candidate.setCollectionKeyword(dispatch.keyword());
            }
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("platform", Platform.AMAZON);
            summary.put("platformProductId", pid);
            summary.put("candidateUpserted", true);
            summary.put("skipped", false);
            summary.put("candidateId", candidate.getId());
            summary.put("destination", "candidate-data");
            return summary;
        }

        RawProduct raw = rawProductRepository
                .findByPlatformAndPlatformProductId(req.getPlatform(), pid)
                .orElseGet(RawProduct::new);

        raw.setPlatform(req.getPlatform());
        raw.setPlatformProductId(pid);
        if (req.getPlatform() == Platform.AMAZON) {
            history.remember(CandidateItemService.amazonSite(req),pid);
            raw.setDirectCapturedAt(java.time.Instant.now());
            raw.setFromCandidate(false);
            raw.setCandidateSyncedAt(null);
        }
        raw.setJobId(null);
        raw.setPayloadJson(buildCollectedPayload(req));
        raw.setStatus(ProductStatus.RAW);
        raw.setErrorMessage(null);
        raw.setProcessedAt(null);
        raw = rawProductRepository.save(raw);

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("id", raw.getId());
        if (raw.getDirectCapturedAt() != null) summary.put("destination", "clean");
        summary.put("platform", raw.getPlatform());
        summary.put("platformProductId", raw.getPlatformProductId());
        summary.put("status", raw.getStatus());

        if (req.getPlatform() == Platform.ALIBABA_1688) {
            final Long rawId = raw.getId();
            final Long jobId = req.getImageSearchJobId();
            final String sourceAsin = req.getSourceAsin();
            final String offerId = pid;
            // Run after commit so failed clean does not roll back RAW; transfer-1688 can retry.
            Runnable transfer = () -> {
                try {
                    Product product = cleanPipelineService.cleanOne(rawId);
                    imageSearchMatchService.markIngested(jobId, sourceAsin, offerId, product);
                } catch (Exception e) {
                    log.warn("1688 auto-transfer failed rawId={}: {}", rawId, e.getMessage());
                    try {
                        imageSearchMatchService.markFailed(jobId, sourceAsin, offerId, e.getMessage());
                    } catch (Exception ignored) {
                        /* ignore */
                    }
                }
            };
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        transfer.run();
                    }
                });
                summary.put("transferred", true);
                summary.put("transferDeferred", true);
            } else {
                transfer.run();
                summary.put("transferred", true);
            }
        } else {
            summary.put("transferred", false);
        }

        return summary;
    }

    /**
     * Store CollectedItem-shaped JSON so CleanPipelineService.cleanOne can map fields.
     */
    private String buildCollectedPayload(ExtensionIngestRequest req) {
        try {
            List<String> urls = ImageUrls.fromRequest(req.getImageUrls(), req.getImagesJson());
            String imagesJson = urls.isEmpty() ? null : ImageUrls.toJson(urls);

            Map<String, Object> attrs = new LinkedHashMap<>();
            if (req.getAttrs() != null && !req.getAttrs().isEmpty()) {
                attrs.putAll(req.getAttrs());
            }
            attrs.put("source", req.getSource() == null ? "browser-extension" : req.getSource());
            if (req.getCategoryPath() != null && !req.getCategoryPath().isEmpty()) {
                attrs.put("amazonCategoryPath", req.getCategoryPath());
                attrs.put("categoryPath", req.getCategoryPath());
            }
            if (req.getAvailability() != null && !req.getAvailability().isBlank()) {
                attrs.put("availability", req.getAvailability());
            }
            if (req.getSelectedVariant() != null) {
                attrs.put("selectedVariant", req.getSelectedVariant());
            }
            if (req.getImageSearchJobId() != null) {
                attrs.put("imageSearchJobId", req.getImageSearchJobId());
            }
            if (req.getSourceAsin() != null && !req.getSourceAsin().isBlank()) {
                attrs.put("sourceAsin", req.getSourceAsin().trim().toUpperCase());
            }
            if (req.getSourceRawId() != null) {
                attrs.put("sourceRawId", req.getSourceRawId());
            }

            CollectedItem item = CollectedItem.builder()
                    .platformProductId(req.getPlatformProductId().trim())
                    .sku(blankToNull(req.getSku()) != null ? req.getSku().trim() : req.getPlatformProductId().trim())
                    .title(blankToNull(req.getTitle()) != null ? req.getTitle().trim() : null)
                    .copywriting(req.getCopywriting())
                    .price(req.getPrice())
                    .currency(blankToNull(req.getCurrency()) != null ? req.getCurrency().trim().toUpperCase() : "USD")
                    .size(req.getSize())
                    .color(req.getColor())
                    .weight(req.getWeight())
                    .weightUnit(req.getWeightUnit())
                    .productUrl(req.getProductUrl())
                    .purchaseUrl(req.getPurchaseUrl())
                    .imagesJson(imagesJson)
                    .attrs(attrs)
                    .build();
            return objectMapper.writeValueAsString(item);
        } catch (Exception e) {
            throw new IllegalArgumentException("插件数据序列化失败: " + e.getMessage());
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }
}
