package com.rgt.dms.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rgt.dms.crawl.AmazonMarketplaces;
import com.rgt.dms.domain.entity.AmazonKeywordBatchJob;
import com.rgt.dms.domain.enums.AmazonKeywordBatchJobStatus;
import com.rgt.dms.dto.AmazonKeywordBatchCompleteRequest;
import com.rgt.dms.dto.AmazonKeywordBatchCreateRequest;
import com.rgt.dms.dto.AmazonKeywordBatchRunningRequest;
import com.rgt.dms.repository.AmazonKeywordBatchJobRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
public class AmazonKeywordBatchJobService {

    private static final int MAX_KEYWORDS = 100;
    private static final Set<AmazonKeywordBatchJobStatus> ACTIVE = Set.of(
            AmazonKeywordBatchJobStatus.CLAIMED,
            AmazonKeywordBatchJobStatus.RUNNING,
            AmazonKeywordBatchJobStatus.PAUSED
    );
    private static final Set<AmazonKeywordBatchJobStatus> QUEUE_VISIBLE = Set.of(
            AmazonKeywordBatchJobStatus.PENDING,
            AmazonKeywordBatchJobStatus.CLAIMED,
            AmazonKeywordBatchJobStatus.RUNNING,
            AmazonKeywordBatchJobStatus.PAUSED
    );

    private final AmazonKeywordBatchJobRepository repository;
    private final ObjectMapper objectMapper;

