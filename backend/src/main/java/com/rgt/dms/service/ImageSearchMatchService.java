package com.rgt.dms.service;

import com.rgt.dms.domain.entity.ImageSearchJob;
import com.rgt.dms.domain.entity.ImageSearchMatch;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.enums.ImageSearchMatchStatus;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.dto.ImageSearchMatchDto;
import com.rgt.dms.dto.ImageSearchOfferItem;
import com.rgt.dms.dto.ImageSearchOffersReportRequest;
import com.rgt.dms.repository.ImageSearchJobRepository;
import com.rgt.dms.repository.ImageSearchMatchRepository;
import com.rgt.dms.repository.ProductRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
public class ImageSearchMatchService {

    private final ImageSearchMatchRepository matchRepository;
    private final ImageSearchJobRepository jobRepository;
    private final ProductRepository productRepository;

    public ImageSearchMatchService(ImageSearchMatchRepository matchRepository,
                                   ImageSearchJobRepository jobRepository,
                                   ProductRepository productRepository) {
        this.matchRepository = matchRepository;
        this.jobRepository = jobRepository;
        this.productRepository = productRepository;
    }

    @Transactional(readOnly = true)
    public List<ImageSearchMatchDto> listByAsin(String asin) {
        String key = normalizeAsin(asin);
        if (key == null) {
            return List.of();
        }
        try {
            return matchRepository.findBySourceAsinOrderByMatchRankAscIdAsc(key).stream()
                    .map(m -> {
                        try {
                            return toDto(m);
                        } catch (Exception e) {
                            return toDtoSafe(m);
                        }
                    })
                    .toList();
        } catch (Exception e) {
            return List.of();
        }
    }

    @Transactional(readOnly = true)
    public List<ImageSearchMatchDto> listByJobId(Long jobId) {
        if (jobId == null) {
            return List.of();
        }
        return matchRepository.findByJobIdOrderByMatchRankAscIdAsc(jobId).stream()
                .map(this::toDto)
                .toList();
    }

    /**
     * 图搜页上报前 3 条 offer：写入/更新为「待抓取」（可带 title / imageUrl）。
     */
    @Transactional
    public List<ImageSearchMatchDto> reportOffers(Long jobId, ImageSearchOffersReportRequest request) {
        ImageSearchJob job = jobRepository.findById(jobId)
                .orElseThrow(() -> new IllegalArgumentException("图搜任务不存在: " + jobId));
        String asin = normalizeAsin(job.getSourceAsin());
        if (asin == null) {
            throw new IllegalArgumentException("该图搜任务未绑定亚马逊 ASIN，无法建立关联");
        }

        List<ImageSearchOfferItem> items = normalizeOfferItems(request, 3);
        if (items.isEmpty()) {
            throw new IllegalArgumentException("没有可关联的 offerId");
        }

        List<ImageSearchMatch> saved = new ArrayList<>();
        for (int i = 0; i < items.size(); i++) {
            ImageSearchOfferItem item = items.get(i);
            String offerId = item.getOfferId();
            int rank = i + 1;
            ImageSearchMatch row = matchRepository.findFirstByJobIdAndOfferId(jobId, offerId)
                    .or(() -> matchRepository.findFirstBySourceAsinAndOfferId(asin, offerId))
                    .orElseGet(ImageSearchMatch::new);
            row.setJobId(jobId);
            row.setSourcePlatform(job.getSourcePlatform() != null ? job.getSourcePlatform() : Platform.AMAZON);
            row.setSourceAsin(asin);
            row.setSourceRawId(job.getSourceRawId());
            row.setMatchRank(rank);
            row.setOfferId(offerId);
            if (row.getStatus() != ImageSearchMatchStatus.INGESTED) {
                row.setStatus(ImageSearchMatchStatus.PENDING_SCRAPE);
                row.setErrorMessage(null);
            }
            if (row.getProductUrl() == null || row.getProductUrl().isBlank()) {
                row.setProductUrl("https://detail.1688.com/offer/" + offerId + ".html");
            }
            String title = blankToNull(item.getTitle());
            if (title != null) {
                row.setTitle(title);
            }
            String imageUrl = blankToNull(item.getImageUrl());
            if (imageUrl != null && imageUrl.matches("(?i)^https?://.+")) {
                row.setImageUrl(imageUrl);
            }
            row.setUpdatedAt(Instant.now());
            if (row.getCreatedAt() == null) {
                row.setCreatedAt(Instant.now());
            }
            productRepository.findByPlatformAndPlatformProductId(Platform.ALIBABA_1688, offerId)
                    .ifPresent(p -> {
                        row.setStatus(ImageSearchMatchStatus.INGESTED);
                        row.setLinkedProductId(p.getId());
                        if (row.getTitle() == null || row.getTitle().isBlank()) {
                            row.setTitle(p.getTitle());
                        }
                        if (row.getImageUrl() == null || row.getImageUrl().isBlank()) {
                            String img = firstImageFromProduct(p);
                            if (img != null) {
                                row.setImageUrl(img);
                            }
                        }
                    });
            saved.add(matchRepository.save(row));
        }
        return saved.stream().map(this::toDto).toList();
    }

