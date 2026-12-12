package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageAverageHash;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.crawl.AmazonMarketplaces;
import com.rgt.dms.crawl.CollectedItem;
import com.rgt.dms.domain.entity.CandidateItem;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.domain.enums.SelectionGrade;
import com.rgt.dms.dto.CandidateItemRequest;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.CandidateItemRepository;
import com.rgt.dms.repository.RawProductRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

@Service
public class CandidateItemService {

    private static final Logger log = LoggerFactory.getLogger(CandidateItemService.class);
    private static final int VISUAL_HASH_THRESHOLD = 8;

    private final CandidateItemRepository candidateItemRepository;
    private final ListingHistory history;
    private final PickArchive archive;

    void archiveGrade(CandidateItem item) {
        archive.record(item, null);
    }
    private final RawProductRepository rawProductRepository;
    private final ObjectMapper objectMapper;

    public CandidateItemService(CandidateItemRepository candidateItemRepository,
                                RawProductRepository rawProductRepository,
                                ObjectMapper objectMapper, ListingHistory history, PickArchive archive) {
        this.archive = archive;
        this.history = history;
        this.candidateItemRepository = candidateItemRepository;
        this.rawProductRepository = rawProductRepository;
        this.objectMapper = objectMapper;
    }

    public PageResult<CandidateItem> search(Platform platform, String q, SelectionGrade grade, int page, int size) {
        return search(platform, q, grade, false, null, false, null, page, size);
    }

    public PageResult<CandidateItem> search(Platform platform, String q, SelectionGrade grade,
                                            boolean withImage, int page, int size) {
        return search(platform, q, grade, withImage, null, false, null, page, size);
    }

