package com.rgt.dms.crawl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.*;

@Component
public class TemuCollector extends AbstractHttpCollector {

    public TemuCollector(ObjectMapper objectMapper) {
        super(objectMapper);
    }

    @Override
    public Platform platform() {
        return Platform.TEMU;
    }

    @Override
    protected String defaultCurrency() {
        return "USD";
    }

    @Override
    protected String productUrlTemplate() {
        return "https://www.temu.com/goods.html?goods_id=";
    }

    @Override
    protected CollectResult liveCollect(CollectContext context) throws Exception {
        PlatformAccount account = context.getAccount();
        rateLimit(account);
        Map<String, Object> creds = parseCreds(account);
        String endpoint = Objects.toString(creds.get("endpoint"), "");
        String appKey = Objects.toString(creds.get("appKey"), "");
        if (endpoint.isBlank() || appKey.isBlank()) {
            throw new IllegalStateException("TEMU credentials require endpoint + appKey");
        }
        String keyword = Optional.ofNullable(context.getKeyword()).orElse("");
        String url = endpoint + "?app_key=" + appKey + "&q=" + keyword.replace(" ", "%20") + "&page_size=" + context.getLimit();
        String body = httpGet(url, Map.of("Accept", "application/json"));
        return parseList(body);
    }

    private CollectResult parseList(String body) throws Exception {
        JsonNode root = objectMapper.readTree(body);
        JsonNode list = root.path("result").path("goods_list");
        if (!list.isArray()) list = root.path("items");
        List<CollectedItem> items = new ArrayList<>();
        if (list.isArray()) {
            for (JsonNode node : list) {
                String pid = text(node, "goods_id", "productId", "id");
                if (pid == null) continue;
                items.add(CollectedItem.builder()
                        .platformProductId(pid)
                        .sku(text(node, "sku"))
                        .title(text(node, "goods_name", "title", "name"))
                        .copywriting(text(node, "description"))
                        .price(decimal(node, "price", "sale_price"))
                        .currency(Optional.ofNullable(text(node, "currency")).orElse(defaultCurrency()))
                        .size(text(node, "size"))
                        .color(text(node, "color"))
                        .weight(decimal(node, "weight"))
                        .weightUnit("kg")
                        .productUrl(Optional.ofNullable(text(node, "url")).orElse(productUrlTemplate() + pid))
                        .purchaseUrl(text(node, "purchaseUrl"))
                        .imagesJson(node.has("images") ? node.get("images").toString() : "[]")
                        .attrs(objectMapper.convertValue(node, Map.class))
                        .rawJson(node.toString())
                        .build());
            }
        }
        return CollectResult.builder().success(true).message("TEMU live items=" + items.size()).items(items).build();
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

    private BigDecimal decimal(JsonNode node, String... fields) {
        for (String f : fields) {
            if (node.has(f) && !node.get(f).isNull()) return new BigDecimal(node.get(f).asText());
        }
        return null;
    }
}
