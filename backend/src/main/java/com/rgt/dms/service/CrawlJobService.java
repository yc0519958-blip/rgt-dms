package com.rgt.dms.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.common.PageResult;
import com.rgt.dms.crawl.*;
import com.rgt.dms.domain.entity.*;
import com.rgt.dms.domain.enums.JobStatus;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.dto.CrawlJobRequest;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.repository.*;
import com.rgt.dms.security.UserPrincipal;
import org.springframework.data.domain.PageRequest;
import org.springframework.context.annotation.Lazy;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
public class CrawlJobService {

    private final CrawlJobRepository crawlJobRepository;
    private final CrawlJobItemRepository crawlJobItemRepository;
    private final PlatformAccountRepository platformAccountRepository;
    private final RawProductRepository rawProductRepository;
    private final CollectorRegistry collectorRegistry;
    private final CandidateItemService candidateItemService;
    private final ObjectMapper objectMapper;
    private final CrawlJobRunner crawlJobRunner;

    public CrawlJobService(CrawlJobRepository crawlJobRepository,
                           CrawlJobItemRepository crawlJobItemRepository,
                           PlatformAccountRepository platformAccountRepository,
                           RawProductRepository rawProductRepository,
                           CollectorRegistry collectorRegistry,
                           CandidateItemService candidateItemService,
                           ObjectMapper objectMapper,
                           @Lazy CrawlJobRunner crawlJobRunner) {
        this.crawlJobRepository = crawlJobRepository;
        this.crawlJobItemRepository = crawlJobItemRepository;
        this.platformAccountRepository = platformAccountRepository;
        this.rawProductRepository = rawProductRepository;
        this.collectorRegistry = collectorRegistry;
        this.candidateItemService = candidateItemService;
        this.objectMapper = objectMapper;
        this.crawlJobRunner = crawlJobRunner;
    }

    public PageResult<CrawlJob> list(int page, int size) {
        return PageResult.from(crawlJobRepository.findAllByOrderByCreatedAtDesc(PageRequest.of(page, size)));
    }

