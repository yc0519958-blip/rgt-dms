package com.rgt.dms.crawl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.*;

@Component
public class CdCollector extends AbstractHttpCollector {

    public CdCollector(ObjectMapper objectMapper) {
        super(objectMapper);
    }

    @Override
    public Platform platform() {
        return Platform.CD;
    }

    @Override
    protected String productUrlTemplate() {
        return "https://www.cdiscount.com/f-";
    }

    @Override
    protected CollectResult liveCollect(CollectContext context) throws Exception {
        PlatformAccount account = context.getAccount();
        rateLimit(account);
        Map<String, Object> creds = parseCreds(account);
        String endpoint = Objects.toString(creds.get("endpoint"), "");
        String apiKey = Objects.toString(creds.get("apiKey"), "");
        if (endpoint.isBlank()) {
            throw new IllegalStateException("CD credentials require endpoint");
        }
        String keyword = Optional.ofNullable(context.getKeyword()).orElse("");
        String url = endpoint + (endpoint.contains("?") ? "&" : "?") + "q=" + keyword.replace(" ", "%20")
                + "&limit=" + context.getLimit();
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept", "application/json");
        if (!apiKey.isBlank()) headers.put("Authorization", "Bearer " + apiKey);
        String body = httpGet(url, headers);
        return parse(body);
    }

    private CollectResult parse(String body) throws Exception {
        JsonNode root = objectMapper.readTree(body);
        JsonNode list = root.path("items");
        if (!list.isArray()) list = root.path("products");
        List<CollectedItem> items = new ArrayList<>();
        if (list.isArray()) {
            for (JsonNode node : list) {
                String pid = text(node, "id", "productId", "sku");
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
                        .weightUnit("kg")
                        .productUrl(Optional.ofNullable(text(node, "url")).orElse(productUrlTemplate() + pid + ".html"))
                        .purchaseUrl(text(node, "purchaseUrl"))
                        .imagesJson(node.has("images") ? node.get("images").toString() : "[]")
                        .attrs(objectMapper.convertValue(node, Map.class))
                        .rawJson(node.toString())
                        .build());
            }
        }
        return CollectResult.builder().success(true).message("CD live items=" + items.size()).items(items).build();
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
