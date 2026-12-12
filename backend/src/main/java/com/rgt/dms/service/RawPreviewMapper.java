package com.rgt.dms.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.RawProduct;
import com.rgt.dms.domain.enums.AiCollectStatus;
import com.rgt.dms.dto.RawProductDetail;
import com.rgt.dms.dto.RawProductPreview;
import com.rgt.dms.dto.SourceSelectionDto;
import com.rgt.dms.service.PayloadFieldExtractor.ExtractedFields;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * Map RawProduct.payloadJson to list preview / detail via PayloadFieldExtractor.
 */
@Component
public class RawPreviewMapper {

    private static final int COPY_PREVIEW_LEN = 160;

    private final PayloadFieldExtractor payloadFieldExtractor;
    private final ObjectMapper objectMapper;

    public RawPreviewMapper(PayloadFieldExtractor payloadFieldExtractor, ObjectMapper objectMapper) {
        this.payloadFieldExtractor = payloadFieldExtractor;
        this.objectMapper = objectMapper;
    }

    public RawProductPreview toPreview(RawProduct raw) {
        ExtractedFields f = payloadFieldExtractor.extract(raw.getPayloadJson());
        String imageUrl = f.imageUrls.isEmpty() ? null : f.imageUrls.get(0);
        if (f.currency == null || f.currency.isBlank()) {
            if (raw.getPlatform() != null && "AMAZON".equals(raw.getPlatform().name())) {
                f.currency = "USD";
            }
        }
        JsonNode attrs = readAttrsNode(f.attrsJson);
        return RawProductPreview.builder()
                .directCapturedAt(raw.getDirectCapturedAt())
                .id(raw.getId())
                .platform(raw.getPlatform())
                .platformProductId(raw.getPlatformProductId())
                .status(raw.getStatus())
                .jobId(raw.getJobId())
                .errorMessage(raw.getErrorMessage())
                .createdAt(raw.getCreatedAt())
                .imageUrl(imageUrl)
                .title(f.title)
                .asin(raw.getPlatformProductId())
                .price(f.price)
                .currency(f.currency)
                .color(f.color)
                .size(f.size)
                .weight(f.weight)
                .weightUnit(f.weightUnit)
                .productUrl(f.productUrl)
                .copywritingPreview(truncate(f.copywriting, COPY_PREVIEW_LEN))
                .imageCount(f.imageUrls.size())
                .sellerSprite(attrsBool(attrs, "sellerSprite"))
                .brand(attrsText(attrs, "brand"))
                .sales30dParent(attrsInt(attrs, "sales30dParent"))
                .aiCollectStatus(readAiCollectStatus(raw.getPayloadJson()).name())
                .aiCollectStatusLabel(readAiCollectStatus(raw.getPayloadJson()).label())
                .aiCollectMessage(readAiCollectMessage(raw.getPayloadJson()))
                .categoryPath(f.categoryPath == null ? new ArrayList<>() : new ArrayList<>(f.categoryPath))
                .build();
    }

    public RawProductDetail toDetail(RawProduct raw) {
        ExtractedFields f = payloadFieldExtractor.extract(raw.getPayloadJson());
        String currency = f.currency;
        if ((currency == null || currency.isBlank())
                && raw.getPlatform() != null
                && "AMAZON".equals(raw.getPlatform().name())) {
            currency = "USD";
        }
        return RawProductDetail.builder()
                .id(raw.getId())
                .platform(raw.getPlatform())
                .platformProductId(raw.getPlatformProductId())
                .status(raw.getStatus())
                .jobId(raw.getJobId())
                .errorMessage(raw.getErrorMessage())
                .createdAt(raw.getCreatedAt())
                .processedAt(raw.getProcessedAt())
                .sku(f.sku)
                .title(f.title)
                .copywriting(f.copywriting)
                .price(f.price)
                .currency(currency)
                .size(f.size)
                .color(f.color)
                .weight(f.weight)
                .weightUnit(f.weightUnit)
                .productUrl(f.productUrl)
                .purchaseUrl(firstNonBlank(selectionPurchaseUrl(raw.getPayloadJson()), f.purchaseUrl))
                .sourceSelection(parseSourceSelection(raw.getPayloadJson()))
                .aiCollectStatus(readAiCollectStatus(raw.getPayloadJson()).name())
                .aiCollectStatusLabel(readAiCollectStatus(raw.getPayloadJson()).label())
                .aiCollectMessage(readAiCollectMessage(raw.getPayloadJson()))
                .imageUrls(f.imageUrls == null ? List.of() : new ArrayList<>(f.imageUrls))
                .categoryPath(f.categoryPath == null ? List.of() : new ArrayList<>(f.categoryPath))
                .attrsJson(f.attrsJson)
                .build();
    }