    public CrawlJob get(Long id) {
        return crawlJobRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("抓取任务不存在: " + id));
    }

    public List<CrawlJobItem> items(Long jobId) {
        return crawlJobItemRepository.findByJobIdOrderByIdAsc(jobId);
    }

    @Transactional
    public CrawlJob createAndStart(CrawlJobRequest request) {
        CrawlJob job = new CrawlJob();
        job.setPlatform(request.getPlatform());
        job.setName(request.getName());
        job.setAccountId(request.getAccountId());
        job.setCreatedBy(currentUsername());
        try {
            Map<String, Object> config = new HashMap<>();
            String keyword = request.getKeyword();
            String site = normalizeSite(request.getPlatform(), request.getSite());
            String marketplaceHost = marketplaceHostFor(request.getPlatform(), site);
            config.put("keyword", keyword);
            config.put("site", site);
            config.put("marketplaceHost", marketplaceHost);
            if (marketplaceHost != null && keyword != null && !keyword.isBlank()) {
                config.put("searchUrl", buildSearchUrl(marketplaceHost, keyword));
            }
            config.put("categoryHint", request.getCategoryHint());
            config.put("targets", request.getTargets());
            config.put("limit", request.getLimit());
            job.setConfigJson(objectMapper.writeValueAsString(config));
        } catch (Exception e) {
            throw new IllegalArgumentException("任务配置无效");
        }
        job = crawlJobRepository.save(job);
        crawlJobRunner.run(job.getId());
        return job;
    }

    @Transactional
    public void executeJob(Long jobId) {
        CrawlJob job = crawlJobRepository.findById(jobId).orElse(null);
        if (job == null) return;
        job.setStatus(JobStatus.RUNNING);
        job.setStartedAt(Instant.now());
        appendLog(job, "Job started");
        crawlJobRepository.save(job);

        try {
            PlatformAccount account = null;
            if (job.getAccountId() != null) {
                account = platformAccountRepository.findById(job.getAccountId()).orElse(null);
            }
            if (job.getPlatform() == com.rgt.dms.domain.enums.Platform.AMAZON
                    && (account == null || Boolean.TRUE.equals(account.getMockMode()))) {
                throw new IllegalStateException("Amazon 任务需要已配置的实采账号，请使用浏览器扩展采集或配置真实接口");
            }
            Map<?, ?> config = objectMapper.readValue(job.getConfigJson(), Map.class);
            String site = asString(config.get("site"));
            String marketplaceHost = asString(config.get("marketplaceHost"));
            if (marketplaceHost == null || marketplaceHost.isBlank()) {
                marketplaceHost = marketplaceHostFor(job.getPlatform(), site);
            }
            String searchUrl = asString(config.get("searchUrl"));
            if ((searchUrl == null || searchUrl.isBlank()) && marketplaceHost != null) {
                searchUrl = buildSearchUrl(marketplaceHost, asString(config.get("keyword")));
            }
            CollectContext context = CollectContext.builder()
                    .platform(job.getPlatform())
                    .account(account)
                    .keyword(asString(config.get("keyword")))
                    .site(site)
                    .marketplaceHost(marketplaceHost)
                    .categoryHint(asString(config.get("categoryHint")))
                    .targets(asStringList(config.get("targets")))
                    .limit(asInt(config.get("limit"), 20))
                    .build();

            if (searchUrl != null && !searchUrl.isBlank()) {
                appendLog(job, "Search URL: " + searchUrl);
            }
            CollectResult result = collectorRegistry.get(job.getPlatform()).collect(context);
            appendLog(job, result.getMessage());
            if (job.getPlatform() == com.rgt.dms.domain.enums.Platform.AMAZON && !result.isSuccess()) {
                throw new IllegalStateException("Amazon 采集失败，未保存模拟数据: " + result.getMessage());
            }

            int success = 0;
            int failed = 0;
            for (CollectedItem item : result.getItems()) {
                CrawlJobItem jobItem = new CrawlJobItem();
                jobItem.setJobId(job.getId());
                jobItem.setTarget(item.getPlatformProductId());
                try {
                    if (job.getPlatform() == com.rgt.dms.domain.enums.Platform.AMAZON) {
                        saveAmazonCandidate(item, site, job.getId());
                    } else {
                        saveRaw(job, item);
                    }
                    jobItem.setStatus(JobStatus.SUCCESS);
                    jobItem.setMessage("OK");
                    success++;
                } catch (Exception ex) {
                    jobItem.setStatus(JobStatus.FAILED);
                    jobItem.setMessage(ex.getMessage());
                    failed++;
                }
                jobItem.setFinishedAt(Instant.now());
                crawlJobItemRepository.save(jobItem);
            }

            job.setTotalItems(result.getItems().size());
            job.setSuccessItems(success);
            job.setFailedItems(failed);
            job.setStatus(failed > 0 && success == 0 ? JobStatus.FAILED : JobStatus.SUCCESS);
            job.setFinishedAt(Instant.now());
            appendLog(job, "Job finished success=" + success + " failed=" + failed);
            if (job.getPlatform() == com.rgt.dms.domain.enums.Platform.AMAZON) {
                appendLog(job, "Amazon items synced to 候选数据");
            } else {
                // Do NOT auto-clean: leave RawProduct as RAW for 标准化清洗 manual processing.
                appendLog(job, "Raw items queued for manual clean (标准化清洗)");
            }
            crawlJobRepository.save(job);
        } catch (Exception ex) {
            job.setStatus(JobStatus.FAILED);
            job.setFinishedAt(Instant.now());
            appendLog(job, "Job failed: " + ex.getMessage());
            crawlJobRepository.save(job);
        }
    }

    private void saveRaw(CrawlJob job, CollectedItem item) throws Exception {
        RawProduct raw = rawProductRepository
                .findByPlatformAndPlatformProductId(job.getPlatform(), item.getPlatformProductId())
                .orElseGet(RawProduct::new);
        raw.setPlatform(job.getPlatform());
        raw.setPlatformProductId(item.getPlatformProductId());
        raw.setJobId(job.getId());
        // Persist normalized collected fields so cleaning can always map them.
        raw.setPayloadJson(objectMapper.writeValueAsString(item));
        raw.setStatus(ProductStatus.RAW);
        raw.setErrorMessage(null);
        rawProductRepository.save(raw);
    }

    private void saveAmazonCandidate(CollectedItem item, String site, Long jobId) {
        ExtensionIngestRequest request = new ExtensionIngestRequest();
        request.setPlatform(com.rgt.dms.domain.enums.Platform.AMAZON);
        request.setPlatformProductId(item.getPlatformProductId());
        request.setSource("platform-collector");
        request.setTitle(item.getTitle());
        request.setPrice(item.getPrice());
        request.setCurrency(item.getCurrency());
        request.setProductUrl(item.getProductUrl());
        request.setImagesJson(item.getImagesJson());
        Map<String, Object> attrs = item.getAttrs() == null ? new HashMap<>() : new HashMap<>(item.getAttrs());
        attrs.putIfAbsent("site", site);
        attrs.put("crawlJobId", jobId);
        request.setAttrs(attrs);
        candidateItemService.upsertFromAmazonIngest(request);
    }

    private void appendLog(CrawlJob job, String line) {
        String existing = job.getLogText() == null ? "" : job.getLogText();
        job.setLogText(existing + Instant.now() + " " + line + "\n");
    }

    private String currentUsername() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof UserPrincipal principal) {
            return principal.getUsername();
        }
        return "system";
    }

    private String asString(Object o) {
        return o == null ? null : String.valueOf(o);
    }

    @SuppressWarnings("unchecked")
    private List<String> asStringList(Object o) {
        if (o instanceof List<?> list) {
            return list.stream().map(String::valueOf).toList();
        }
        return List.of();
    }

    private int asInt(Object o, int def) {
        if (o instanceof Number n) return n.intValue();
        if (o != null) {
            try {
                return Integer.parseInt(String.valueOf(o));
            } catch (Exception ignored) {
            }
        }
        return def;
    }

    private String normalizeSite(com.rgt.dms.domain.enums.Platform platform, String site) {
        if (platform != com.rgt.dms.domain.enums.Platform.AMAZON) {
            return site == null || site.isBlank() ? null : site.trim().toUpperCase(Locale.ROOT);
        }
        return AmazonMarketplaces.normalizeSite(site);
    }

    private String marketplaceHostFor(com.rgt.dms.domain.enums.Platform platform, String site) {
        if (platform != com.rgt.dms.domain.enums.Platform.AMAZON) {
            return null;
        }
        return AmazonMarketplaces.hostFor(site);
    }

    private String buildSearchUrl(String marketplaceHost, String keyword) {
        if (marketplaceHost == null || marketplaceHost.isBlank()) {
            return null;
        }
        // Prefer site-aware builder when host matches a known marketplace.
        for (String code : new String[]{"US", "DE", "UK", "CA", "FR", "IT", "ES", "JP"}) {
            if (marketplaceHost.equalsIgnoreCase(AmazonMarketplaces.hostFor(code))) {
                return AmazonMarketplaces.searchUrl(code, keyword);
            }
        }
        String k = keyword == null ? "" : keyword.trim();
        return "https://" + marketplaceHost + "/s?k=" + java.net.URLEncoder.encode(k, java.nio.charset.StandardCharsets.UTF_8);
    }
}
