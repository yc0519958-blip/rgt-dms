package com.rgt.dms.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.domain.entity.AiMatchTask;
import com.rgt.dms.domain.entity.ImageSearchMatch;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.AiCollectStatus;
import com.rgt.dms.domain.enums.AiMatchTaskStatus;
import com.rgt.dms.domain.enums.ImageSearchMatchStatus;
import com.rgt.dms.dto.*;
import com.rgt.dms.repository.AiMatchTaskRepository;
import com.rgt.dms.repository.ImageSearchMatchRepository;
import com.rgt.dms.repository.ProductRepository;
import com.rgt.dms.repository.RawProductRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
public class AiMatchService {

    private final AiMatchTaskRepository taskRepository;
    private final RawProductRepository rawProductRepository;
    private final ImageSearchMatchRepository matchRepository;
    private final ProductRepository productRepository;
    private final RawPreviewMapper rawPreviewMapper;
    private final ObjectMapper objectMapper;

    public AiMatchService(AiMatchTaskRepository taskRepository,
                          RawProductRepository rawProductRepository,
                          ImageSearchMatchRepository matchRepository,
                          ProductRepository productRepository,
                          RawPreviewMapper rawPreviewMapper,
                          ObjectMapper objectMapper) {
        this.taskRepository = taskRepository;
        this.rawProductRepository = rawProductRepository;
        this.matchRepository = matchRepository;
        this.productRepository = productRepository;
        this.rawPreviewMapper = rawPreviewMapper;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public AiMatchTaskDto create(Long rawId) {
        RawProduct raw = rawProductRepository.findById(rawId)
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + rawId));
        String asin = raw.getPlatformProductId();
        List<ImageSearchMatch> ingested = matchRepository.findBySourceAsinOrderByMatchRankAscIdAsc(asin).stream()
                .filter(m -> m.getStatus() == ImageSearchMatchStatus.INGESTED)
                .toList();
        if (ingested.isEmpty()) {
            throw new IllegalArgumentException("请先以图搜货并完成 1688 入库，再发送选源任务");
        }

        AiMatchTask task = new AiMatchTask();
        task.setRawId(rawId);
        task.setStatus(AiMatchTaskStatus.PENDING);
        task.setCreatedAt(Instant.now());
        task.setUpdatedAt(Instant.now());
        task = taskRepository.save(task);

