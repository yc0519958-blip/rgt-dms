package com.rgt.dms.crawl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.*;

@Component
public class FruugoCollector extends AbstractHttpCollector {

    public FruugoCollector(ObjectMapper objectMapper) {
        super(objectMapper);
    }

    @Override
    public Platform platform() {
        return Platform.FRUUGO;
    }

    @Override
    protected String productUrlTemplate() {
        return "https://www.fruugo.com/product/";
    }

    @Override
    protected CollectResult liveCollect(CollectContext context) throws Exception {
        PlatformAccount account = context.getAccount();
        rateLimit(account);
        Map<String, Object> creds = parseCreds(account);
        String feedUrl = Objects.toString(creds.get("feedUrl"), Objects.toString(creds.get("endpoint"), ""));
        String apiKey = Objects.toString(creds.get("apiKey"), "");
        if (feedUrl.isBlank()) {
            throw new IllegalStateException("FRUUGO credentials require feedUrl or endpoint");
        }
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept", "application/json");
        if (!apiKey.isBlank()) headers.put("X-Api-Key", apiKey);
        String body = httpGet(feedUrl, headers);
        return parseFeed(body, context.getLimit());
    }

    private CollectResult parseFeed(String body, int limit) throws Exception {
        JsonNode root = objectMapper.readTree(body);
        JsonNode list = root.isArray() ? root : root.path("products");
        List<CollectedItem> items = new ArrayList<>();
        if (list.isArray()) {
            int count = 0;
            for (JsonNode node : list) {
                if (count >= Math.max(1, limit)) break;
                String pid = text(node, "sku", "productId", "id");
                if (pid == null) continue;
                items.add(CollectedItem.builder()
                        .platformProductId(pid)
                        .sku(text(node, "sku"))
                        .title(text(node, "title", "name"))
                        .copywriting(text(node, "description"))
                        .price(decimal(node, "price"))
                        .currency(Optional.ofNullable(text(node, "currency")).orElse("EUR"))
                        .size(text(node, "size"))
                        .color(text(node, "color"))
                        .weight(decimal(node, "weight"))
                        .weightUnit(Optional.ofNullable(text(node, "weightUnit")).orElse("kg"))
                        .productUrl(Optional.ofNullable(text(node, "url")).orElse(productUrlTemplate() + pid))
                        .purchaseUrl(text(node, "purchaseUrl"))
                        .imagesJson(node.has("images") ? node.get("images").toString() : "[]")
                        .attrs(objectMapper.convertValue(node, Map.class))
                        .rawJson(node.toString())
                        .build());
                count++;
            }
        }
        return CollectResult.builder().success(true).message("FRUUGO feed items=" + items.size()).items(items).build();
    }

    private Map<String, Object> parseCreds(PlatformAccount account) throws Exception {
        if (account.getCredentialsEncrypted() == null || account.getCredentialsEncrypted().isBlank()) return Map.of();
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
