package com.rgt.dms.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.common.WeightUnits;
import com.rgt.dms.domain.entity.*;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.SourceSelectionDto;
import com.rgt.dms.repository.*;
import com.rgt.dms.service.PayloadFieldExtractor.ExtractedFields;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class CleanPipelineService {

    private final RawProductRepository rawProductRepository;
    private final ProductRepository productRepository;
    private final CategoryRuleRepository categoryRuleRepository;
    private final TagRepository tagRepository;
    private final ProductTagRepository productTagRepository;
    private final PayloadFieldExtractor payloadFieldExtractor;
    private final ProductCodeGenerator productCodeGenerator;
    private final AiMatchService aiMatchService;
    private final ObjectMapper objectMapper;
    private final CleanPipelineService self;

    public CleanPipelineService(RawProductRepository rawProductRepository,
                                ProductRepository productRepository,
                                CategoryRuleRepository categoryRuleRepository,
                                TagRepository tagRepository,
                                ProductTagRepository productTagRepository,
                                PayloadFieldExtractor payloadFieldExtractor,
                                ProductCodeGenerator productCodeGenerator,
                                @Lazy AiMatchService aiMatchService,
                                ObjectMapper objectMapper,
                                @Lazy CleanPipelineService self) {
        this.rawProductRepository = rawProductRepository;
        this.productRepository = productRepository;
        this.categoryRuleRepository = categoryRuleRepository;
        this.tagRepository = tagRepository;
        this.productTagRepository = productTagRepository;
        this.payloadFieldExtractor = payloadFieldExtractor;
        this.productCodeGenerator = productCodeGenerator;
        this.aiMatchService = aiMatchService;
        this.objectMapper = objectMapper;
        this.self = self;
    }

    @Async("cleanExecutor")
    public void cleanByJobAsync(Long jobId) {
        List<RawProduct> raws = rawProductRepository.findByJobId(jobId);
        for (RawProduct raw : raws) {
            try {
                self.cleanOne(raw.getId());
            } catch (Exception ignored) {
            }
        }
    }

    @Async("cleanExecutor")
    public void cleanPendingAsync(int batchSize) {
        rawProductRepository
                .search(ProductStatus.RAW, Platform.ALIBABA_1688, null, null, PageRequest.of(0, batchSize))
                .forEach(raw -> {
                    try {
                        self.cleanOne(raw.getId());
                    } catch (Exception ignored) {
                    }
                });
    }

    /**
     * Transfer all pending 1688 RAW rows into products (1688管理).
     * Each cleanOne runs in its own transaction via self proxy.
     */
    public Map<String, Object> transfer1688Raw() {
        List<RawProduct> raws = rawProductRepository.findByStatusAndPlatform(ProductStatus.RAW, Platform.ALIBABA_1688);
        int transferred = 0;
        int failed = 0;
        for (RawProduct raw : raws) {
            try {
                self.cleanOne(raw.getId());
                transferred++;
            } catch (Exception e) {
                failed++;
            }
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("transferred", transferred);
        result.put("failed", failed);
        return result;
    }

    @Transactional
    public Product cleanOne(Long rawId) {
        RawProduct raw = rawProductRepository.findById(rawId)
                .orElseThrow(() -> new IllegalArgumentException("原始数据不存在: " + rawId));
        if (raw.getPlatform() == Platform.AMAZON
                && (raw.getStatus() == ProductStatus.RAW || raw.getCandidateSyncedAt() != null)
                && raw.getDirectCapturedAt() == null
                && !Boolean.TRUE.equals(raw.getFromCandidate())
                && !isFromCandidatePayload(raw.getPayloadJson())) {
            throw new IllegalArgumentException("亚马逊采集结果请到候选数据查看");
        }
        raw.setStatus(ProductStatus.CLEANING);
        rawProductRepository.save(raw);

        try {
            ExtractedFields fields = payloadFieldExtractor.extract(raw.getPayloadJson());
            Product product = productRepository
                    .findByPlatformAndPlatformProductId(raw.getPlatform(), raw.getPlatformProductId())
                    .orElseGet(Product::new);

            product.setPlatform(raw.getPlatform());
            product.setPlatformProductId(raw.getPlatformProductId());
            product.setRawProductId(raw.getId());
            product.setSourceJobId(raw.getJobId());
            product.setSku(firstNonBlank(fields.sku, product.getSku(), raw.getPlatformProductId()));
            product.setTitle(normalizeTitle(firstNonBlank(fields.title, product.getTitle())));
            product.setCopywriting(firstNonBlank(fields.copywriting, product.getCopywriting()));
            product.setPrice(firstDecimal(fields.price, product.getPrice()));
            product.setCurrency(normalizeCurrency(firstNonBlank(fields.currency, product.getCurrency(), "USD")));
            product.setSize(normalizeSize(firstNonBlank(fields.size, product.getSize())));
            product.setColor(normalizeColor(firstNonBlank(fields.color, product.getColor())));
            SourceSelectionDto selection = aiMatchService.readSelection(raw);
            BigDecimal weightSrc = selection != null && selection.getPackageWeight() != null
                    ? selection.getPackageWeight()
                    : firstDecimal(fields.weight, product.getWeight());
            String weightUnitSrc = selection != null && selection.getPackageWeight() != null
                    ? firstNonBlank(selection.getPackageWeightUnit(), "kg")
                    : firstNonBlank(fields.weightUnit, product.getWeightUnit());
            WeightUnits.KgResult kg = WeightUnits.toKg(weightSrc, weightUnitSrc);
            product.setWeight(kg.weight());
            product.setWeightUnit(kg.unit() != null ? kg.unit() : "kg");
            product.setProductUrl(firstNonBlank(fields.productUrl, product.getProductUrl()));

            if (selection != null) {
                applySourceSelection(product, selection, fields);
            } else {
                product.setPurchaseUrl(firstNonBlank(fields.purchaseUrl, product.getPurchaseUrl()));
            }

            List<String> imageUrls = fields.imageUrls == null ? List.of() : fields.imageUrls;
            if (imageUrls.isEmpty()) {
                imageUrls = ImageUrls.placeholder(raw.getPlatformProductId(), 5);
            }
            product.setImagesJson(ImageUrls.toJson(imageUrls));
            product.setAttrsJson(mergeAttrsWithSelection(fields.attrsJson, selection, raw.getPayloadJson()));

            Long categoryId = matchCategory(product.getTitle());
            if (categoryId != null) {
                product.setCategoryId(categoryId);
            }

            List<String> autoTags = autoTags(product, fields.categoryPath);
            product.setTagsText(String.join(",", autoTags));
            product.setStatus(autoTags.isEmpty() ? ProductStatus.CLEANED : ProductStatus.TAGGED);
            product.setUpdatedBy("cleaner");
            if (product.getCreatedBy() == null) {
                product.setCreatedBy("cleaner");
            }
            productCodeGenerator.assignIfMissing(product);
            // Re-seed placeholders with productCode once assigned (main image = index 0).
            if (ImageUrls.parse(product.getImagesJson()).stream().allMatch(u -> u.contains("picsum.photos"))) {
                product.setImagesJson(ImageUrls.toJson(ImageUrls.placeholder(product.getProductCode(), Math.max(3, imageUrls.size()))));
            }
            product = productRepository.save(product);

            syncProductTags(product.getId(), autoTags);

            raw.setStatus(ProductStatus.CLEANED);
            raw.setProcessedAt(Instant.now());
            raw.setErrorMessage(null);
            rawProductRepository.save(raw);
            return product;
        } catch (Exception ex) {
            raw.setStatus(ProductStatus.RAW);
            raw.setErrorMessage(ex.getMessage());
            rawProductRepository.save(raw);
            throw new IllegalArgumentException("清洗失败: " + ex.getMessage());
        }
    }

    @Transactional
    public Map<String, Object> reclean(List<Long> rawIds) {
        int ok = 0;
        int fail = 0;
        for (Long id : rawIds) {
            try {
                cleanOne(id);
                ok++;
            } catch (Exception e) {
                fail++;
            }
        }
        return Map.of("success", ok, "failed", fail);
    }

    @Transactional
    public void assignTags(Long productId, List<Long> tagIds) {
        Product product = productRepository.findById(productId)
                .orElseThrow(() -> new IllegalArgumentException("商品不存在"));
        for (Long tagId : tagIds) {
            if (!productTagRepository.existsByProductIdAndTagId(productId, tagId)) {
                ProductTag pt = new ProductTag();
                pt.setProductId(productId);
                pt.setTagId(tagId);
                productTagRepository.save(pt);
            }
        }
        List<String> names = productTagRepository.findByProductId(productId).stream()
                .map(pt -> tagRepository.findById(pt.getTagId()).map(Tag::getName).orElse(null))
                .filter(Objects::nonNull)
                .collect(Collectors.toList());
        product.setTagsText(String.join(",", names));
        product.setStatus(ProductStatus.TAGGED);
        productRepository.save(product);
    }

    private void syncProductTags(Long productId, List<String> tagNames) {
        for (String name : tagNames) {
            Tag tag = tagRepository.findByName(name).orElseGet(() -> {
                Tag t = new Tag();
                t.setName(name);
                t.setColor("#2F6FED");
                return tagRepository.save(t);
            });
            if (!productTagRepository.existsByProductIdAndTagId(productId, tag.getId())) {
                ProductTag pt = new ProductTag();
                pt.setProductId(productId);
                pt.setTagId(tag.getId());
                productTagRepository.save(pt);
            }
        }
    }

    private Long matchCategory(String title) {
        if (title == null || title.isBlank()) return null;
        String lower = title.toLowerCase(Locale.ROOT);
        for (CategoryRule rule : categoryRuleRepository.findByEnabledTrueOrderByPriorityAsc()) {
            if (lower.contains(rule.getKeyword().toLowerCase(Locale.ROOT))) {
                return rule.getCategoryId();
            }
        }
        return null;
    }

    private List<String> autoTags(Product product, List<String> categoryPath) {
        List<String> tags = new ArrayList<>();
        tags.add(product.getPlatform().name());
        if (product.getPrice() != null && product.getPrice().compareTo(BigDecimal.valueOf(50)) < 0) {
            tags.add("低价");
        }
        if (product.getTitle() != null) {
            String t = product.getTitle().toLowerCase(Locale.ROOT);
            if (t.contains("wireless") || t.contains("蓝牙")) tags.add("电子");
            if (t.contains("shirt") || t.contains("dress") || t.contains("服装")) tags.add("服饰");
            if (t.contains("home") || t.contains("家居")) tags.add("家居");
        }
        if (categoryPath != null) {
            for (String seg : categoryPath) {
                if (seg == null) continue;
                String name = seg.trim();
                if (name.isEmpty() || name.length() > 40) continue;
                if (!tags.contains(name)) tags.add(name);
            }
        }
        return tags.stream().distinct().toList();
    }

    private String normalizeTitle(String title) {
        if (title == null) return null;
        return title.trim().replaceAll("\\s+", " ");
    }

    private String normalizeCurrency(String currency) {
        if (currency == null) return "USD";
        return currency.trim().toUpperCase(Locale.ROOT);
    }

    private String normalizeSize(String size) {
        if (size == null) return null;
        return size.trim().toUpperCase(Locale.ROOT);
    }

    private String normalizeColor(String color) {
        if (color == null) return null;
        String c = color.trim();
        if (c.isEmpty()) return null;
        return c.substring(0, 1).toUpperCase(Locale.ROOT) + c.substring(1).toLowerCase(Locale.ROOT);
    }

    private void applySourceSelection(Product product, SourceSelectionDto selection, ExtractedFields fields) {
        product.setPurchaseUrl(firstNonBlank(selection.getPurchaseUrl(), fields.purchaseUrl, product.getPurchaseUrl()));
        product.setPurchaseSpec(firstNonBlank(selection.getPurchaseSpec(), product.getPurchaseSpec()));
        product.setPurchaseSkuId(firstNonBlank(selection.getPurchaseSkuId(), product.getPurchaseSkuId()));
        product.setPurchaseSpecId(firstNonBlank(selection.getPurchaseSpecId(), product.getPurchaseSpecId()));
        if (selection.getPurchasePrice() != null) {
            product.setPurchasePrice(selection.getPurchasePrice());
        }
        product.setPurchaseCurrency(firstNonBlank(selection.getPurchaseCurrency(), product.getPurchaseCurrency(), "CNY"));
        product.setSelectedOfferId(firstNonBlank(selection.getSelectedOfferId(), product.getSelectedOfferId()));
        if (selection.getSelectedMatchId() != null) {
            product.setSelectedMatchId(selection.getSelectedMatchId());
        }
        product.setAiMatchReason(firstNonBlank(selection.getReason(), product.getAiMatchReason()));
    }

    private String mergeAttrsWithSelection(String attrsJson, SourceSelectionDto selection, String rawPayloadJson) {
        if (selection == null && (rawPayloadJson == null || rawPayloadJson.isBlank())) {
            return attrsJson;
        }
        try {
            ObjectNode root;
            if (attrsJson == null || attrsJson.isBlank()) {
                root = objectMapper.createObjectNode();
            } else {
                var node = objectMapper.readTree(attrsJson);
                root = node.isObject() ? (ObjectNode) node : objectMapper.createObjectNode();
            }
            if (selection != null) {
                root.set("sourceSelection", objectMapper.valueToTree(selection));
            }
            if (rawPayloadJson != null && !rawPayloadJson.isBlank()) {
                var rawNode = objectMapper.readTree(rawPayloadJson);
                if (rawNode.hasNonNull("aiCollectStatus")) {
                    root.put("aiCollectStatus", rawNode.get("aiCollectStatus").asText());
                }
                if (rawNode.hasNonNull("aiCollectMessage")) {
                    root.put("aiCollectMessage", rawNode.get("aiCollectMessage").asText());
                }
            }
            return objectMapper.writeValueAsString(root);
        } catch (Exception e) {
            return attrsJson;
        }
    }

    /** Allow cleanOne for Amazon RAW that was synced from QUALIFIED candidates. */
    private boolean isFromCandidatePayload(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) return false;
        try {
            JsonNode node = objectMapper.readTree(payloadJson);
            JsonNode attrs = node.get("attrs");
            if (attrs == null || attrs.isNull()) return false;
            if (attrs.path("fromCandidate").asBoolean(false)) return true;
            String source = attrs.path("source").asText("");
            return "candidate-qualified".equalsIgnoreCase(source);
        } catch (Exception e) {
            return false;
        }
    }

    private String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return null;
    }

    private BigDecimal firstDecimal(BigDecimal... values) {
        for (BigDecimal v : values) {
            if (v != null) return v;
        }
        return null;
    }
}
