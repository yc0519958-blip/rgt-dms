package com.rgt.dms.crawl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.*;

@Component
public class AmazonCollector extends AbstractHttpCollector {

    public AmazonCollector(ObjectMapper objectMapper) {
        super(objectMapper);
    }

    @Override
    public Platform platform() {
        return Platform.AMAZON;
    }

    @Override
    protected String defaultCurrency() {
        return "USD";
    }

    @Override
    protected String productUrlTemplate() {
        return AmazonMarketplaces.productUrlPrefix("US");
    }

    @Override
    public CollectResult collect(CollectContext context) {
        CollectResult result = super.collect(context);
        return enrich(result, context);
    }

    @Override
    protected CollectResult liveCollect(CollectContext context) throws Exception {
        PlatformAccount account = context.getAccount();
        rateLimit(account);
        Map<String, Object> creds = parseCreds(account);
        String endpoint = Objects.toString(creds.get("endpoint"), "");
        String accessToken = Objects.toString(creds.get("accessToken"), "");
        if (endpoint.isBlank() || accessToken.isBlank()) {
            throw new IllegalStateException("Amazon credentials require endpoint + accessToken (SP-API)");
        }
        String keyword = Optional.ofNullable(context.getKeyword()).orElse("");
        String url = endpoint + "?keywords=" + keyword.replace(" ", "%20") + "&limit=" + context.getLimit();
        String body = httpGet(url, Map.of("Authorization", "Bearer " + accessToken, "Accept", "application/json"));
        return parseCatalog(body, "ASIN", context);
    }

    private CollectResult enrich(CollectResult result, CollectContext context) {
        if (result == null) {
            return null;
        }
        String site = resolveSite(context);
        String host = AmazonMarketplaces.hostFor(site);
        String searchUrl = AmazonMarketplaces.searchUrl(site, context.getKeyword());
        String dpPrefix = AmazonMarketplaces.productUrlPrefix(site);
        List<CollectedItem> items = new ArrayList<>();
        if (result.getItems() != null) {
            for (CollectedItem item : result.getItems()) {
                Map<String, Object> attrs = item.getAttrs() == null
                        ? new LinkedHashMap<>()
                        : new LinkedHashMap<>(item.getAttrs());
                attrs.put("site", site);
                attrs.put("marketplaceHost", host);
                if (context.getKeyword() != null) {
                    attrs.put("keyword", context.getKeyword());
                }
                attrs.put("searchUrl", searchUrl);
                String productUrl = item.getProductUrl();
                if (productUrl == null || productUrl.isBlank()
                        || productUrl.contains("example.com")
                        || productUrl.contains("amazon.")) {
                    productUrl = dpPrefix + item.getPlatformProductId();
                }
                items.add(CollectedItem.builder()
                        .platformProductId(item.getPlatformProductId())
                        .sku(item.getSku())
                        .title(item.getTitle())
                        .copywriting(item.getCopywriting())
                        .price(item.getPrice())
                        .currency(Optional.ofNullable(item.getCurrency()).orElse(defaultCurrency()))
                        .size(item.getSize())
                        .color(item.getColor())
                        .weight(item.getWeight())
                        .weightUnit(item.getWeightUnit())
                        .productUrl(productUrl)
                        .purchaseUrl(item.getPurchaseUrl())
                        .imagesJson(item.getImagesJson())
                        .attrs(attrs)
                        .rawJson(item.getRawJson())
                        .build());
            }
        }
        String message = Optional.ofNullable(result.getMessage()).orElse("Amazon collect");
        message = message + "; site=" + site + "; searchUrl=" + searchUrl;
        return CollectResult.builder()
                .success(result.isSuccess())
                .message(message)
                .items(items)
                .build();
    }

    private CollectResult parseCatalog(String body, String idField, CollectContext context) throws Exception {
        String dpPrefix = AmazonMarketplaces.productUrlPrefix(resolveSite(context));
        JsonNode root = objectMapper.readTree(body);
        JsonNode list = root.has("items") ? root.get("items") : root;
        List<CollectedItem> items = new ArrayList<>();
        if (list.isArray()) {
            for (JsonNode node : list) {
                String pid = text(node, idField, "id", "asin", "productId");
                if (pid == null) continue;
                items.add(CollectedItem.builder()
                        .platformProductId(pid)
                        .sku(text(node, "sku"))
                        .title(text(node, "title", "name"))
                        .copywriting(text(node, "description", "copywriting"))
                        .price(decimal(node, "price"))
                        .currency(Optional.ofNullable(text(node, "currency")).orElse(defaultCurrency()))
                        .size(text(node, "size"))
                        .color(text(node, "color"))
                        .weight(decimal(node, "weight"))
                        .weightUnit(Optional.ofNullable(text(node, "weightUnit")).orElse("kg"))
                        .productUrl(Optional.ofNullable(text(node, "url", "productUrl")).orElse(dpPrefix + pid))
                        .purchaseUrl(text(node, "purchaseUrl"))
                        .imagesJson(node.has("images") ? node.get("images").toString() : "[]")
                        .attrs(objectMapper.convertValue(node, Map.class))
                        .rawJson(node.toString())
                        .build());
            }
        }
        return CollectResult.builder().success(true).message("Amazon live items=" + items.size()).items(items).build();
    }

    private String resolveSite(CollectContext context) {
        return AmazonMarketplaces.normalizeSite(context != null ? context.getSite() : null);
    }

    private Map<String, Object> parseCreds(PlatformAccount account) throws Exception {
        if (account.getCredentialsEncrypted() == null || account.getCredentialsEncrypted().isBlank()) {
            return Map.of();
        }
        return objectMapper.readValue(account.getCredentialsEncrypted(), Map.class);
    }

    private String text(JsonNode node, String... fields) {
        for (String f : fields) {
            if (node.hasNonNull(f)) return node.get(f).asText();
        }
        return null;
    }

    private BigDecimal decimal(JsonNode node, String field) {
        if (!node.has(field) || node.get(field).isNull()) return null;
        return new BigDecimal(node.get(field).asText());
    }
}