    private AiCollectStatus readAiCollectStatus(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) {
            return AiCollectStatus.UNMATCHED;
        }
        try {
            JsonNode root = objectMapper.readTree(payloadJson);
            if (root == null || !root.isObject()) {
                return AiCollectStatus.UNMATCHED;
            }
            JsonNode n = root.get("aiCollectStatus");
            if (n == null || n.isNull() || n.asText().isBlank()) {
                if (parseSourceSelection(payloadJson) != null) {
                    return AiCollectStatus.MATCHED;
                }
                return AiCollectStatus.UNMATCHED;
            }
            return AiCollectStatus.fromPayload(n.asText());
        } catch (Exception e) {
            return AiCollectStatus.UNMATCHED;
        }
    }

    private String readAiCollectMessage(String payloadJson) {
        if (payloadJson == null || payloadJson.isBlank()) {
            return null;
        }
        try {
            JsonNode root = objectMapper.readTree(payloadJson);
            JsonNode n = root.get("aiCollectMessage");
            if (n == null || n.isNull()) return null;
            String v = n.asText();
            return v == null || v.isBlank() ? null : v.trim();
        } catch (Exception e) {
            return null;
        }
    }

    private SourceSelectionDto parseSourceSelection(String payloadJson) {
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

    private String selectionPurchaseUrl(String payloadJson) {
        SourceSelectionDto sel = parseSourceSelection(payloadJson);
        return sel == null ? null : sel.getPurchaseUrl();
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) return a;
        if (b != null && !b.isBlank()) return b;
        return null;
    }

    private static String truncate(String s, int max) {
        if (s == null || s.isBlank()) return null;
        String t = s.replaceAll("\\s+", " ").trim();
        if (t.length() <= max) return t;
        return t.substring(0, max) + "…";
    }

    private JsonNode readAttrsNode(String attrsJson) {
        if (attrsJson == null || attrsJson.isBlank()) return null;
        try {
            JsonNode n = objectMapper.readTree(attrsJson);
            return n != null && n.isObject() ? n : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static Boolean attrsBool(JsonNode attrs, String field) {
        if (attrs == null || !attrs.has(field) || attrs.get(field).isNull()) return null;
        JsonNode n = attrs.get(field);
        if (n.isBoolean()) return n.asBoolean();
        if (n.isTextual()) {
            String v = n.asText().trim();
            if ("true".equalsIgnoreCase(v)) return true;
            if ("false".equalsIgnoreCase(v)) return false;
        }
        return null;
    }

    private static String attrsText(JsonNode attrs, String field) {
        if (attrs == null || !attrs.has(field) || attrs.get(field).isNull()) return null;
        String v = attrs.get(field).asText();
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static Integer attrsInt(JsonNode attrs, String field) {
        if (attrs == null || !attrs.has(field) || attrs.get(field).isNull()) return null;
        JsonNode n = attrs.get(field);
        try {
            if (n.isNumber()) return n.intValue();
            if (n.isTextual() && !n.asText().isBlank()) {
                String t = n.asText().replace(",", "").trim();
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("-?\\d+").matcher(t);
                if (m.find()) return Integer.parseInt(m.group());
            }
        } catch (Exception ignored) {
            // leave null
        }
        return null;
    }
}
