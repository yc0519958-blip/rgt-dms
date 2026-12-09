package com.rgt.dms.common;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Product image URL helpers. Index 0 is always the main image.
 * At most 20 URLs are kept. Amazon CDN size suffixes are canonicalized for dedupe.
 */
public final class ImageUrls {

    public static final int MAX = 20;
    private static final ObjectMapper MAPPER = new ObjectMapper();
    /** Amazon media size token e.g. ._AC_SL1500_. ._SS40_. ._SX300_SY300_. */
    private static final Pattern AMAZON_SIZE = Pattern.compile("\\._[A-Z0-9,_]+_\\.", Pattern.CASE_INSENSITIVE);

    private ImageUrls() {
    }

    public static List<String> parse(String imagesJson) {
        if (imagesJson == null || imagesJson.isBlank()) {
            return new ArrayList<>();
        }
        try {
            JsonNode node = MAPPER.readTree(imagesJson);
            List<String> raw = new ArrayList<>();
            if (node.isArray()) {
                for (JsonNode n : node) {
                    if (n == null || n.isNull()) continue;
                    if (n.isTextual()) {
                        raw.add(n.asText());
                    } else if (n.hasNonNull("url")) {
                        raw.add(n.get("url").asText());
                    } else {
                        raw.add(n.asText());
                    }
                }
            } else if (node.isTextual()) {
                raw.add(node.asText());
            }
            return normalize(raw);
        } catch (Exception e) {
            return new ArrayList<>();
        }
    }

    /**
     * Strip Amazon size tokens and query string so duplicate thumbs collapse to one key.
     */
    public static String canonicalKey(String url) {
        if (url == null) return "";
        String u = url.trim();
        if (u.isEmpty()) return "";
        int q = u.indexOf('?');
        if (q >= 0) u = u.substring(0, q);
        int h = u.indexOf('#');
        if (h >= 0) u = u.substring(0, h);
        u = AMAZON_SIZE.matcher(u).replaceAll(".");
        return u.toLowerCase(Locale.ROOT);
    }

    /** Prefer higher-res Amazon variants when collapsing duplicates. */
    private static String preferBetter(String existing, String candidate) {
        if (existing == null || existing.isBlank()) return candidate;
        if (candidate == null || candidate.isBlank()) return existing;
        int scoreA = qualityScore(existing);
        int scoreB = qualityScore(candidate);
        if (scoreB > scoreA) return candidate;
        if (scoreB == scoreA && candidate.length() > existing.length()) return candidate;
        return existing;
    }

    private static int qualityScore(String url) {
        String u = url.toUpperCase(Locale.ROOT);
        int score = 0;
        if (u.contains("_AC_SL1500_") || u.contains("SL1500")) score += 50;
        if (u.contains("_AC_SL1000_") || u.contains("SL1000")) score += 40;
        if (u.contains("_AC_SX") || u.contains("_AC_SY")) score += 20;
        if (u.contains("_SS40_") || u.contains("_SS50_") || u.contains("_SX38_")) score -= 30;
        if (u.contains("DATA-OLD-HIRES") || !u.contains("._SS")) score += 5;
        return score + Math.min(u.length() / 50, 10);
    }

    public static List<String> normalize(List<String> urls) {
        if (urls == null || urls.isEmpty()) return new ArrayList<>();
        Map<String, String> byKey = new LinkedHashMap<>();
        for (String url : urls) {
            if (url == null) continue;
            String trimmed = url.trim();
            if (trimmed.isEmpty() || (!trimmed.startsWith("http://") && !trimmed.startsWith("https://"))) {
                continue;
            }
            String key = canonicalKey(trimmed);
            if (key.isEmpty()) continue;
            String prev = byKey.get(key);
            if (prev == null && byKey.size() >= MAX) continue;
            byKey.put(key, preferBetter(prev, trimmed));
        }
        return new ArrayList<>(byKey.values());
    }

    public static String toJson(List<String> urls) {
        try {
            return MAPPER.writeValueAsString(normalize(urls));
        } catch (Exception e) {
            return "[]";
        }
    }

    public static String normalizeJson(String imagesJson) {
        return toJson(parse(imagesJson));
    }

    public static String mainImage(List<String> urls) {
        List<String> list = normalize(urls);
        return list.isEmpty() ? null : list.get(0);
    }

    public static String mainImageFromJson(String imagesJson) {
        return mainImage(parse(imagesJson));
    }

    public static List<String> placeholder(String seed, int count) {
        int n = Math.max(1, Math.min(count, MAX));
        String safe = (seed == null || seed.isBlank() ? "rgt" : seed).replaceAll("[^a-zA-Z0-9_-]", "_");
        List<String> list = new ArrayList<>(n);
        for (int i = 1; i <= n; i++) {
            list.add("https://picsum.photos/seed/" + safe + "-" + i + "/600/600");
        }
        return list;
    }

    public static String ensureJsonWithPlaceholders(String imagesJson, String seed, int fallbackCount) {
        List<String> list = parse(imagesJson);
        if (list.isEmpty()) {
            list = placeholder(seed, fallbackCount);
        }
        return toJson(list);
    }

    public static List<String> fromRequest(List<String> imageUrls, String imagesJson) {
        if (imageUrls != null && !imageUrls.isEmpty()) {
            return normalize(imageUrls);
        }
        return parse(imagesJson);
    }

    public static List<String> fromJsonNode(JsonNode node) {
        if (node == null || node.isNull()) return new ArrayList<>();
        try {
            if (node.isArray()) {
                return normalize(MAPPER.convertValue(node, new TypeReference<List<String>>() {
                }));
            }
            return parse(node.toString());
        } catch (Exception e) {
            return new ArrayList<>();
        }
    }
}
