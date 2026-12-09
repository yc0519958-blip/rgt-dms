package com.rgt.dms.common;

import javax.imageio.ImageIO;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight average-hash (aHash) for near-duplicate product thumbnails.
 */
public final class ImageAverageHash {

    private static final int SIZE = 8;
    private static final int CONNECT_TIMEOUT_MS = 5_000;
    private static final int READ_TIMEOUT_MS = 8_000;
    private static final Pattern AMAZON_IMAGE_ID = Pattern.compile("/[Ii]/([A-Za-z0-9+_-]{6,})");
    private static final Pattern AMAZON_SIZE = Pattern.compile("\\._[A-Z0-9,_]+_\\.", Pattern.CASE_INSENSITIVE);

    private ImageAverageHash() {
    }

    /** Amazon CDN media id when present; otherwise empty. */
    public static String amazonImageId(String url) {
        if (url == null || url.isBlank()) return "";
        Matcher m = AMAZON_IMAGE_ID.matcher(url);
        return m.find() ? m.group(1) : "";
    }

    /** Prefer small Amazon thumb for faster download. */
    public static String thumbUrl(String url) {
        if (url == null || url.isBlank()) return url;
        String u = url.trim();
        int q = u.indexOf('?');
        if (q >= 0) u = u.substring(0, q);
        if (u.toLowerCase(Locale.ROOT).contains("media-amazon.com") || u.toLowerCase(Locale.ROOT).contains("ssl-images-amazon.com")) {
            if (AMAZON_SIZE.matcher(u).find()) {
                return AMAZON_SIZE.matcher(u).replaceAll("._AC_SL160_.");
            }
            int dot = u.lastIndexOf('.');
            if (dot > 0) {
                return u.substring(0, dot) + "._AC_SL160_" + u.substring(dot);
            }
        }
        return u;
    }

    public static long computeFromUrl(String url) throws Exception {
        Exception last = null;
        String thumb = thumbUrl(url);
        String[] candidates = thumb.equals(url) ? new String[]{url} : new String[]{thumb, url};
        for (String candidate : candidates) {
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    byte[] bytes = download(candidate);
                    BufferedImage src = ImageIO.read(new ByteArrayInputStream(bytes));
                    if (src == null) {
                        throw new IllegalArgumentException("无法解码图片");
                    }
                    return compute(src);
                } catch (Exception e) {
                    last = e;
                    Thread.sleep(120L * (attempt + 1));
                }
            }
        }
        throw last == null ? new IllegalStateException("图片下载失败") : last;
    }

    public static long compute(BufferedImage src) {
        BufferedImage gray = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_BYTE_GRAY);
        Graphics2D g = gray.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.drawImage(src, 0, 0, SIZE, SIZE, null);
        } finally {
            g.dispose();
        }
        int[] pixels = new int[SIZE * SIZE];
        gray.getRaster().getPixels(0, 0, SIZE, SIZE, pixels);
        long sum = 0;
        for (int p : pixels) sum += p;
        int avg = (int) (sum / pixels.length);
        long hash = 0L;
        for (int i = 0; i < pixels.length; i++) {
            if (pixels[i] >= avg) {
                hash |= 1L << i;
            }
        }
        return hash;
    }

    public static int hamming(long a, long b) {
        return Long.bitCount(a ^ b);
    }

    private static byte[] download(String url) throws Exception {
        URI uri = encodeHttpUrl(url);
        HttpURLConnection conn = (HttpURLConnection) uri.toURL().openConnection();
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
        conn.setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8");
        conn.setRequestProperty("Referer", "https://www.amazon.com/");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new IllegalStateException("HTTP " + code);
        }
        try (InputStream in = conn.getInputStream()) {
            return in.readAllBytes();
        } finally {
            conn.disconnect();
        }
    }

    /** Encode path so Amazon ids containing '+' survive URI parsing. */
    static URI encodeHttpUrl(String raw) throws Exception {
        String u = raw.trim();
        int scheme = u.indexOf("://");
        if (scheme < 0) {
            return URI.create(u);
        }
        String schemePart = u.substring(0, scheme + 3);
        String rest = u.substring(scheme + 3);
        int slash = rest.indexOf('/');
        if (slash < 0) {
            return URI.create(u);
        }
        String host = rest.substring(0, slash);
        String pathAndMore = rest.substring(slash);
        int q = pathAndMore.indexOf('?');
        String path = q >= 0 ? pathAndMore.substring(0, q) : pathAndMore;
        String query = q >= 0 ? pathAndMore.substring(q) : "";
        StringBuilder encPath = new StringBuilder();
        String[] segs = path.split("/", -1);
        for (int i = 0; i < segs.length; i++) {
            if (i > 0) encPath.append('/');
            if (!segs[i].isEmpty()) {
                // Keep '.' unescaped for extensions; encode '+' etc.
                encPath.append(URLEncoder.encode(segs[i], StandardCharsets.UTF_8).replace("+", "%20"));
            }
        }
        return URI.create(schemePart + host + encPath + query);
    }
}