        String prompt = buildCursorPrompt(task.getId(), rawId, asin);
        task.setCursorPrompt(prompt);
        task = taskRepository.save(task);
        writeAiCollectStatus(raw, AiCollectStatus.RUNNING, null);
        return toDto(task);
    }

    /** Mark AI采集 as 匹配中 (clipboard path when task create fails or before paste). */
    @Transactional
    public RawProductDetail markRunning(Long rawId) {
        RawProduct raw = rawProductRepository.findById(rawId)
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + rawId));
        writeAiCollectStatus(raw, AiCollectStatus.RUNNING, null);
        return rawPreviewMapper.toDetail(raw);
    }

    /** Apply selection by rawId (no taskId required). */
    @Transactional
    public RawProductDetail applyByRaw(Long rawId, AiMatchResultRequest req) {
        RawProduct raw = rawProductRepository.findById(rawId)
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + rawId));
        SourceSelectionDto selection = buildValidatedSelection(raw, req);
        applySelectionToRaw(raw, selection);
        return rawPreviewMapper.toDetail(raw);
    }

    /** Fail by rawId (no taskId required). */
    @Transactional
    public RawProductDetail failByRaw(Long rawId, String errorMessage) {
        RawProduct raw = rawProductRepository.findById(rawId)
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + rawId));
        String msg = errorMessage == null || errorMessage.isBlank() ? "选源失败" : errorMessage.trim();
        writeAiCollectStatus(raw, AiCollectStatus.FAILED, msg);
        return rawPreviewMapper.toDetail(raw);
    }

    public String buildLocalCursorPrompt(Long rawId, String asin, Long taskId) {
        if (taskId != null) {
            return buildCursorPrompt(taskId, rawId, asin);
        }
        return buildCursorPromptByRaw(rawId, asin);
    }

    @Transactional(readOnly = true)
    public List<AiMatchTaskDto> listPending() {
        return taskRepository.findByStatusOrderByIdAsc(AiMatchTaskStatus.PENDING).stream()
                .map(this::toDto)
                .toList();
    }

    @Transactional(readOnly = true)
    public AiMatchTaskDto latestByRawId(Long rawId) {
        if (rawId == null) {
            return null;
        }
        try {
            return taskRepository.findTopByRawIdOrderByIdDesc(rawId)
                    .map(this::toDto)
                    .orElse(null);
        } catch (Exception e) {
            // Table missing / schema lag should not break RAW detail.
            return null;
        }
    }

    /**
     * List ingested 1688 candidates for display (no task required).
     * Prefer asin; if blank, resolve from rawId.
     */
    @Transactional(readOnly = true)
    public List<AiMatchCandidateDto> listCandidates(String asin, Long rawId) {
        try {
            String key = asin == null ? null : asin.trim();
            if ((key == null || key.isEmpty()) && rawId != null) {
                RawProduct raw = rawProductRepository.findById(rawId).orElse(null);
                if (raw == null) {
                    return List.of();
                }
                key = raw.getPlatformProductId();
            }
            if (key == null || key.isBlank()) {
                return List.of();
            }
            return buildCandidates(key);
        } catch (Exception e) {
            return List.of();
        }
    }

    @Transactional
    public AiMatchTaskDto claim(Long taskId) {
        AiMatchTask task = requireTask(taskId);
        if (task.getStatus() == AiMatchTaskStatus.DONE) {
            throw new IllegalArgumentException("任务已完成，无需领取");
        }
        if (task.getStatus() == AiMatchTaskStatus.FAILED) {
            throw new IllegalArgumentException("任务已失败，请重新创建");
        }
        task.setStatus(AiMatchTaskStatus.RUNNING);
        task.setUpdatedAt(Instant.now());
        task.setErrorMessage(null);
        rawProductRepository.findById(task.getRawId()).ifPresent(raw ->
                writeAiCollectStatus(raw, AiCollectStatus.RUNNING, null));
        return toDto(taskRepository.save(task));
    }

    @Transactional(readOnly = true)
    public AiMatchBundleDto bundle(Long taskId) {
        AiMatchTask task = requireTask(taskId);
        RawProduct raw = rawProductRepository.findById(task.getRawId())
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + task.getRawId()));
        RawProductDetail amazon = rawPreviewMapper.toDetail(raw);
        List<AiMatchCandidateDto> candidates = buildCandidates(raw.getPlatformProductId());
        return AiMatchBundleDto.builder()
                .taskId(task.getId())
                .rawId(raw.getId())
                .amazon(amazon)
                .candidates(candidates)
                .existingSelection(amazon.getSourceSelection())
                .build();
    }

    @Transactional
    public AiMatchTaskDto submitResult(Long taskId, AiMatchResultRequest req) {
        AiMatchTask task = requireTask(taskId);
        if (task.getStatus() == AiMatchTaskStatus.DONE) {
            throw new IllegalArgumentException("任务已完成");
        }
        RawProduct raw = rawProductRepository.findById(task.getRawId())
                .orElseThrow(() -> new IllegalArgumentException("RAW 记录不存在: " + task.getRawId()));

        SourceSelectionDto selection = buildValidatedSelection(raw, req);
        applySelectionToRaw(raw, selection);

        try {
            task.setResultJson(objectMapper.writeValueAsString(selection));
        } catch (Exception e) {
            throw new IllegalArgumentException("结果序列化失败: " + e.getMessage());
        }
        task.setStatus(AiMatchTaskStatus.DONE);
        task.setErrorMessage(null);
        task.setUpdatedAt(Instant.now());
        return toDto(taskRepository.save(task));
    }

    @Transactional
    public AiMatchTaskDto fail(Long taskId, String errorMessage) {
        AiMatchTask task = requireTask(taskId);
        String msg = errorMessage == null || errorMessage.isBlank() ? "选源失败" : errorMessage.trim();
        task.setStatus(AiMatchTaskStatus.FAILED);
        task.setErrorMessage(msg);
        task.setUpdatedAt(Instant.now());
        rawProductRepository.findById(task.getRawId()).ifPresent(raw ->
                writeAiCollectStatus(raw, AiCollectStatus.FAILED, msg));
        return toDto(taskRepository.save(task));
    }

    private SourceSelectionDto buildValidatedSelection(RawProduct raw, AiMatchResultRequest req) {
        ImageSearchMatch match = matchRepository.findById(req.getSelectedMatchId())
                .orElseThrow(() -> new IllegalArgumentException("选中的 match 不存在: " + req.getSelectedMatchId()));
        if (match.getStatus() != ImageSearchMatchStatus.INGESTED) {
            throw new IllegalArgumentException("只能选择已入库的 1688 货源");
        }
        if (!raw.getPlatformProductId().equalsIgnoreCase(match.getSourceAsin())) {
            throw new IllegalArgumentException("选中的 match 与该 RAW 的 ASIN 不匹配");
        }
        String offerId = req.getSelectedOfferId().trim();
        if (!offerId.equals(match.getOfferId())) {
            throw new IllegalArgumentException("selectedOfferId 与 match.offerId 不一致");
        }

        SourceSelectionDto selection = SourceSelectionDto.builder()
                .selectedMatchId(match.getId())
                .selectedOfferId(offerId)
                .purchaseUrl(req.getPurchaseUrl().trim())
                .purchaseSpec(blankToNull(req.getPurchaseSpec()))
                .purchaseSkuId(blankToNull(req.getPurchaseSkuId()))
                .purchaseSpecId(blankToNull(req.getPurchaseSpecId()))
                .purchasePrice(req.getPurchasePrice())
                .purchaseCurrency(blankToNull(req.getPurchaseCurrency()) != null
                        ? req.getPurchaseCurrency().trim() : "CNY")
                .packageWeight(req.getPackageWeight())
                .packageWeightUnit(blankToNull(req.getPackageWeightUnit()) != null
                        ? req.getPackageWeightUnit().trim() : "kg")
                .reason(blankToNull(req.getReason()))
                .build();
        validateSkuAgainstProduct(match, selection);
        return selection;
    }

    /** Read sourceSelection from raw payload for clean pipeline. */
    public SourceSelectionDto readSelection(RawProduct raw) {
        return parseSelectionFromPayload(raw.getPayloadJson());
    }

    private void applySelectionToRaw(RawProduct raw, SourceSelectionDto selection) {
        try {
            JsonNode root = objectMapper.readTree(
                    raw.getPayloadJson() == null || raw.getPayloadJson().isBlank() ? "{}" : raw.getPayloadJson());
            ObjectNode obj = root.isObject() ? (ObjectNode) root : objectMapper.createObjectNode();
            obj.put("purchaseUrl", selection.getPurchaseUrl());
            if (selection.getPackageWeight() != null) {
                obj.put("weight", selection.getPackageWeight());
                obj.put("weightUnit", selection.getPackageWeightUnit() != null
                        ? selection.getPackageWeightUnit() : "kg");
            }
            ObjectNode sel = objectMapper.valueToTree(selection);
            obj.set("sourceSelection", sel);
            obj.put("aiCollectStatus", AiCollectStatus.MATCHED.name());
            obj.put("aiCollectMessage", selection.getReason() != null ? selection.getReason() : "匹配完成");
            if (obj.has("attrs") && obj.get("attrs").isObject()) {
                ((ObjectNode) obj.get("attrs")).set("sourceSelection", sel);
            }
            raw.setPayloadJson(objectMapper.writeValueAsString(obj));
            rawProductRepository.save(raw);
        } catch (Exception e) {
            throw new IllegalArgumentException("写回 RAW 选源失败: " + e.getMessage());
        }
    }

    private void writeAiCollectStatus(RawProduct raw, AiCollectStatus status, String message) {
        try {
            String payload = raw.getPayloadJson();
            JsonNode root = objectMapper.readTree(payload == null || payload.isBlank() ? "{}" : payload);
            ObjectNode obj = root.isObject() ? (ObjectNode) root : objectMapper.createObjectNode();
            obj.put("aiCollectStatus", status.name());
            if (message != null && !message.isBlank()) {
                obj.put("aiCollectMessage", message.trim());
            } else if (status == AiCollectStatus.RUNNING) {
                obj.put("aiCollectMessage", "匹配中");
            } else if (status == AiCollectStatus.UNMATCHED) {
                obj.remove("aiCollectMessage");
            }
            raw.setPayloadJson(objectMapper.writeValueAsString(obj));
            rawProductRepository.save(raw);
        } catch (Exception e) {
            throw new IllegalArgumentException("更新 AI采集状态失败: " + e.getMessage());
        }
    }

    private void validateSkuAgainstProduct(ImageSearchMatch match, SourceSelectionDto selection) {
        if (selection.getPurchaseSkuId() == null && selection.getPurchaseSpecId() == null) {
            return;
        }
        if (match.getLinkedProductId() == null) {
            return;
        }
        Product p = productRepository.findById(match.getLinkedProductId()).orElse(null);
        if (p == null || p.getAttrsJson() == null || p.getAttrsJson().isBlank()) {
            return;
        }
        try {
            JsonNode attrs = objectMapper.readTree(p.getAttrsJson());
            JsonNode skus = attrs.get("skus");
            if (skus == null || !skus.isArray() || skus.isEmpty()) {
                return;
            }
            boolean found = false;
            for (JsonNode sku : skus) {
                String skuId = text(sku, "skuId");
                String specId = text(sku, "specId");
                if (selection.getPurchaseSkuId() != null && selection.getPurchaseSkuId().equals(skuId)) {
                    found = true;
                    break;
                }
                if (selection.getPurchaseSpecId() != null && selection.getPurchaseSpecId().equals(specId)) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                throw new IllegalArgumentException("采购变体不在该 1688 商品的 skus 列表中");
            }
        } catch (IllegalArgumentException ex) {
            throw ex;
        } catch (Exception ignored) {
            /* skip strict check if attrs unreadable */
        }
    }

    private List<AiMatchCandidateDto> buildCandidates(String asin) {
        List<AiMatchCandidateDto> list = new ArrayList<>();
        List<ImageSearchMatch> matches;
        try {
            matches = matchRepository.findBySourceAsinOrderByMatchRankAscIdAsc(asin);
        } catch (Exception e) {
            return List.of();
        }
        for (ImageSearchMatch m : matches) {
            try {
                if (m.getStatus() != ImageSearchMatchStatus.INGESTED) {
                    continue;
                }
                AiMatchCandidateDto.AiMatchCandidateDtoBuilder b = AiMatchCandidateDto.builder()
                        .matchId(m.getId())
                        .matchRank(m.getMatchRank())
                        .offerId(m.getOfferId())
                        .status(m.getStatus())
                        .title(m.getTitle())
                        .imageUrl(m.getImageUrl())
                        .productUrl(m.getProductUrl())
                        .linkedProductId(m.getLinkedProductId());

                if (m.getLinkedProductId() != null) {
                    try {
                        productRepository.findById(m.getLinkedProductId()).ifPresent(p -> {
                            b.linkedProductCode(p.getProductCode());
                            b.price(p.getPrice());
                            b.currency(p.getCurrency());
                            b.weight(p.getWeight());
                            b.weightUnit(p.getWeightUnit());
                            if (p.getTitle() != null && !p.getTitle().isBlank()) {
                                b.title(p.getTitle());
                            }
                            if ((m.getProductUrl() == null || m.getProductUrl().isBlank())
                                    && p.getProductUrl() != null) {
                                b.productUrl(p.getProductUrl());
                            }
                            List<String> images = ImageUrls.parse(p.getImagesJson());
                            if (images.isEmpty() && m.getImageUrl() != null && !m.getImageUrl().isBlank()) {
                                images = List.of(m.getImageUrl());
                            }
                            b.imageUrls(images);
                            if ((m.getImageUrl() == null || m.getImageUrl().isBlank()) && !images.isEmpty()) {
                                b.imageUrl(images.get(0));
                            }
                            enrichFromAttrs(b, p.getAttrsJson());
                        });
                    } catch (Exception ignored) {
                        if (m.getImageUrl() != null && !m.getImageUrl().isBlank()) {
                            b.imageUrls(List.of(m.getImageUrl()));
                        }
                    }
                } else if (m.getImageUrl() != null && !m.getImageUrl().isBlank()) {
                    b.imageUrls(List.of(m.getImageUrl()));
                }
                list.add(b.build());
            } catch (Exception ignored) {
                /* skip bad row */
            }
        }
        return list;
    }

    @SuppressWarnings("unchecked")
    private void enrichFromAttrs(AiMatchCandidateDto.AiMatchCandidateDtoBuilder b, String attrsJson) {
        if (attrsJson == null || attrsJson.isBlank()) {
            return;
        }
        try {
            JsonNode attrs = objectMapper.readTree(attrsJson);
            if (attrs.has("pack") && !attrs.get("pack").isNull()) {
                b.pack(objectMapper.convertValue(attrs.get("pack"), Object.class));
            }
            JsonNode skus = attrs.get("skus");
            if (skus != null && skus.isArray()) {
                List<Map<String, Object>> rows = new ArrayList<>();
                for (JsonNode sku : skus) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("skuId", text(sku, "skuId"));
                    row.put("specId", text(sku, "specId"));
                    row.put("name", text(sku, "name"));
                    row.put("price", decimal(sku, "price"));
                    row.put("salePrice", decimal(sku, "salePrice"));
                    row.put("canBookCount", sku.has("canBookCount") && !sku.get("canBookCount").isNull()
                            ? sku.get("canBookCount").asInt() : null);
                    row.put("imageUrl", text(sku, "imageUrl"));
                    rows.add(row);
                }
                b.skus(rows);
            }
        } catch (Exception ignored) {
            /* ignore malformed attrs */
        }
    }

    private AiMatchTask requireTask(Long taskId) {
        return taskRepository.findById(taskId)
                .orElseThrow(() -> new IllegalArgumentException("选源任务不存在: " + taskId));
    }

    private AiMatchTaskDto toDto(AiMatchTask task) {
        SourceSelectionDto result = null;
        if (task.getResultJson() != null && !task.getResultJson().isBlank()) {
            try {
                result = objectMapper.readValue(task.getResultJson(), SourceSelectionDto.class);
            } catch (Exception ignored) {
            }
        }
        return AiMatchTaskDto.builder()
                .id(task.getId())
                .rawId(task.getRawId())
                .status(task.getStatus())
                .statusLabel(statusLabel(task.getStatus()))
                .cursorPrompt(task.getCursorPrompt())
                .result(result)
                .errorMessage(task.getErrorMessage())
                .createdAt(task.getCreatedAt())
                .updatedAt(task.getUpdatedAt())
                .build();
    }

    private static String statusLabel(AiMatchTaskStatus status) {
        if (status == null) return "—";
        return switch (status) {
            case PENDING -> "待处理";
            case RUNNING -> "执行中";
            case DONE -> "已完成";
            case FAILED -> "失败";
        };
    }

    private static String buildCursorPrompt(Long taskId, Long rawId, String asin) {
        String a = asin == null ? "" : asin;
        return """
                Run Skill ai-source-match (.cursor/skills/ai-source-match/SKILL.md).
                taskId=%d
                rawId=%d
                asin=%s
                Preferred:
                1) POST /api/ai-match/tasks/%d/claim
                2) GET /api/ai-match/tasks/%d/bundle
                3) Pick one ingested offer+sku from candidates only
                4) POST /api/ai-match/tasks/%d/result
                Fallback: GET /api/clean/raw/%d + GET /api/ai-match/candidates?rawId=%d → POST /api/ai-match/apply?rawId=%d
                On failure: POST /api/ai-match/tasks/%d/fail or /api/ai-match/fail-by-raw?rawId=%d {"errorMessage":"..."}
                Auth: Bearer <localStorage.rgt_token>  Base: http://localhost:8080
                Do not invent offer/sku not in candidates.
                """.formatted(taskId, rawId, a, taskId, taskId, taskId, rawId, rawId, rawId, taskId, rawId).trim();
    }

    private static String buildCursorPromptByRaw(Long rawId, String asin) {
        String a = asin == null ? "" : asin;
        return """
                Run Skill ai-source-match (.cursor/skills/ai-source-match/SKILL.md).
                rawId=%d
                asin=%s
                1) GET /api/clean/raw/%d
                2) GET /api/ai-match/candidates?rawId=%d
                3) Pick one ingested offer+sku from candidates only
                4) POST /api/ai-match/apply?rawId=%d
                On failure: POST /api/ai-match/fail-by-raw?rawId=%d {"errorMessage":"..."}
                Auth: Bearer <localStorage.rgt_token>  Base: http://localhost:8080
                Do not invent offer/sku not in candidates.
                """.formatted(rawId, a, rawId, rawId, rawId, rawId).trim();
    }

    SourceSelectionDto parseSelectionFromPayload(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) {
            return null;
        }
        try {
            JsonNode root = objectMapper.readTree(payloadJson);
            JsonNode sel = root.get("sourceSelection");
            if (sel == null || sel.isNull()) {
                JsonNode attrs = root.get("attrs");
                if (attrs != null) {
                    sel = attrs.get("sourceSelection");
                }
            }
            if (sel == null || sel.isNull()) {
                return null;
            }
            return objectMapper.treeToValue(sel, SourceSelectionDto.class);
        } catch (Exception e) {
            return null;
        }
    }

    private static String blankToNull(String s) {
        if (s == null || s.isBlank()) return null;
        return s.trim();
    }

    private static String text(JsonNode node, String field) {
        if (node == null || !node.has(field) || node.get(field).isNull()) return null;
        String v = node.get(field).asText();
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static BigDecimal decimal(JsonNode node, String field) {
        if (node == null || !node.has(field) || node.get(field).isNull()) return null;
        try {
            return new BigDecimal(node.get(field).asText());
        } catch (Exception e) {
            return null;
        }
    }
}
