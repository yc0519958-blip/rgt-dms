package com.rgt.dms.crawl;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** Amazon marketplace site code → host mapping. */
public final class AmazonMarketplaces {

    private static final Map<String, String> HOSTS = new LinkedHashMap<>();

    static {
        HOSTS.put("US", "www.amazon.com");
        HOSTS.put("DE", "www.amazon.de");
        HOSTS.put("UK", "www.amazon.co.uk");
        HOSTS.put("CA", "www.amazon.ca");
        HOSTS.put("FR", "www.amazon.fr");
        HOSTS.put("IT", "www.amazon.it");
        HOSTS.put("ES", "www.amazon.es");
        HOSTS.put("JP", "www.amazon.co.jp");
        HOSTS.put("AU", "www.amazon.com.au");
        HOSTS.put("NL", "www.amazon.nl");
        HOSTS.put("SE", "www.amazon.se");
        HOSTS.put("PL", "www.amazon.pl");
        HOSTS.put("BE", "www.amazon.com.be");
        HOSTS.put("MX", "www.amazon.com.mx");
        HOSTS.put("IN", "www.amazon.in");
        HOSTS.put("AE", "www.amazon.ae");
        HOSTS.put("SA", "www.amazon.sa");
        HOSTS.put("SG", "www.amazon.sg");
        HOSTS.put("BR", "www.amazon.com.br");
    }

    private AmazonMarketplaces() {
    }

    public static String normalizeSite(String site) {
        if (site == null || site.isBlank()) {
            return "US";
        }
        String code = site.trim().toUpperCase(Locale.ROOT);
        if (!HOSTS.containsKey(code)) throw new IllegalArgumentException("未知 Amazon 站点：" + code);
        return code;
    }

    public static String hostFor(String site) {
        return HOSTS.get(normalizeSite(site));
    }

    /** Reverse lookup: amazon.com → US, amazon.de → DE, etc. */
    public static String siteFromHostOrUrl(String hostOrUrl) {
        if (hostOrUrl == null || hostOrUrl.isBlank()) {
            return "US";
        }
        String raw = hostOrUrl.trim().toLowerCase(Locale.ROOT);
        String host = raw;
        if (raw.startsWith("http://") || raw.startsWith("https://")) {
            try {
                host = java.net.URI.create(raw).getHost();
            } catch (Exception ignored) {
                host = raw;
            }
        }
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("无效的 Amazon 网址");
        }
        host = host.replaceFirst("^www\\.", "");
        for (Map.Entry<String, String> e : HOSTS.entrySet()) {
            String h = e.getValue().replaceFirst("^www\\.", "");
            if (host.equals(h) || host.endsWith("." + h) || host.equals(e.getValue())) {
                return e.getKey();
            }
        }
        throw new IllegalArgumentException("无法识别 Amazon 域名：" + host);
    }

    public static String searchUrl(String site, String keyword) {
        String host = hostFor(site);
        String k = keyword == null ? "" : keyword.trim();
        return "https://" + host + "/s?k=" + URLEncoder.encode(k, StandardCharsets.UTF_8);
    }

    public static String productUrlPrefix(String site) {
        return "https://" + hostFor(site) + "/dp/";
    }
}