    public AmazonKeywordBatchJobService(AmazonKeywordBatchJobRepository repository, ObjectMapper objectMapper) {
        this.repository = repository;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public Map<String, Object> create(AmazonKeywordBatchCreateRequest request) {
        List<String> keywords = normalizeKeywords(request.getKeywords());
        if (keywords.isEmpty()) {
            throw new IllegalArgumentException("请至少提供 1 个关键词");
        }
        if (keywords.size() > MAX_KEYWORDS) {
            throw new IllegalArgumentException("一次最多采集 " + MAX_KEYWORDS + " 个不同关键词");
        }

        AmazonKeywordBatchJob job = new AmazonKeywordBatchJob();
        try {
            job.setKeywordsJson(objectMapper.writeValueAsString(keywords));
        } catch (Exception e) {
            throw new IllegalArgumentException("关键词序列化失败");
        }
        job.setSite(AmazonMarketplaces.normalizeSite(request.getSite()));
        int start = request.getStartPage() == null ? 1 : request.getStartPage();
        int end = request.getEndPage() == null ? 6 : request.getEndPage();
        if (start < 1) start = 1;
        if (start > 9999) start = 9999;
        if (end < 0) end = 0;
        if (end > 9999) end = 9999;
        if (end > 0 && end < start) end = start;
        job.setStartPage(start);
        job.setEndPage(end);
        job.setWaitSellerSprite(request.getWaitSellerSprite() == null || Boolean.TRUE.equals(request.getWaitSellerSprite()));
        job.setStatus(AmazonKeywordBatchJobStatus.PENDING);
        job.setCreatedAt(Instant.now());
        return toMap(repository.save(job));
    }

    /**
     * Claim next PENDING only when no CLAIMED/RUNNING job exists (one active at a time).
     */
    @Transactional
    public Map<String, Object> claim() {
        if (repository.countByStatusIn(ACTIVE) > 0) {
            return null;
        }
        List<AmazonKeywordBatchJob> pending = repository.findByStatusForUpdate(
                AmazonKeywordBatchJobStatus.PENDING, PageRequest.of(0, 1));
        if (pending.isEmpty()) {
            return null;
        }
        AmazonKeywordBatchJob job = pending.get(0);
        job.setStatus(AmazonKeywordBatchJobStatus.CLAIMED);
        job.setClaimedAt(Instant.now());
        job.setErrorMessage(null);
        return toMap(repository.save(job));
    }

    @Transactional
    public Map<String, Object> markRunning(Long id, AmazonKeywordBatchRunningRequest request) {
        AmazonKeywordBatchJob job = getEntity(id);
        if (job.getStatus() != AmazonKeywordBatchJobStatus.CLAIMED
                && job.getStatus() != AmazonKeywordBatchJobStatus.RUNNING
                && job.getStatus() != AmazonKeywordBatchJobStatus.PAUSED) {
            throw new IllegalArgumentException("任务状态不允许标记 RUNNING: " + job.getStatus());
        }
        String batchId = request == null ? null : blankToNull(request.getBatchId());
        if (batchId != null) {
            job.setBatchId(batchId);
        }
        job.setStatus(AmazonKeywordBatchJobStatus.RUNNING);
        if (job.getStartedAt() == null) {
            job.setStartedAt(Instant.now());
        }
        job.setErrorMessage(null);
        return toMap(repository.save(job));
    }

    @Transactional
    public Map<String, Object> markPaused(Long id) {
        AmazonKeywordBatchJob job = getEntity(id);
        if (job.getStatus() != AmazonKeywordBatchJobStatus.RUNNING
                && job.getStatus() != AmazonKeywordBatchJobStatus.CLAIMED
                && job.getStatus() != AmazonKeywordBatchJobStatus.PAUSED) {
            throw new IllegalArgumentException("任务状态不允许暂停: " + job.getStatus());
        }
        job.setStatus(AmazonKeywordBatchJobStatus.PAUSED);
        return toMap(repository.save(job));
    }

    @Transactional
    public Map<String, Object> complete(Long id, AmazonKeywordBatchCompleteRequest request) {
        AmazonKeywordBatchJob job = getEntity(id);
        if (request != null && request.isOk()) {
            job.setStatus(AmazonKeywordBatchJobStatus.COMPLETED);
            job.setErrorMessage(null);
        } else {
            job.setStatus(AmazonKeywordBatchJobStatus.FAILED);
            String err = request == null ? null : request.getError();
            job.setErrorMessage(err == null || err.isBlank() ? "关键词批量采集失败" : err.trim());
        }
        job.setCompletedAt(Instant.now());
        return toMap(repository.save(job));
    }

    @Transactional(readOnly = true)
    public Map<String, Object> get(Long id) {
        return toMap(getEntity(id));
    }

    @Transactional(readOnly = true)
    public Map<String, Object> latestActive() {
        return repository.findFirstByStatusInOrderByCreatedAtDesc(QUEUE_VISIBLE)
                .map(this::toMap)
                .orElse(null);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listRecent(int page, int size) {
        int p = Math.max(0, page);
        int s = Math.min(Math.max(1, size), 100);
        var result = repository.findAllByOrderByCreatedAtDesc(PageRequest.of(p, s));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("items", result.getContent().stream().map(this::toMap).toList());
        out.put("total", result.getTotalElements());
        out.put("page", p);
        out.put("size", s);
        return out;
    }

    private AmazonKeywordBatchJob getEntity(Long id) {
        return repository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("亚马逊关键词任务不存在: " + id));
    }

    private List<String> normalizeKeywords(List<String> raw) {
        LinkedHashSet<String> seen = new LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        if (raw == null) return out;
        for (String item : raw) {
            if (item == null) continue;
            String keyword = item.trim();
            if (keyword.isEmpty()) continue;
            String key = keyword.toLowerCase(Locale.ROOT);
            if (!seen.add(key)) continue;
            out.add(keyword);
        }
        return out;
    }

    private Map<String, Object> toMap(AmazonKeywordBatchJob job) {
        List<String> keywords = parseKeywords(job.getKeywordsJson());
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", job.getId());
        map.put("keywords", keywords);
        map.put("keywordCount", keywords.size());
        map.put("site", job.getSite());
        map.put("startPage", job.getStartPage());
        map.put("endPage", job.getEndPage());
        map.put("waitSellerSprite", job.getWaitSellerSprite() == null || Boolean.TRUE.equals(job.getWaitSellerSprite()));
        map.put("status", job.getStatus() == null ? null : job.getStatus().name());
        map.put("batchId", job.getBatchId());
        map.put("errorMessage", job.getErrorMessage());
        map.put("createdAt", job.getCreatedAt());
        map.put("claimedAt", job.getClaimedAt());
        map.put("startedAt", job.getStartedAt());
        map.put("completedAt", job.getCompletedAt());
        return map;
    }

    private List<String> parseKeywords(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private static String blankToNull(String value) {
        if (value == null) return null;
        String t = value.trim();
        return t.isEmpty() ? null : t;
    }
}
