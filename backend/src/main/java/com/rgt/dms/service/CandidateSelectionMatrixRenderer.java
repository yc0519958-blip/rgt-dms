package com.rgt.dms.service;

import com.rgt.dms.dto.CandidateSelectionMatrixResponse;
import org.springframework.stereotype.Component;

import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@Component
public class CandidateSelectionMatrixRenderer {

    /** AI-vision friendly: larger product tile + high-contrast ID bar. */
    private static final int CELL_W = 560;
    private static final int CELL_H = 690;
    private static final int IMG_SIZE = 480;
    private static final int PAD = 24;
    private static final int HEADER_H = 72;
    private static final int ID_BAR_H = 64;
    private static final int CONNECT_TIMEOUT_MS = 4000;
    private static final int READ_TIMEOUT_MS = 6000;
    private static final int MAX_IMAGE_BYTES = 8 * 1024 * 1024;

    public void renderGroup(Path outFile, int rows, int cols,
                            List<CandidateSelectionMatrixResponse.Cell> cells, String groupTitle) throws IOException {
        List<BufferedImage> images = loadGroupImages(cells);
        int width = cols * CELL_W + PAD * 2;
        int height = HEADER_H + rows * CELL_H + PAD * 2;
        BufferedImage canvas = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = canvas.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setColor(new Color(248, 250, 252));
            g.fillRect(0, 0, width, height);

            g.setColor(new Color(15, 23, 42));
            g.setFont(new Font("SansSerif", Font.BOLD, 30));
            g.drawString(groupTitle == null ? "产品选品矩阵" : groupTitle, PAD, 44);

            g.setFont(new Font("SansSerif", Font.PLAIN, 20));
            g.setColor(new Color(100, 116, 139));
            String layoutText = rows + " 行 × " + cols + " 列";
            FontMetrics fm = g.getFontMetrics();
            g.drawString(layoutText, width - PAD - fm.stringWidth(layoutText), 44);

            for (int i = 0; i < rows * cols; i++) {
                int r = i / cols;
                int c = i % cols;
                int x = PAD + c * CELL_W;
                int y = HEADER_H + PAD + r * CELL_H;
                CandidateSelectionMatrixResponse.Cell cell = i < cells.size() ? cells.get(i) : null;
                if (cell != null) drawCell(g, x, y, cell, images.get(i), i + 1);
            }
        } finally {
            g.dispose();
        }
        Files.createDirectories(outFile.getParent());
        ImageIO.write(canvas, "png", outFile.toFile());
        renderSvg(outFile.resolveSibling(outFile.getFileName().toString().replace(".png", ".svg")),
                width, height, cols, cells, groupTitle, images);
    }

    private List<BufferedImage> loadGroupImages(List<CandidateSelectionMatrixResponse.Cell> cells) throws IOException {
        List<Callable<BufferedImage>> tasks = new ArrayList<>();
        for (var cell : cells) {
            tasks.add(() -> {
                BufferedImage image = loadImage(cell.getMainImageUrl());
                return image == null ? null : scaleBicubic(image, IMG_SIZE, IMG_SIZE);
            });
        }
        var executor = Executors.newFixedThreadPool(Math.min(8, cells.size()));
        try {
            var results = executor.invokeAll(tasks, 25, TimeUnit.SECONDS);
            List<BufferedImage> images = new ArrayList<>();
            for (int i = 0; i < results.size(); i++) {
                BufferedImage image = null;
                try {
                    if (!results.get(i).isCancelled()) image = results.get(i).get();
                } catch (java.util.concurrent.ExecutionException ignored) {
                    // A broken product image does not prevent the other cells from rendering.
                }
                cells.get(i).setMissingImage(image == null);
                if(image!=null) cells.get(i).setPictureHash(Long.toHexString(
                        com.rgt.dms.common.ImageAverageHash.compute(image)));
                images.add(image);
            }
            return images;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("矩阵图片加载中断", e);
        } finally {
            executor.shutdownNow();
        }
    }

    private void renderSvg(Path file, int width, int height, int cols,
                           List<CandidateSelectionMatrixResponse.Cell> cells, String title,
                           List<BufferedImage> images) throws IOException {
        var svg = new StringBuilder();
        svg.append("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ")
                .append(width).append(' ').append(height)
                .append("\" font-family=\"sans-serif\" role=\"img\"><title>")
                .append(escapeXml(title)).append("</title>");
        svgRect(svg, 0, 0, width, height, 0, "#f8fafc");
        svgText(svg, PAD, 44, 30, "#0f172a", title);
        for (int i = 0; i < cells.size(); i++) {
            var cell = cells.get(i);
            int x = PAD + (i % cols) * CELL_W;
            int y = HEADER_H + PAD + (i / cols) * CELL_H;
            int ix = x + (CELL_W - IMG_SIZE) / 2;
            int iy = y + 74;
            svgRect(svg, x + 10, y + 10, CELL_W - 20, CELL_H - 20, 20, "#ffffff");
            if (images.get(i) == null) {
                svgRect(svg, ix, iy, IMG_SIZE, IMG_SIZE, 0, "#f1f5f9");
                svgText(svg, ix + 80, iy + IMG_SIZE / 2, 28, "#64748b", "IMAGE UNAVAILABLE");
            } else {
                var bytes = new ByteArrayOutputStream();
                ImageIO.write(images.get(i), "jpeg", bytes);
                svg.append("<image x=\"").append(ix).append("\" y=\"").append(iy)
                        .append("\" width=\"").append(IMG_SIZE).append("\" height=\"").append(IMG_SIZE)
                        .append("\" href=\"data:image/jpeg;base64,")
                        .append(Base64.getEncoder().encodeToString(bytes.toByteArray())).append("\"/>");
            }
            svgRect(svg, ix, y + 17, 86, 48, 10, "#0f172a");
            svgText(svg, ix + 16, y + 53, 38, "#ffffff", String.format("%02d", i + 1));
            svgRect(svg, x + 18, iy + IMG_SIZE + 14, CELL_W - 36, ID_BAR_H, 12, "#0f172a");
            svgText(svg, x + 34, iy + IMG_SIZE + 59, 42, "#ffffff", cell.getLabel());
            svgText(svg, x + 26, iy + IMG_SIZE + 103, 20, "#475569", categoryLabel(cell));
        }
        Files.writeString(file, svg.append("</svg>"));
    }

    private static void svgRect(StringBuilder svg, int x, int y, int w, int h, int radius, String fill) {
        svg.append("<rect x=\"").append(x).append("\" y=\"").append(y)
                .append("\" width=\"").append(w).append("\" height=\"").append(h)
                .append("\" rx=\"").append(radius).append("\" fill=\"").append(fill).append("\"/>");
    }

    private static void svgText(StringBuilder svg, int x, int y, int size, String fill, String value) {
        svg.append("<text x=\"").append(x).append("\" y=\"").append(y)
                .append("\" font-size=\"").append(size).append("\" fill=\"").append(fill)
                .append("\">").append(escapeXml(value)).append("</text>");
    }

    private static String escapeXml(String value) {
        return safe(value).replaceAll("[\\p{Cntrl}&&[^\\r\\n\\t]]", "")
                .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    private void drawCell(Graphics2D g, int x, int y, CandidateSelectionMatrixResponse.Cell cell,
                          BufferedImage img, int index) {
        int inset = 10;
        RoundRectangle2D.Float card = new RoundRectangle2D.Float(
                x + inset, y + inset, CELL_W - inset * 2f, CELL_H - inset * 2f, 20, 20);
        g.setColor(Color.WHITE);
        g.fill(card);
        g.setColor(new Color(203, 213, 225));
        g.setStroke(new BasicStroke(2.5f));
        g.draw(card);

        int imgX = x + (CELL_W - IMG_SIZE) / 2;
        int imgY = y + 74;
        if (img != null) {
            g.drawImage(img, imgX, imgY, null);
        } else {
            g.setColor(new Color(241, 245, 249));
            g.fillRect(imgX, imgY, IMG_SIZE, IMG_SIZE);
            g.setColor(new Color(148, 163, 184));
            g.setFont(new Font("SansSerif", Font.BOLD, 28));
            String tip = "IMAGE UNAVAILABLE";
            FontMetrics fm = g.getFontMetrics();
            g.drawString(tip, imgX + (IMG_SIZE - fm.stringWidth(tip)) / 2, imgY + IMG_SIZE / 2);
        }

        // Place the index above the product image so it never obscures logos or details.
        String badge = String.format("%02d", index);
        g.setFont(new Font("SansSerif", Font.BOLD, 36));
        FontMetrics badgeFm = g.getFontMetrics();
        int badgePadX = 14;
        int badgePadY = 5;
        int badgeW = badgeFm.stringWidth(badge) + badgePadX * 2;
        int badgeH = badgeFm.getAscent() + badgePadY * 2;
        int badgeX = imgX;
        int badgeY = y + 17;
        RoundRectangle2D.Float badgeBg = new RoundRectangle2D.Float(badgeX, badgeY, badgeW, badgeH, 14, 14);
        g.setColor(new Color(15, 23, 42, 230));
        g.fill(badgeBg);
        g.setColor(Color.WHITE);
        g.drawString(badge, badgeX + badgePadX, badgeY + badgePadY + badgeFm.getAscent());

        // High-contrast ID bar under image
        int barX = x + inset + 8;
        int barY = imgY + IMG_SIZE + 14;
        int barW = CELL_W - inset * 2 - 16;
        RoundRectangle2D.Float idBar = new RoundRectangle2D.Float(barX, barY, barW, ID_BAR_H, 12, 12);
        g.setColor(new Color(15, 23, 42));
        g.fill(idBar);
        g.setColor(Color.WHITE);
        g.setFont(new Font("SansSerif", Font.BOLD, 42));
        String label = cell == null ? "—" : (cell.getLabel() == null ? "—" : cell.getLabel());
        FontMetrics idFm = g.getFontMetrics();
        // Shrink slightly if overflow
        while (idFm.stringWidth(label) > barW - 24 && g.getFont().getSize() > 22) {
            g.setFont(g.getFont().deriveFont((float) (g.getFont().getSize() - 2)));
            idFm = g.getFontMetrics();
        }
        g.drawString(label, barX + 16, barY + (ID_BAR_H + idFm.getAscent()) / 2 - 4);

        // Short category under bar (secondary, don't steal focus)
        g.setColor(new Color(71, 85, 105));
        g.setFont(new Font("SansSerif", Font.PLAIN, 20));
        g.drawString(categoryLabel(cell), barX + 8, barY + ID_BAR_H + 28);
    }

    private static String categoryLabel(CandidateSelectionMatrixResponse.Cell cell) {
        if (cell == null) return "";
        String label = safe(cell.getCategory());
        if (label.isEmpty()) label = safe(cell.getTitle());
        return label.codePointCount(0, label.length()) > 14
                ? label.substring(0, label.offsetByCodePoints(0, 14)) + "…" : label;
    }

    private static BufferedImage scaleBicubic(BufferedImage src, int w, int h) {
        BufferedImage dst = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = dst.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, w, h);
            double scale = Math.min((double) w / src.getWidth(), (double) h / src.getHeight());
            int dw = Math.max(1, (int) Math.round(src.getWidth() * scale));
            int dh = Math.max(1, (int) Math.round(src.getHeight() * scale));
            int dx = (w - dw) / 2;
            int dy = (h - dh) / 2;
            g.drawImage(src, dx, dy, dw, dh, null);
        } finally {
            g.dispose();
        }
        return dst;
    }

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }

    private BufferedImage loadImage(String raw) {
        String src = raw == null ? "" : raw.trim();
        if (src.isEmpty()) {
            return null;
        }
        if (src.startsWith("http://") || src.startsWith("https://")) {
            return downloadHttp(src);
        }
        if (src.startsWith("/")) {
            Path local = resolvePublicFile(src);
            if (local != null) {
                try {
                    return ImageIO.read(local.toFile());
                } catch (Exception ignored) {
                    // fall through
                }
            }
            return downloadHttp("http://127.0.0.1:5173" + src);
        }
        Path local = resolvePublicFile("/" + src);
        if (local != null) {
            try {
                return ImageIO.read(local.toFile());
            } catch (Exception ignored) {
                return null;
            }
        }
        return null;
    }

    private Path resolvePublicFile(String webPath) {
        String relative = webPath.startsWith("/") ? webPath.substring(1) : webPath;
        Path publicRoot = findFrontendPublicRoot();
        if (publicRoot == null) {
            return null;
        }
        Path file = publicRoot.resolve(relative).normalize();
        if (!file.startsWith(publicRoot) || !Files.isRegularFile(file)) {
            return null;
        }
        return file;
    }

    private Path findFrontendPublicRoot() {
        Path cwd = Path.of("").toAbsolutePath().normalize();
        Path[] candidates = new Path[]{
                cwd.resolve("frontend").resolve("public"),
                cwd.getParent() != null ? cwd.getParent().resolve("frontend").resolve("public") : null,
                cwd.resolve("..").resolve("frontend").resolve("public").normalize()
        };
        for (Path p : candidates) {
            if (p != null && Files.isDirectory(p)) {
                return p.normalize();
            }
        }
        Path cur = cwd;
        for (int i = 0; i < 4 && cur != null; i++) {
            Path p = cur.resolve("frontend").resolve("public");
            if (Files.isDirectory(p)) {
                return p.normalize();
            }
            cur = cur.getParent();
        }
        return null;
    }

    private BufferedImage downloadHttp(String url) {
        HttpURLConnection conn = null;
        try {
            URL u = URI.create(url.trim()).toURL();
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "RGT-DMS-SelectionMatrix/1.0");
            int code = conn.getResponseCode();
            if (code >= 400) {
                return null;
            }
            try (InputStream in = conn.getInputStream()) {
                byte[] bytes = in.readNBytes(MAX_IMAGE_BYTES + 1);
                if (bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
                    return null;
                }
                return ImageIO.read(new ByteArrayInputStream(bytes));
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}
