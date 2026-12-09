package com.rgt.dms.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.common.WeightUnits;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Single source of truth for parsing RawProduct.payloadJson (CollectedItem shape).
 * Used by list preview, RAW detail, and clean pipeline.
 */
@Component
public class PayloadFieldExtractor {

    private final ObjectMapper objectMapper;

    public PayloadFieldExtractor(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ExtractedFields extract(String payloadJson) {
        ExtractedFields f = new ExtractedFields();
        if (payloadJson == null || payloadJson.isBlank()) {
            return f;
        }
        try {
            JsonNode node = objectMapper.readTree(payloadJson);
            f.sku = text(node, "sku");
            f.title = text(node, "title", "name", "goods_name");
            f.copywriting = text(node, "copywriting", "description");
            f.price = decimal(node, "price", "sale_price");
            f.currency = text(node, "currency");
            f.size = text(node, "size");
            f.color = text(node, "color");
            f.weight = decimal(node, "weight");
            f.weightUnit = text(node, "weightUnit");
            WeightUnits.KgResult kg = WeightUnits.toKg(f.weight, f.weightUnit);
            f.weight = kg.weight();
            f.weightUnit = kg.unit();
            f.productUrl = text(node, "productUrl", "url");
            f.purchaseUrl = text(node, "purchaseUrl");
            f.imageUrls = extractImages(node);
            f.attrsJson = node.has("attrs") && !node.get("attrs").isNull()
                    ? node.get("attrs").toString()
                    : null;
            f.categoryPath = extractCategoryPath(node.get("attrs"));
            if (f.attrsJson == null) {
                // Preserve full payload as attrs when collectors dump everything
                f.attrsJson = node.toString();
            }
        } catch (Exception ignored) {
            // leave empty
        }
        return f;
    }

    /**
     * Prefer imagesJson (extension / collectors), then images array, then imageUrls array.
     */
    public static List<String> extractImages(JsonNode node) {
        if (node == null) return new ArrayList<>();
        List<String> images = ImageUrls.parse(text(node, "imagesJson"));
        if (images.isEmpty()) {
            images = ImageUrls.fromJsonNode(node.get("images"));
        }
        if (images.isEmpty()) {
            images = ImageUrls.fromJsonNode(node.get("imageUrls"));
        }
        return images;
    }

    public static List<String> extractCategoryPath(JsonNode attrs) {
        if (attrs == null || attrs.isNull()) return Collections.emptyList();
        JsonNode path = attrs.get("categoryPath");
        if (path == null || path.isNull()) {
            path = attrs.get("amazonCategoryPath");
        }
        if (path == null || path.isNull()) return Collections.emptyList();
        List<String> out = new ArrayList<>();
        if (path.isArray()) {
            for (JsonNode n : path) {
                if (n != null && n.isTextual() && !n.asText().isBlank()) {
                    out.add(n.asText().trim());
                }
            }
        } else if (path.isTextual() && !path.asText().isBlank()) {
            for (String part : path.asText().split("[>/|]")) {
                String t = part.trim();
                if (!t.isEmpty()) out.add(t);
            }
        }
        return out;
    }

    private static String text(JsonNode node, String... fields) {
        for (String f : fields) {
            JsonNode n = node.get(f);
            if (n != null && !n.isNull() && n.isTextual() && !n.asText().isBlank()) {
                return n.asText();
            }
            // allow numeric/asText for some collectors
            if (n != null && !n.isNull() && !n.isArray() && !n.isObject()) {
                String s = n.asText();
                if (s != null && !s.isBlank() && !"null".equals(s)) return s;
            }
        }
        return null;
    }

    private static BigDecimal decimal(JsonNode node, String... fields) {
        for (String f : fields) {
            JsonNode n = node.get(f);
            if (n == null || n.isNull()) continue;
            try {
                if (n.isNumber()) return n.decimalValue();
                if (n.isTextual() && !n.asText().isBlank()) {
                    return new BigDecimal(n.asText().replace(",", ""));
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    public static final class ExtractedFields {
        public String sku;
        public String title;
        public String copywriting;
        public BigDecimal price;
        public String currency;
        public String size;
        public String color;
        public BigDecimal weight;
        public String weightUnit;
        public String productUrl;
        public String purchaseUrl;
        public List<String> imageUrls = new ArrayList<>();
        public List<String> categoryPath = new ArrayList<>();
        /** attrs object as JSON string, or full payload fallback */
        public String attrsJson;
    }
}
