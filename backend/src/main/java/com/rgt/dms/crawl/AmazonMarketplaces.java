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
    }

    private AmazonMarketplaces() {
    }

    public static String normalizeSite(String site) {
        if (site == null || site.isBlank()) {
            return "US";
        }
        String code = site.trim().toUpperCase(Locale.ROOT);
        return HOSTS.containsKey(code) ? code : "US";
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
            return "US";
        }
        host = host.replaceFirst("^www\\.", "");
        for (Map.Entry<String, String> e : HOSTS.entrySet()) {
            String h = e.getValue().replaceFirst("^www\\.", "");
            if (host.equals(h) || host.endsWith("." + h) || host.equals(e.getValue())) {
                return e.getKey();
            }
        }
        if (host.contains("amazon.co.uk")) return "UK";
        if (host.contains("amazon.co.jp")) return "JP";
        if (host.contains("amazon.")) {
            // amazon.com / amazon.de / ...
            int i = host.indexOf("amazon.");
            String tld = host.substring(i + "amazon.".length());
            return switch (tld) {
                case "com" -> "US";
                case "de" -> "DE";
                case "ca" -> "CA";
                case "fr" -> "FR";
                case "it" -> "IT";
                case "es" -> "ES";
                default -> "US";
            };
        }
        return "US";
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