    /** @deprecated use {@link #reportOffers(Long, ImageSearchOffersReportRequest)} */
    @Transactional
    public List<ImageSearchMatchDto> reportOffers(Long jobId, List<String> offerIds) {
        ImageSearchOffersReportRequest req = new ImageSearchOffersReportRequest();
        req.setOfferIds(offerIds == null ? List.of() : offerIds);
        return reportOffers(jobId, req);
    }

    @Transactional
    public void markIngested(Long jobId, String sourceAsin, String offerId, Product product) {
        String oid = offerId == null ? null : offerId.trim();
        if (oid == null || oid.isEmpty() || product == null) {
            return;
        }
        String asin = normalizeAsin(sourceAsin);
        ImageSearchMatch row = null;
        if (jobId != null) {
            row = matchRepository.findFirstByJobIdAndOfferId(jobId, oid).orElse(null);
        }
        if (row == null && asin != null) {
            row = matchRepository.findFirstBySourceAsinAndOfferId(asin, oid).orElse(null);
        }
        if (row == null) {
            if (asin == null) {
                return;
            }
            // Create a slot if job reported late / single-detail scrape with source binding
            row = new ImageSearchMatch();
            row.setJobId(jobId);
            row.setSourcePlatform(Platform.AMAZON);
            row.setSourceAsin(asin);
            row.setMatchRank(nextRank(asin));
            row.setOfferId(oid);
            row.setCreatedAt(Instant.now());
            row.setProductUrl("https://detail.1688.com/offer/" + oid + ".html");
        }
        row.setStatus(ImageSearchMatchStatus.INGESTED);
        row.setLinkedProductId(product.getId());
        row.setTitle(product.getTitle());
        row.setProductUrl(product.getProductUrl() != null
                ? product.getProductUrl()
                : "https://detail.1688.com/offer/" + oid + ".html");
        try {
            String images = product.getImagesJson();
            if (images != null && images.contains("http")) {
                // best-effort first url from JSON array
                int start = images.indexOf("http");
                if (start >= 0) {
                    int end = images.indexOf('"', start);
                    if (end > start) {
                        row.setImageUrl(images.substring(start, end));
                    }
                }
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        row.setErrorMessage(null);
        row.setUpdatedAt(Instant.now());
        matchRepository.save(row);
    }

    @Transactional
    public void markFailed(Long jobId, String sourceAsin, String offerId, String error) {
        String oid = offerId == null ? null : offerId.trim();
        if (oid == null || oid.isEmpty()) {
            return;
        }
        String asin = normalizeAsin(sourceAsin);
        ImageSearchMatch row = null;
        if (jobId != null) {
            row = matchRepository.findFirstByJobIdAndOfferId(jobId, oid).orElse(null);
        }
        if (row == null && asin != null) {
            row = matchRepository.findFirstBySourceAsinAndOfferId(asin, oid).orElse(null);
        }
        if (row == null) {
            return;
        }
        if (row.getStatus() == ImageSearchMatchStatus.INGESTED) {
            return;
        }
        row.setStatus(ImageSearchMatchStatus.FAILED);
        row.setErrorMessage(error == null || error.isBlank() ? "抓取失败" : error.trim());
        row.setUpdatedAt(Instant.now());
        matchRepository.save(row);
    }

    private int nextRank(String asin) {
        List<ImageSearchMatch> existing = matchRepository.findBySourceAsinOrderByMatchRankAscIdAsc(asin);
        int max = 0;
        for (ImageSearchMatch m : existing) {
            if (m.getMatchRank() != null && m.getMatchRank() > max) {
                max = m.getMatchRank();
            }
        }
        return Math.min(max + 1, 3);
    }

    private ImageSearchMatchDto toDto(ImageSearchMatch m) {
        String productCode = null;
        String imageUrl = m.getImageUrl();
        String title = m.getTitle();
        if (m.getLinkedProductId() != null) {
            try {
                Product p = productRepository.findById(m.getLinkedProductId()).orElse(null);
                if (p != null) {
                    productCode = p.getProductCode();
                    if (imageUrl == null || imageUrl.isBlank()) {
                        imageUrl = firstImageFromProduct(p);
                    }
                    if (title == null || title.isBlank()) {
                        title = p.getTitle();
                    }
                }
            } catch (Exception ignored) {
                productCode = null;
            }
        }
        return ImageSearchMatchDto.builder()
                .id(m.getId())
                .jobId(m.getJobId())
                .sourcePlatform(m.getSourcePlatform())
                .sourceAsin(m.getSourceAsin())
                .sourceRawId(m.getSourceRawId())
                .matchRank(m.getMatchRank())
                .offerId(m.getOfferId())
                .status(m.getStatus())
                .statusLabel(statusLabel(m.getStatus()))
                .linkedProductId(m.getLinkedProductId())
                .linkedProductCode(productCode)
                .title(title)
                .imageUrl(imageUrl)
                .productUrl(m.getProductUrl())
                .errorMessage(m.getErrorMessage())
                .createdAt(m.getCreatedAt())
                .updatedAt(m.getUpdatedAt())
                .build();
    }

    private ImageSearchMatchDto toDtoSafe(ImageSearchMatch m) {
        return ImageSearchMatchDto.builder()
                .id(m.getId())
                .jobId(m.getJobId())
                .sourcePlatform(m.getSourcePlatform())
                .sourceAsin(m.getSourceAsin())
                .sourceRawId(m.getSourceRawId())
                .matchRank(m.getMatchRank())
                .offerId(m.getOfferId())
                .status(m.getStatus())
                .statusLabel(statusLabel(m.getStatus()))
                .linkedProductId(m.getLinkedProductId())
                .title(m.getTitle())
                .imageUrl(m.getImageUrl())
                .productUrl(m.getProductUrl())
                .errorMessage(m.getErrorMessage())
                .createdAt(m.getCreatedAt())
                .updatedAt(m.getUpdatedAt())
                .build();
    }

    private static String statusLabel(ImageSearchMatchStatus status) {
        if (status == null) {
            return "未知";
        }
        return switch (status) {
            case PENDING_SCRAPE -> "待抓取";
            case INGESTED -> "已入库";
            case FAILED -> "失败";
        };
    }

    private static String normalizeAsin(String asin) {
        if (asin == null) {
            return null;
        }
        String s = asin.trim().toUpperCase();
        return s.isEmpty() ? null : s;
    }

    private static List<String> normalizeOfferIds(List<String> offerIds, int max) {
        Set<String> seen = new LinkedHashSet<>();
        if (offerIds == null) {
            return List.of();
        }
        for (String raw : offerIds) {
            if (raw == null) {
                continue;
            }
            String id = raw.trim();
            if (!id.matches("\\d{6,}")) {
                continue;
            }
            seen.add(id);
            if (seen.size() >= max) {
                break;
            }
        }
        return new ArrayList<>(seen);
    }

    private static List<ImageSearchOfferItem> normalizeOfferItems(ImageSearchOffersReportRequest request, int max) {
        Map<String, ImageSearchOfferItem> byId = new LinkedHashMap<>();
        if (request != null && request.getOffers() != null) {
            for (ImageSearchOfferItem raw : request.getOffers()) {
                if (raw == null || raw.getOfferId() == null) {
                    continue;
                }
                String id = raw.getOfferId().trim();
                if (!id.matches("\\d{6,}") || byId.containsKey(id)) {
                    continue;
                }
                ImageSearchOfferItem item = new ImageSearchOfferItem();
                item.setOfferId(id);
                item.setTitle(blankToNull(raw.getTitle()));
                String img = blankToNull(raw.getImageUrl());
                if (img != null && img.matches("(?i)^https?://.+")) {
                    item.setImageUrl(img);
                }
                byId.put(id, item);
                if (byId.size() >= max) {
                    break;
                }
            }
        }
        if (byId.isEmpty() && request != null) {
            for (String id : normalizeOfferIds(request.getOfferIds(), max)) {
                ImageSearchOfferItem item = new ImageSearchOfferItem();
                item.setOfferId(id);
                byId.put(id, item);
            }
        }
        return new ArrayList<>(byId.values());
    }

    private static String firstImageFromProduct(Product p) {
        if (p == null) {
            return null;
        }
        try {
            String images = p.getImagesJson();
            if (images != null && images.contains("http")) {
                int start = images.indexOf("http");
                if (start >= 0) {
                    int end = images.indexOf('"', start);
                    if (end > start) {
                        return images.substring(start, end);
                    }
                }
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        return null;
    }

    private static String blankToNull(String s) {
        if (s == null) {
            return null;
        }
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }
}
