package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.ProductRequest;
import com.rgt.dms.repository.ProductRepository;
import com.rgt.dms.repository.ProductTagRepository;
import com.rgt.dms.repository.RawProductRepository;
import com.rgt.dms.security.UserPrincipal;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProductService {

    private final ProductRepository productRepository;
    private final ProductCodeGenerator productCodeGenerator;
    private final RawProductRepository rawProductRepository;
    private final ProductTagRepository productTagRepository;
    private final ObjectMapper objectMapper;

    public ProductService(ProductRepository productRepository,
                          ProductCodeGenerator productCodeGenerator,
                          RawProductRepository rawProductRepository,
                          ProductTagRepository productTagRepository,
                          ObjectMapper objectMapper) {
        this.productRepository = productRepository;
        this.productCodeGenerator = productCodeGenerator;
        this.rawProductRepository = rawProductRepository;
        this.productTagRepository = productTagRepository;
        this.objectMapper = objectMapper;
    }

    public PageResult<Product> search(Platform platform, Platform excludePlatform, ProductStatus status,
                                      Long categoryId, String sku, String title, String productCode,
                                      int page, int size) {
        return PageResult.from(productRepository.search(
                platform, excludePlatform, status, categoryId,
                blankToNull(sku), blankToNull(title), blankToNull(productCode),
                PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "updatedAt"))
        ));
    }

    public Product get(Long id) {
        return productRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("商品不存在: " + id));
    }

    @Transactional
    public Product create(ProductRequest req) {
        productRepository.findByPlatformAndPlatformProductId(req.getPlatform(), req.getPlatformProductId())
                .ifPresent(p -> {
                    throw new IllegalArgumentException("商品已存在: " + req.getPlatform() + "/" + req.getPlatformProductId());
                });
        Product product = new Product();
        apply(product, req);
        productCodeGenerator.assignIfMissing(product);
        ensureImages(product);
        product.setCreatedBy(currentUsername());
        product.setUpdatedBy(currentUsername());
        if (product.getStatus() == null) {
            product.setStatus(ProductStatus.CLEANED);
        }
        return productRepository.save(product);
    }

    @Transactional
    public Product update(Long id, ProductRequest req) {
        Product product = get(id);
        apply(product, req);
        productCodeGenerator.assignIfMissing(product);
        ensureImages(product);
        product.setUpdatedBy(currentUsername());
        return productRepository.save(product);
    }

    @Transactional
    public void delete(Long id) {
        if (!productRepository.existsById(id)) {
            throw new IllegalArgumentException("商品不存在: " + id);
        }
        productTagRepository.deleteByProductId(id);
        productRepository.deleteById(id);
    }

    @Transactional
    public int deleteBatch(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return 0;
        }
        int deleted = 0;
        for (Long id : ids) {
            if (id != null && productRepository.existsById(id)) {
                productTagRepository.deleteByProductId(id);
                productRepository.deleteById(id);
                deleted++;
            }
        }
        return deleted;
    }

    /**
     * Return products to 标准化清洗: reset/create RAW as pending, delete product archives.
     * Empty ids → all non-ALIBABA_1688 products (product-management scope).
     */
    @Transactional
    public Map<String, Object> returnToClean(List<Long> ids) {
        List<Product> products;
        if (ids == null || ids.isEmpty()) {
            products = productRepository.findByPlatformNotOrderByIdAsc(Platform.ALIBABA_1688);
        } else {
            products = productRepository.findByIdIn(ids);
        }

        int returned = 0;
        int deleted = 0;
        int skipped = 0;
        List<Map<String, Object>> samples = new ArrayList<>();
        List<Map<String, Object>> skippedSamples = new ArrayList<>();

        for (Product product : products) {
            if (product.getPlatform() == Platform.ALIBABA_1688) {
                skipped++;
                if (skippedSamples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("id", product.getId());
                    s.put("reason", "1688 商品不走产品管理退回");
                    skippedSamples.add(s);
                }
                continue;
            }

            String platformProductId = blankToNull(product.getPlatformProductId());
            if (platformProductId == null) {
                skipped++;
                if (skippedSamples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("id", product.getId());
                    s.put("productCode", product.getProductCode());
                    s.put("reason", "缺少平台商品ID，无法建 RAW");
                    skippedSamples.add(s);
                }
                continue;
            }

            try {
                RawProduct raw = resolveOrCreateRaw(product, platformProductId);
                raw.setStatus(ProductStatus.RAW);
                raw.setErrorMessage(null);
                raw.setProcessedAt(null);
                ensureCleanQueueVisible(raw);
                raw = rawProductRepository.save(raw);

                Long productId = product.getId();
                productTagRepository.deleteByProductId(productId);
                productRepository.deleteById(productId);

                returned++;
                deleted++;
                if (samples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("productId", productId);
                    s.put("productCode", product.getProductCode());
                    s.put("rawId", raw.getId());
                    s.put("platformProductId", platformProductId);
                    samples.add(s);
                }
            } catch (Exception e) {
                skipped++;
                if (skippedSamples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("id", product.getId());
                    s.put("productCode", product.getProductCode());
                    s.put("reason", e.getMessage() != null ? e.getMessage() : "退回失败");
                    skippedSamples.add(s);
                }
            }
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("returned", returned);
        body.put("deleted", deleted);
        body.put("skipped", skipped);
        body.put("requested", products.size());
        body.put("samples", samples);
        body.put("skippedSamples", skippedSamples);
        return body;
    }

    private RawProduct resolveOrCreateRaw(Product product, String platformProductId) {
        if (product.getRawProductId() != null) {
            Optional<RawProduct> byId = rawProductRepository.findById(product.getRawProductId());
            if (byId.isPresent()) {
                return byId.get();
            }
        }
        Optional<RawProduct> byKey = rawProductRepository.findByPlatformAndPlatformProductId(
                product.getPlatform(), platformProductId);
        if (byKey.isPresent()) {
            return byKey.get();
        }

        RawProduct raw = new RawProduct();
        raw.setPlatform(product.getPlatform());
        raw.setPlatformProductId(platformProductId);
        raw.setPayloadJson(buildMinimalPayload(product, platformProductId));
        raw.setJobId(product.getSourceJobId());
        if (product.getPlatform() == Platform.AMAZON) {
            raw.setFromCandidate(true);
            raw.setCandidateSyncedAt(Instant.now());
        }
        return raw;
    }

    private void ensureCleanQueueVisible(RawProduct raw) {
        if (raw.getPlatform() == Platform.AMAZON
                && raw.getCandidateSyncedAt() != null
                && !Boolean.TRUE.equals(raw.getFromCandidate())) {
            raw.setFromCandidate(true);
        }
        if (raw.getPlatform() == Platform.AMAZON && raw.getFromCandidate() == null) {
            raw.setFromCandidate(true);
            if (raw.getCandidateSyncedAt() == null) {
                raw.setCandidateSyncedAt(Instant.now());
            }
        }
    }

    private String buildMinimalPayload(Product product, String platformProductId) {
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("platformProductId", platformProductId);
            payload.put("sku", firstNonBlank(product.getSku(), platformProductId));
            payload.put("title", firstNonBlank(product.getTitle(), platformProductId));
            payload.put("copywriting", product.getCopywriting());
            payload.put("price", product.getPrice());
            payload.put("currency", firstNonBlank(product.getCurrency(), "USD"));
            payload.put("size", product.getSize());
            payload.put("color", product.getColor());
            payload.put("weight", product.getWeight());
            payload.put("weightUnit", product.getWeightUnit());
            payload.put("productUrl", product.getProductUrl());
            payload.put("purchaseUrl", product.getPurchaseUrl());
            List<String> images = ImageUrls.parse(product.getImagesJson());
            if (!images.isEmpty()) {
                payload.put("imageUrls", images);
                payload.put("imagesJson", ImageUrls.toJson(images));
            }
            Map<String, Object> attrs = new LinkedHashMap<>();
            attrs.put("source", "product-return-to-clean");
            attrs.put("fromProductId", product.getId());
            attrs.put("fromProductCode", product.getProductCode());
            if (product.getPlatform() == Platform.AMAZON) {
                attrs.put("fromCandidate", true);
            }
            payload.put("attrs", attrs);
            return objectMapper.writeValueAsString(payload);
        } catch (Exception e) {
            throw new IllegalArgumentException("构建 RAW payload 失败: " + e.getMessage(), e);
        }
    }

    private void apply(Product product, ProductRequest req) {
        product.setSku(req.getSku());
        product.setPlatform(req.getPlatform());
        product.setPlatformProductId(req.getPlatformProductId());
        product.setCategoryId(req.getCategoryId());
        product.setTitle(req.getTitle());
        product.setCopywriting(req.getCopywriting());
        product.setPrice(req.getPrice());
        product.setCurrency(req.getCurrency());
        product.setSize(req.getSize());
        product.setColor(req.getColor());
        product.setWeight(req.getWeight());
        product.setWeightUnit(req.getWeightUnit());
        product.setProductUrl(req.getProductUrl());
        product.setPurchaseUrl(req.getPurchaseUrl());
        List<String> urls = ImageUrls.fromRequest(req.getImageUrls(), req.getImagesJson());
        product.setImagesJson(ImageUrls.toJson(urls));
        product.setAttrsJson(req.getAttrsJson());
        product.setTagsText(req.getTagsText());
        if (req.getStatus() != null) {
            product.setStatus(req.getStatus());
        }
    }

    private void ensureImages(Product product) {
        String seed = product.getProductCode() != null ? product.getProductCode() : product.getPlatformProductId();
        product.setImagesJson(ImageUrls.ensureJsonWithPlaceholders(product.getImagesJson(), seed, 3));
    }

    private String currentUsername() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof UserPrincipal principal) {
            return principal.getUsername();
        }
        return "system";
    }

    private String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static String firstNonBlank(String... values) {
        if (values == null) return null;
        for (String v : values) {
            if (v != null && !v.isBlank()) return v.trim();
        }
        return null;
    }
}