    public PageResult<CandidateItem> search(Platform platform, String q, SelectionGrade grade,
                                            boolean withImage, String visualGroup, boolean onlyGrouped, String keyword,
                                            int page, int size) {
        var pageable = PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100));
        return PageResult.from(find(platform, q, grade, withImage, visualGroup, onlyGrouped, keyword, pageable));
    }

    public PageResult<CandidateItem> search(Platform platform, String q, int page, int size) {
        return search(platform, q, null, false, null, false, null, page, size);
    }

    public List<Long> selectionIds(Platform platform, String q, SelectionGrade grade, String keyword) {
        return candidateItemRepository.searchIds(platform, searchPattern(q), searchId(q), grade,
                grade == SelectionGrade.PENDING, true, null, normalizedKeyword(keyword), false);
    }

    public record SelectionKeywordGroup(String keyword, List<Long> ids) {}

    @Transactional(readOnly = true)
    public List<SelectionKeywordGroup> selectionKeywordGroups(List<Long> ids, List<String> keywords) {
        Map<Long, CandidateItem> items = new HashMap<>();
        List<Long> unique = new ArrayList<>(new LinkedHashSet<>(ids));
        for (int i = 0; i < unique.size(); i += 500) {
            candidateItemRepository.findAllById(unique.subList(i, Math.min(i + 500, unique.size())))
                    .forEach(item -> items.put(item.getId(), item));
        }
        Map<String, List<Long>> groups = new LinkedHashMap<>();
        for (Long id : unique) {
            CandidateItem item = items.get(id);
            if (item == null) throw new IllegalArgumentException("候选已不存在: " + id);
            String keyword = keywords.stream().filter(term -> item.getSearchKeywords().stream()
                    .anyMatch(term::equalsIgnoreCase)).findFirst().orElseGet(() ->
                    item.getSearchKeywords().stream().sorted(String.CASE_INSENSITIVE_ORDER)
                            .findFirst().orElse("未记录关键词"));
            groups.computeIfAbsent(keyword.toLowerCase(Locale.ROOT), key -> new ArrayList<>()).add(id);
        }
        return groups.entrySet().stream().map(e -> new SelectionKeywordGroup(e.getKey(), e.getValue())).toList();
    }

    List<CandidateItem> withImages(Platform platform, String q, int limit) {
        return find(platform, q, null, true, null, false, null, PageRequest.of(0, limit)).getContent();
    }

    private Page<CandidateItem> find(
            Platform platform, String q, SelectionGrade grade, boolean withImage,
            String visualGroup, boolean onlyGrouped, String keyword, PageRequest pageable) {
        return candidateItemRepository.search(platform, searchPattern(q), searchId(q), grade,
                grade == SelectionGrade.PENDING, withImage, blankToNull(visualGroup), normalizedKeyword(keyword), onlyGrouped, pageable);
    }

    private static String normalizedKeyword(String value) {
        return value == null || value.isBlank() ? null : value.trim().toLowerCase(Locale.ROOT);
    }

    private static String searchPattern(String q) {
        String query = blankToNull(q);
        if (query == null) return null;
        return "%" + query.toLowerCase(Locale.ROOT)
                .replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    private static Long searchId(String q) {
        String query = blankToNull(q);
        if (query == null || !query.matches("(?i)(?:RG-)?[0-9]+")) return null;
        try {
            return Long.valueOf(query.replaceFirst("(?i)^RG-", ""));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    public CandidateItem get(Long id) {
        return candidateItemRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("候选数据不存在"));
    }

    @Transactional
    public CandidateItem create(CandidateItemRequest req) {
        CandidateItem item = new CandidateItem();
        apply(item, req);
        if (item.getPlatform()==Platform.AMAZON && item.getReferenceAsin()!=null)
            history.remember(item.getSite(),item.getReferenceAsin());
        return candidateItemRepository.save(item);
    }

    @Transactional
    public CandidateItem update(Long id, CandidateItemRequest req) {
        CandidateItem item = get(id);
        apply(item, req);
        if (item.getPlatform()==Platform.AMAZON && item.getReferenceAsin()!=null)
            history.remember(item.getSite(),item.getReferenceAsin());
        return candidateItemRepository.save(item);
    }

    @Transactional
    public void delete(Long id) {
        if (!candidateItemRepository.existsById(id)) {
            throw new IllegalArgumentException("候选数据不存在");
        }
        candidateItemRepository.deleteById(id);
    }

    @Transactional
    public long deleteByPlatform(Platform platform) {
        if (platform == null) {
            throw new IllegalArgumentException("平台不能为空");
        }
        return candidateItemRepository.deleteByPlatform(platform);
    }

    @Transactional
    public int deleteBatch(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return 0;
        }
        int deleted = 0;
        for (Long id : ids) {
            if (id != null && candidateItemRepository.existsById(id)) {
                candidateItemRepository.deleteById(id);
                deleted++;
            }
        }
        return deleted;
    }

    @Transactional
    public long deleteAllItems() {
        long count = candidateItemRepository.count();
        if (count > 0) {
            candidateItemRepository.deleteAllInBatch();
        }
        return count;
    }

    @Transactional
    public CandidateItem updateGrade(Long id, SelectionGrade grade, String note) {
        if (grade == null) {
            throw new IllegalArgumentException("评级不能为空");
        }
        CandidateItem item = get(id);
        item.setSelectionGrade(grade);
        String trimmed = note == null ? null : note.trim();
        item.setSelectionNote(trimmed == null || trimmed.isEmpty() ? null : trimmed);
        item.setSelectionCheckedAt(Instant.now());
        archiveGrade(item);
        if (item.getPlatform()==Platform.AMAZON && item.getReferenceAsin()!=null)
            history.remember(item.getSite(),item.getReferenceAsin());
        return candidateItemRepository.save(item);
    }

    private static final List<String> RULE_DQ_NOTES = List.of(
            "命中禁售/危险品类关键词",
            "命中品牌或IP仿牌风险",
            "疑似液体/喷雾，不适合空运直发",
            "偏离家居收纳/浴室/防护/清洁/窗帘方向",
            "命中刀具/武器相关",
            "命中化妆品本体禁售",
            "命中药品相关禁售"
    );

    /**
     * Bulk-mark PENDING (and null-grade) candidates as DISQUALIFIED by home-direction / ban rules.
     * Re-evaluates prior rule-based DISQUALIFIED notes so tightened rules can restore PENDING.
     */
    /**
     * Cluster candidates by main-image identity / aHash similarity into G01… labels.
     * Singletons are left unlabeled. When dryRun=false, clears prior groups on the
     * platform (or all) then writes new codes.
     */
    @Transactional
    public Map<String, Object> analyzeVisualGroups(Platform platform, boolean dryRun, Integer threshold) {
        int hamThreshold = threshold == null ? VISUAL_HASH_THRESHOLD : Math.max(0, Math.min(32, threshold));
        List<CandidateItem> items = platform == null
                ? candidateItemRepository.findAllWithMainImageOrderByIdAsc()
                : candidateItemRepository.findByPlatformAndMainImageUrlIsNotNullOrderByIdAsc(platform);

        int scanned = items.size();
        int hashed = 0;
        int hashFailed = 0;
        long[] hashes = new long[scanned];
        boolean[] hasHash = new boolean[scanned];
        String[] cdnIds = new String[scanned];
        for (int i = 0; i < scanned; i++) {
            cdnIds[i] = ImageAverageHash.amazonImageId(items.get(i).getMainImageUrl());
        }
        int workers = Math.min(4, Math.max(1, scanned));
        ExecutorService pool = Executors.newFixedThreadPool(workers);
        try {
            List<Future<Long>> futures = new ArrayList<>(scanned);
            for (int i = 0; i < scanned; i++) {
                final int idx = i;
                String url = items.get(i).getMainImageUrl();
                futures.add(pool.submit(() -> {
                    try {
                        return ImageAverageHash.computeFromUrl(url);
                    } catch (Exception e) {
                        log.debug("visual hash failed id={}: {}", items.get(idx).getId(), e.getMessage());
                        return null;
                    }
                }));
            }
            for (int i = 0; i < scanned; i++) {
                try {
                    Long h = futures.get(i).get(120, TimeUnit.SECONDS);
                    if (h != null) {
                        hashes[i] = h;
                        hasHash[i] = true;
                        hashed++;
                    } else {
                        hashFailed++;
                    }
                } catch (Exception e) {
                    hashFailed++;
                }
            }
        } finally {
            pool.shutdownNow();
        }

        int[] parent = new int[scanned];
        for (int i = 0; i < scanned; i++) parent[i] = i;

        // Exact CDN image id
        Map<String, Integer> firstByCdn = new HashMap<>();
        for (int i = 0; i < scanned; i++) {
            String cdn = cdnIds[i];
            if (cdn == null || cdn.isBlank()) continue;
            Integer prev = firstByCdn.putIfAbsent(cdn, i);
            if (prev != null) union(parent, prev, i);
        }

        // aHash near-duplicates (O(n^2); fine for hundreds of candidates)
        for (int i = 0; i < scanned; i++) {
            if (!hasHash[i]) continue;
            for (int j = i + 1; j < scanned; j++) {
                if (!hasHash[j]) continue;
                if (ImageAverageHash.hamming(hashes[i], hashes[j]) <= hamThreshold) {
                    union(parent, i, j);
                }
            }
        }

        Map<Integer, List<Integer>> clusters = new LinkedHashMap<>();
        for (int i = 0; i < scanned; i++) {
            int root = find(parent, i);
            clusters.computeIfAbsent(root, k -> new ArrayList<>()).add(i);
        }

        List<List<Integer>> multi = clusters.values().stream()
                .filter(list -> list.size() > 1)
                .sorted(Comparator.<List<Integer>>comparingInt(List::size).reversed()
                        .thenComparingInt(list -> list.get(0)))
                .toList();

        List<Map<String, Object>> groups = new ArrayList<>();
        Map<Long, String> assign = new LinkedHashMap<>();
        int groupedItemCount = 0;
        for (int g = 0; g < multi.size(); g++) {
            List<Integer> idxs = multi.get(g);
            String code = String.format(Locale.ROOT, "G%02d", g + 1);
            List<Long> ids = new ArrayList<>();
            List<String> asins = new ArrayList<>();
            List<String> titles = new ArrayList<>();
            String representativeImage = null;
            for (int idx : idxs) {
                CandidateItem item = items.get(idx);
                ids.add(item.getId());
                if (item.getReferenceAsin() != null) asins.add(item.getReferenceAsin());
                titles.add(item.getTitle());
                if (representativeImage == null) representativeImage = item.getMainImageUrl();
                assign.put(item.getId(), code);
            }
            groupedItemCount += idxs.size();
            Map<String, Object> group = new LinkedHashMap<>();
            group.put("code", code);
            group.put("size", idxs.size());
            group.put("ids", ids);
            group.put("asins", asins);
            group.put("titles", titles.stream().limit(8).toList());
            group.put("imageUrl", representativeImage);
            groups.add(group);
        }

        if (!dryRun) {
            candidateItemRepository.clearVisualGroups(platform);
            if (!assign.isEmpty()) {
                List<CandidateItem> toSave = candidateItemRepository.lockByIds(assign.keySet());
                for (CandidateItem item : toSave) {
                    item.setVisualGroup(assign.get(item.getId()));
                }
                candidateItemRepository.saveAll(toSave);
            }
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("platform", platform == null ? null : platform.name());
        body.put("dryRun", dryRun);
        body.put("threshold", hamThreshold);
        body.put("scanned", scanned);
        body.put("hashed", hashed);
        body.put("hashFailed", hashFailed);
        body.put("groupCount", groups.size());
        body.put("groupedItemCount", groupedItemCount);
        body.put("groups", groups);
        return body;
    }

    @Transactional
    public Map<String, Object> clearVisualGroups(Platform platform) {
        int cleared = candidateItemRepository.clearVisualGroups(platform);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("platform", platform == null ? null : platform.name());
        body.put("cleared", cleared);
        return body;
    }

    /**
     * Sync QUALIFIED candidates into 标准化清洗 as AMAZON RawProduct(RAW),
     * then delete successfully synced candidates (move semantics).
     * Non-qualified / missing ASIN / already-cleaned RAW are skipped and kept.
     */
    @Transactional
    public Map<String, Object> syncQualifiedToClean(List<Long> ids) {
        List<CandidateItem> candidates;
        if (ids == null || ids.isEmpty()) {
            candidates = candidateItemRepository.findBySelectionGradeOrderByIdAsc(SelectionGrade.QUALIFIED);
        } else {
            candidates = candidateItemRepository.findByIdInAndSelectionGrade(ids, SelectionGrade.QUALIFIED);
        }

        int synced = 0;
        int skipped = 0;
        List<Long> successIds = new ArrayList<>();
        List<Map<String, Object>> samples = new ArrayList<>();
        List<Map<String, Object>> skippedSamples = new ArrayList<>();

        // Count requested but non-qualified when ids provided
        if (ids != null && !ids.isEmpty()) {
            Set<Long> qualifiedIds = new LinkedHashSet<>();
            for (CandidateItem c : candidates) {
                if (c.getId() != null) qualifiedIds.add(c.getId());
            }
            for (Long id : ids) {
                if (id == null || qualifiedIds.contains(id)) continue;
                skipped++;
                if (skippedSamples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("id", id);
                    s.put("reason", "非审核通过，已跳过");
                    skippedSamples.add(s);
                }
            }
        }

        for (CandidateItem item : candidates) {
            String asin = blankToNull(item.getReferenceAsin());
            if (asin == null) asin = blankToNull(item.getDi());
            if (asin == null) {
                skipped++;
                if (skippedSamples.size() < 20) {
                    Map<String, Object> s = new LinkedHashMap<>();
                    s.put("id", item.getId());
                    s.put("reason", "缺少 ASIN");
                    skippedSamples.add(s);
                }
                continue;
            }
            asin = asin.trim().toUpperCase(Locale.ROOT);

            Optional<RawProduct> existingOpt =
                    rawProductRepository.findByPlatformAndPlatformProductId(Platform.AMAZON, asin);
            if (existingOpt.isPresent()) {
                RawProduct existing = existingOpt.get();
                if (existing.getDirectCapturedAt() != null
                        || existing.getStatus() == ProductStatus.CLEANING
                        || existing.getStatus() == ProductStatus.CLEANED
                        || existing.getStatus() == ProductStatus.TAGGED
                        || existing.getStatus() == ProductStatus.PUBLISHED) {
                    skipped++;
                    if (skippedSamples.size() < 20) {
                        Map<String, Object> s = new LinkedHashMap<>();
                        s.put("id", item.getId());
                        s.put("asin", asin);
                        s.put("reason", existing.getDirectCapturedAt() != null ? "已单抓，保留详情页数据" : "RAW 已清洗，已跳过");
                        skippedSamples.add(s);
                    }
                    continue;
                }
            }

            String payload = buildCleanPayloadFromCandidate(item, asin);
            RawProduct raw = existingOpt.orElseGet(RawProduct::new);
            raw.setPlatform(Platform.AMAZON);
            raw.setPlatformProductId(asin);
            raw.setPayloadJson(payload);
            raw.setStatus(ProductStatus.RAW);
            raw.setErrorMessage(null);
            raw.setProcessedAt(null);
            // Keep visible in clean queue (SEARCH allows fromCandidate), but stamp
            // candidateSyncedAt so legacy Amazon→candidate backfill will not touch it.
            raw.setFromCandidate(true);
            raw.setCandidateSyncedAt(Instant.now());
            raw.setJobId(null);
            raw = rawProductRepository.save(raw);
            archive.record(item, raw.getId());

            if (item.getId() != null) {
                successIds.add(item.getId());
            }
            synced++;
            if (samples.size() < 20) {
                Map<String, Object> s = new LinkedHashMap<>();
                s.put("candidateId", item.getId());
                s.put("rawId", raw.getId());
                s.put("asin", asin);
                samples.add(s);
            }
        }

        int deleted = 0;
        if (!successIds.isEmpty()) {
            deleted = deleteBatch(successIds);
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("synced", synced);
        body.put("deleted", deleted);
        body.put("skipped", skipped);
        body.put("requested", ids == null || ids.isEmpty() ? candidates.size() : ids.size());
        body.put("qualifiedMatched", candidates.size());
        body.put("samples", samples);
        body.put("skippedSamples", skippedSamples);
        return body;
    }

    private String buildCleanPayloadFromCandidate(CandidateItem item, String asin) {
        Map<String, Object> snapshot = readSourceSnapshot(item.getSourceDataJson());
        List<String> images = new ArrayList<>();
        Object imageUrls = snapshot.get("imageUrls");
        if (imageUrls instanceof List<?> list) {
            for (Object o : list) {
                if (o != null && !String.valueOf(o).isBlank()) images.add(String.valueOf(o).trim());
            }
        }
        if (images.isEmpty() && blankToNull(item.getMainImageUrl()) != null) {
            images.add(item.getMainImageUrl().trim());
        }
        images = ImageUrls.normalize(images);

        Map<String, Object> attrs = new LinkedHashMap<>();
        Object snapAttrs = snapshot.get("attrs");
        if (snapAttrs instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> e : map.entrySet()) {
                if (e.getKey() != null) attrs.put(String.valueOf(e.getKey()), e.getValue());
            }
        }
        String site = blankToNull(item.getSite());
        if (site == null) site = blankToNull(asString(snapshot.get("site")));
        if (site != null) attrs.put("site", site);
        if (blankToNull(item.getCategory()) != null) {
            attrs.putIfAbsent("category", item.getCategory());
        }
        Object categoryPath = snapshot.get("categoryPath");
        if (categoryPath != null) {
            attrs.put("categoryPath", categoryPath);
            attrs.put("amazonCategoryPath", categoryPath);
        }
        attrs.put("source", "candidate-qualified");
        if (!item.getSearchKeywords().isEmpty()) attrs.put("searchKeywords", item.getSearchKeywords());
        attrs.put("fromCandidate", true);
        attrs.put("candidateId", item.getId());

        String productUrl = blankToNull(item.getLinkUrl());
        if (productUrl == null) productUrl = blankToNull(asString(snapshot.get("productUrl")));
        if (productUrl == null) {
            productUrl = AmazonMarketplaces.productUrlPrefix(site) + asin;
        }

        BigDecimal price = null;
        Object priceObj = snapshot.get("price");
        if (priceObj instanceof Number n) {
            price = BigDecimal.valueOf(n.doubleValue());
        } else if (priceObj != null && !String.valueOf(priceObj).isBlank()) {
            try {
                price = new BigDecimal(String.valueOf(priceObj).trim());
            } catch (Exception ignored) {
                /* leave null */
            }
        }
        String currency = blankToNull(asString(snapshot.get("currency")));
        if (currency == null) currency = "USD";

        String title = blankToNull(item.getTitle());
        if (title == null) title = blankToNull(asString(snapshot.get("title")));
        if (title == null) title = "Amazon-" + asin;

        try {
            CollectedItem collected = CollectedItem.builder()
                    .platformProductId(asin)
                    .sku(asin)
                    .title(title)
                    .copywriting(blankToNull(asString(snapshot.get("copywriting"))))
                    .price(price)
                    .currency(currency)
                    .size(blankToNull(asString(snapshot.get("size"))))
                    .color(blankToNull(asString(snapshot.get("color"))))
                    .productUrl(productUrl)
                    .purchaseUrl(blankToNull(asString(snapshot.get("purchaseUrl"))))
                    .imagesJson(images.isEmpty() ? null : ImageUrls.toJson(images))
                    .attrs(attrs)
                    .build();
            return objectMapper.writeValueAsString(collected);
        } catch (Exception e) {
            throw new IllegalArgumentException("候选同步 payload 序列化失败: " + e.getMessage(), e);
        }
    }

    private Map<String, Object> readSourceSnapshot(String sourceDataJson) {
        if (sourceDataJson == null || sourceDataJson.isBlank()) return Map.of();
        try {
            Object parsed = objectMapper.readValue(sourceDataJson, Object.class);
            if (parsed instanceof Map<?, ?> map) {
                Map<String, Object> out = new LinkedHashMap<>();
                for (Map.Entry<?, ?> e : map.entrySet()) {
                    if (e.getKey() != null) out.put(String.valueOf(e.getKey()), e.getValue());
                }
                return out;
            }
        } catch (Exception e) {
            log.debug("sourceDataJson parse failed: {}", e.getMessage());
        }
        return Map.of();
    }

    private static int find(int[] parent, int x) {
        while (parent[x] != x) {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        return x;
    }

    private static void union(int[] parent, int a, int b) {
        int ra = find(parent, a);
        int rb = find(parent, b);
        if (ra != rb) parent[rb] = ra;
    }

    @Transactional
    public Map<String, Object> ruleDisqualify(Platform platform, boolean dryRun) {
        Platform target = platform == null ? Platform.AMAZON : platform;
        List<CandidateItem> pending = new ArrayList<>(candidateItemRepository.findPendingForRuleDisqualify(
                target, SelectionGrade.PENDING));
        pending.addAll(candidateItemRepository.findByPlatformAndGradeAndNotes(
                target, SelectionGrade.DISQUALIFIED, RULE_DQ_NOTES));
        int scanned = pending.size();
        int disqualified = 0;
        int restored = 0;
        List<Map<String, Object>> samples = new ArrayList<>();
        List<CandidateItem> toSave = new ArrayList<>();
        Instant now = Instant.now();
        for (CandidateItem item : pending) {
            String text = CandidateHomeSelectionRules.blob(
                    item.getTitle(), item.getCategory(), item.getProductDirection(), item.getImageNote());
            String reason = CandidateHomeSelectionRules.disqualifyReason(text);
            boolean wasRuleDq = item.getSelectionGrade() == SelectionGrade.DISQUALIFIED
                    && item.getSelectionNote() != null
                    && RULE_DQ_NOTES.contains(item.getSelectionNote());
            if (reason == null) {
                if (wasRuleDq) {
                    restored++;
                    if (!dryRun) {
                        item.setSelectionGrade(SelectionGrade.PENDING);
                        item.setSelectionNote(null);
                        item.setSelectionCheckedAt(null);
                        toSave.add(item);
                    }
                }
                continue;
            }
            disqualified++;
            if (samples.size() < 20) {
                Map<String, Object> sample = new LinkedHashMap<>();
                sample.put("id", item.getId());
                sample.put("asin", item.getReferenceAsin());
                sample.put("title", item.getTitle());
                sample.put("reason", reason);
                samples.add(sample);
            }
            if (!dryRun) {
                item.setSelectionGrade(SelectionGrade.DISQUALIFIED);
                item.setSelectionNote(reason);
                item.setSelectionCheckedAt(now);
                toSave.add(item);
            }
        }
        if (!toSave.isEmpty()) {
            toSave.forEach(this::archiveGrade);
            candidateItemRepository.saveAll(toSave);
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("platform", target.name());
        body.put("dryRun", dryRun);
        body.put("scanned", scanned);
        body.put("disqualified", disqualified);
        body.put("restoredPending", restored);
        body.put("keptPending", scanned - disqualified);
        body.put("samples", samples);
        return body;
    }

    private void apply(CandidateItem item, CandidateItemRequest req) {
        item.setPlatform(req.getPlatform());
        item.setDi(blankToNull(req.getDi()));
        item.setMainImageUrl(blankToNull(req.getMainImageUrl()));
        item.setImageNote(blankToNull(req.getImageNote()));
        item.setImageSourceUrl(blankToNull(req.getImageSourceUrl()));
        item.setLinkUrl(blankToNull(req.getLinkUrl()));
        item.setTitle(req.getTitle().trim());
        item.setCategory(blankToNull(req.getCategory()));
        item.setReferenceAsin(blankToNull(req.getReferenceAsin()));
        item.setSite(blankToNull(req.getSite()));
        item.setProductDirection(blankToNull(req.getProductDirection()));
    }

    static String amazonSite(ExtensionIngestRequest request) {
        Map<String, Object> attrs = request.getAttrs() == null ? Map.of() : request.getAttrs();
        String site = blankToNull(asString(attrs.get("site")));
        String productUrl = blankToNull(request.getProductUrl());
        if (productUrl != null) return AmazonMarketplaces.siteFromHostOrUrl(productUrl);
        String searchUrl = blankToNull(asString(attrs.get("searchUrl")));
        return searchUrl != null ? AmazonMarketplaces.siteFromHostOrUrl(searchUrl) : AmazonMarketplaces.normalizeSite(site);
    }

    @Transactional
    public Optional<CandidateItem> findAmazonCandidate(ExtensionIngestRequest request) {
        String asin = request.getPlatformProductId().trim().toUpperCase(Locale.ROOT);
        return candidateItemRepository.findFirstByPlatformAndSiteAndReferenceAsinOrderByIdDesc(
                        Platform.AMAZON, amazonSite(request), asin);
    }

    @Transactional
    public List<String> recordSearchHits(String site, Collection<String> asins, String keyword) {
        if (site == null || site.isBlank()) throw new IllegalArgumentException("缺少 Amazon 站点");
        if (asins==null || asins.isEmpty()) return List.of();
        String market = AmazonMarketplaces.normalizeSite(site);
        List<String> matched = new ArrayList<>();
        // Lock matches in a consistent order across overlapping page requests.
        for (String asin : existingAmazonAsins(market, asins).stream().distinct().sorted().toList()) {
            candidateItemRepository.findFirstByPlatformAndSiteAndReferenceAsinOrderByIdDesc(Platform.AMAZON, market, asin)
                    .ifPresent(item -> {
                        item.addSearchKeyword(keyword);
                        matched.add(asin);
                    });
        }
        for(String hit : history.hits(market,asins.stream().filter(java.util.Objects::nonNull).toList()))
            if (!matched.contains(hit)) matched.add(hit);
        return matched;
    }

    @Transactional(readOnly = true)
    public List<String> existingAmazonAsins(String site, Collection<String> asins) {
        if (asins == null || asins.isEmpty()) return List.of();
        Set<String> normalized = new LinkedHashSet<>();
        for (String raw : asins) {
            String asin = blankToNull(raw);
            if (asin == null) continue;
            normalized.add(asin.trim().toUpperCase(Locale.ROOT));
        }
        if (normalized.isEmpty()) return List.of();
        String normalizedSite = site == null || site.isBlank()
                ? null
                : AmazonMarketplaces.normalizeSite(site);
        var ids = new LinkedHashSet<>(candidateItemRepository.findExistingReferenceAsins(Platform.AMAZON, normalizedSite, normalized));
        ids.addAll(history.hits(normalizedSite, normalized));
        return List.copyOf(ids);
    }

    /**
     * Upsert Amazon extension scrape into 候选数据 by marketplace and ASIN.
     * Does not overwrite an existing human selection grade.
     */
    @Transactional
    public CandidateItem upsertFromAmazonIngest(ExtensionIngestRequest req) {
        return saveAmazonCandidate(req, Instant.now(), false);
    }

    @Transactional
    public CandidateItem backfillAmazonCandidate(ExtensionIngestRequest req, Instant capturedAt) {
        return saveAmazonCandidate(req, capturedAt, true);
    }

    private CandidateItem saveAmazonCandidate(ExtensionIngestRequest req, Instant capturedAt, boolean backfill) {
        if (req == null || req.getPlatform() != Platform.AMAZON) {
            throw new IllegalArgumentException("仅支持亚马逊入库同步候选");
        }
        String rawAsin = blankToNull(req.getPlatformProductId());
        if (rawAsin == null) {
            throw new IllegalArgumentException("缺少 ASIN");
        }
        final String asin = rawAsin.trim().toUpperCase(Locale.ROOT);

        String title = blankToNull(req.getTitle());
        if (title == null) {
            title = "Amazon-" + asin;
        }

        List<String> images = ImageUrls.fromRequest(req.getImageUrls(), req.getImagesJson());
        String mainImage = images.isEmpty() ? null : images.get(0);
        Map<String, Object> attrs = req.getAttrs() == null ? Map.of() : req.getAttrs();

        String site = amazonSite(req);

        String category = categoryFrom(req.getCategoryPath(), attrs);
        String brand = blankToNull(asString(attrs.get("brand")));
        String gradeLabel = listingGradeLabel(asString(attrs.get("listingGrade")));
        String productDirection = brand != null ? brand : gradeLabel;

        String imageNote = buildAmazonImageNote(attrs, req.getPrice(), req.getCurrency());
        String linkUrl = blankToNull(req.getProductUrl());
        if (linkUrl == null) {
            linkUrl = AmazonMarketplaces.productUrlPrefix(site) + asin;
        }

        CandidateItem item = findAmazonCandidate(req).orElseGet(CandidateItem::new);
        item.addSearchKeyword(keywordFrom(attrs));
        boolean isNew = item.getId() == null;
        if (backfill && !isNew) {
            if (blankToNull(item.getSourceDataJson()) == null) {
                item.setSourceDataJson(buildAmazonSourceData(req, asin, site, title, images, attrs, capturedAt));
            }
            if (blankToNull(item.getMainImageUrl()) == null) item.setMainImageUrl(mainImage);
            if (blankToNull(item.getImageSourceUrl()) == null
                    && mainImage != null && mainImage.equals(item.getMainImageUrl())) item.setImageSourceUrl(mainImage);
            if (blankToNull(item.getLinkUrl()) == null) item.setLinkUrl(linkUrl);
            if (blankToNull(item.getSite()) == null) item.setSite(site);
            if (blankToNull(item.getCategory()) == null) item.setCategory(truncate(category, 200));
            history.remember(item.getSite(),item.getReferenceAsin());
            return candidateItemRepository.save(item);
        }

        item.setPlatform(Platform.AMAZON);
        item.setReferenceAsin(asin);
        item.setDi(asin);
        item.setTitle(title.length() > 500 ? title.substring(0, 500) : title);
        item.setMainImageUrl(mainImage);
        item.setImageSourceUrl(mainImage);
        item.setLinkUrl(linkUrl);
        item.setSite(site);
        item.setCategory(truncate(category, 200));
        item.setProductDirection(truncate(productDirection, 200));
        item.setImageNote(truncate(imageNote, 200));
        item.setSourceDataJson(buildAmazonSourceData(req, asin, site, title, images, attrs, capturedAt));
        if (isNew) {
            item.setSelectionGrade(SelectionGrade.PENDING);
        }
        if (item.getPlatform()==Platform.AMAZON && item.getReferenceAsin()!=null)
            history.remember(item.getSite(),item.getReferenceAsin());
        return candidateItemRepository.save(item);
    }

    static String keywordFrom(Map<?, ?> attrs) {
        if (attrs.get("keyword") instanceof String term && !term.isBlank()) return term;
        if (!(attrs.get("searchUrl") instanceof String url)) return null;
        try {
            var uri = java.net.URI.create(url);
            if (uri.getRawQuery() == null) return null;
            for (String part : uri.getRawQuery().split("&")) {
                if (part.startsWith("k=")) return java.net.URLDecoder.decode(part.substring(2), java.nio.charset.StandardCharsets.UTF_8);
            }
        } catch (IllegalArgumentException ignored) {
            // A malformed legacy URL has no reliable keyword.
        }
        return null;
    }

    @Transactional
    public long backfillKeywordPage(long afterId) {
        List<Long> ids = candidateItemRepository.keywordBackfillIds(Platform.AMAZON, afterId, PageRequest.of(0, 100));
        if (ids.isEmpty()) return 0;
        for (CandidateItem item : candidateItemRepository.lockByIds(ids)) {
            Object attrs = readSourceSnapshot(item.getSourceDataJson()).get("attrs");
            if (attrs instanceof Map<?, ?> fields) item.addSearchKeyword(keywordFrom(fields));
        }
        return ids.get(ids.size() - 1);
    }

    private String buildAmazonSourceData(ExtensionIngestRequest req, String asin, String site, String title,
                                        List<String> images, Map<String, Object> attrs, Instant capturedAt) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("schemaVersion", 1);
        snapshot.put("capturedAt", capturedAt);
        snapshot.put("source", blankToNull(req.getSource()) == null ? "amazon-scrape" : req.getSource().trim());
        snapshot.put("asin", asin);
        snapshot.put("site", site);
        snapshot.put("title", title);
        snapshot.put("price", req.getPrice());
        snapshot.put("currency", blankToNull(req.getCurrency()) == null ? "USD" : req.getCurrency().trim().toUpperCase(Locale.ROOT));
        snapshot.put("sku", req.getSku());
        snapshot.put("copywriting", req.getCopywriting());
        snapshot.put("size", req.getSize());
        snapshot.put("color", req.getColor());
        snapshot.put("weight", req.getWeight());
        snapshot.put("weightUnit", req.getWeightUnit());
        snapshot.put("availability", req.getAvailability());
        snapshot.put("selectedVariant", req.getSelectedVariant());
        snapshot.put("productUrl", req.getProductUrl());
        snapshot.put("purchaseUrl", req.getPurchaseUrl());
        snapshot.put("categoryPath", req.getCategoryPath());
        snapshot.put("imageUrls", images);
        snapshot.put("attrs", attrs);
        try {
            return objectMapper.writeValueAsString(snapshot);
        } catch (Exception e) {
            throw new IllegalArgumentException("亚马逊采集参数序列化失败: " + e.getMessage(), e);
        }
    }

    private static String buildAmazonImageNote(Map<String, Object> attrs, BigDecimal price, String currency) {
        List<String> bits = new ArrayList<>();
        String brand = blankToNull(asString(attrs.get("brand")));
        if (brand != null) bits.add("品牌:" + brand);
        Object sales = attrs.get("sales30dParent");
        if (sales != null && !String.valueOf(sales).isBlank()) {
            bits.add("销量:" + sales);
        }
        String fulfillment = blankToNull(asString(attrs.get("fulfillment")));
        if (fulfillment != null) bits.add(fulfillment);
        if (price != null) {
            String cur = blankToNull(currency);
            bits.add((cur == null || "USD".equalsIgnoreCase(cur) ? "$" : cur + " ") + price.stripTrailingZeros().toPlainString());
        }
        String ssStatus = blankToNull(asString(attrs.get("ssStatus")));
        if (ssStatus != null && !"ok".equalsIgnoreCase(ssStatus)) {
            bits.add("SS:" + ssStatus);
        } else if (Boolean.TRUE.equals(attrs.get("sellerSprite"))) {
            bits.add("SS已抓");
        }
        String grade = listingGradeLabel(asString(attrs.get("listingGrade")));
        if (grade != null) bits.add(grade);
        if (bits.isEmpty()) return "亚马逊采集";
        return String.join(" · ", bits);
    }

    private static String listingGradeLabel(String grade) {
        if (grade == null || grade.isBlank()) return null;
        return switch (grade.trim().toLowerCase(Locale.ROOT)) {
            case "recommend" -> "建议铺货";
            case "watch" -> "观察";
            case "skip" -> "不建议";
            default -> grade.trim();
        };
    }

    @SuppressWarnings("unchecked")
    private static String categoryFrom(List<String> categoryPath, Map<String, Object> attrs) {
        List<String> path = categoryPath;
        if (path == null || path.isEmpty()) {
            Object raw = attrs.get("categoryPath");
            if (raw instanceof List<?> list) {
                path = new ArrayList<>();
                for (Object o : list) {
                    if (o != null && !String.valueOf(o).isBlank()) path.add(String.valueOf(o).trim());
                }
            } else if (raw != null && !String.valueOf(raw).isBlank()) {
                return truncate(String.valueOf(raw).trim(), 200);
            }
        }
        if (path == null || path.isEmpty()) {
            Object amazon = attrs.get("amazonCategoryPath");
            if (amazon instanceof List<?> list && !list.isEmpty()) {
                Object last = list.get(list.size() - 1);
                return last == null ? null : truncate(String.valueOf(last).trim(), 200);
            }
        }
        if (path == null || path.isEmpty()) return null;
        return truncate(path.get(path.size() - 1), 200);
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        if (t.isEmpty()) return null;
        return t.length() <= max ? t : t.substring(0, max);
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
