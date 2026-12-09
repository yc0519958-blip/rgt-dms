package com.rgt.dms.crawl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;

/**
 * Base collector: uses official/configured HTTP endpoints when credentials exist;
 * otherwise generates deterministic mock catalog data so the pipeline is runnable.
 */
public abstract class AbstractHttpCollector implements PlatformCollector {

    protected final ObjectMapper objectMapper;
    protected final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .build();

    protected AbstractHttpCollector(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public CollectResult collect(CollectContext context) {
        PlatformAccount account = context.getAccount();
        boolean mock = account == null || Boolean.TRUE.equals(account.getMockMode());
        if (mock) {
            return mockCollect(context);
        }
        try {
            return liveCollect(context);
        } catch (Exception ex) {
            return CollectResult.builder()
                    .success(false)
                    .message(platform() + " live collect failed: " + ex.getMessage() + "; falling back to mock")
                    .items(mockCollect(context).getItems())
                    .build();
        }
    }

    protected abstract CollectResult liveCollect(CollectContext context) throws Exception;

    protected CollectResult mockCollect(CollectContext context) {
        int limit = Math.max(1, Math.min(context.getLimit() <= 0 ? 20 : context.getLimit(), 200));
        List<CollectedItem> items = new ArrayList<>();
        String keyword = Optional.ofNullable(context.getKeyword()).filter(s -> !s.isBlank()).orElse("sample");
        List<String> targets = context.getTargets() == null ? List.of() : context.getTargets();

        if (!targets.isEmpty()) {
            for (String target : targets) {
                items.add(buildMockItem(target, keyword, items.size() + 1));
            }
        } else {
            for (int i = 1; i <= limit; i++) {
                items.add(buildMockItem(null, keyword, i));
            }
        }

        return CollectResult.builder()
                .success(true)
                .message(platform() + " mock collect completed, items=" + items.size())
                .items(items)
                .build();
    }

    protected CollectedItem buildMockItem(String targetOrId, String keyword, int seq) {
        Platform p = platform();
        String pid = targetOrId == null || targetOrId.isBlank()
                ? p.name().toLowerCase(Locale.ROOT) + "-" + keyword.replaceAll("\\s+", "-") + "-" + seq
                : targetOrId.replaceAll("[^a-zA-Z0-9_-]", "_");
        BigDecimal price = BigDecimal.valueOf(9.9 + seq * 1.37).setScale(2, RoundingMode.HALF_UP);
        Map<String, Object> attrs = new LinkedHashMap<>();
        attrs.put("platform", p.name());
        attrs.put("keyword", keyword);
        attrs.put("seq", seq);
        attrs.put("source", "mock");
        String title = "[" + p.name() + "] " + keyword + " Product #" + seq;
        int imageCount = Math.min(ImageUrls.MAX, 3 + (seq % 6)); // 3~8, first is main
        List<String> images = ImageUrls.placeholder(pid, imageCount);
        try {
            String imagesJson = ImageUrls.toJson(images);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("platformProductId", pid);
            payload.put("title", title);
            payload.put("price", price);
            payload.put("images", images);
            payload.put("imagesJson", imagesJson);
            payload.put("attrs", attrs);
            String raw = objectMapper.writeValueAsString(payload);
            return CollectedItem.builder()
                    .platformProductId(pid)
                    .sku(p.name().substring(0, Math.min(3, p.name().length())) + "-" + seq)
                    .title(title)
                    .copywriting("Auto-generated listing copy for " + title + ". Suitable for catalog import.")
                    .price(price)
                    .currency(defaultCurrency())
                    .size(seq % 2 == 0 ? "M" : "L")
                    .color(seq % 3 == 0 ? "Black" : "White")
                    .weight(BigDecimal.valueOf(0.2 + seq * 0.05).setScale(3, RoundingMode.HALF_UP))
                    .weightUnit("kg")
                    .productUrl(productUrlTemplate() + pid)
                    .purchaseUrl(purchaseUrlTemplate() + pid)
                    .imagesJson(imagesJson)
                    .attrs(attrs)
                    .rawJson(raw)
                    .build();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    protected String defaultCurrency() {
        return "EUR";
    }

    protected String productUrlTemplate() {
        return "https://example.com/" + platform().name().toLowerCase(Locale.ROOT) + "/product/";
    }

    protected String purchaseUrlTemplate() {
        return "https://supplier.example.com/buy/";
    }

    protected String httpGet(String url, Map<String, String> headers) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(30))
                .GET();
        if (headers != null) {
            headers.forEach(builder::header);
        }
        HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 400) {
            throw new IllegalStateException("HTTP " + response.statusCode() + " for " + url);
        }
        return response.body();
    }

    protected void rateLimit(PlatformAccount account) throws InterruptedException {
        int ms = account != null && account.getRateLimitMs() != null ? account.getRateLimitMs() : 500;
        Thread.sleep(Math.max(0, ms));
    }
}
