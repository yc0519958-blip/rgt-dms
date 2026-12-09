package com.rgt.dms.service;

import com.rgt.dms.domain.entity.ImageSearchJob;
import com.rgt.dms.domain.enums.ImageSearchJobStatus;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.dto.ImageSearchJobCompleteRequest;
import com.rgt.dms.dto.ImageSearchJobCreateRequest;
import com.rgt.dms.repository.ImageSearchJobRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
public class ImageSearchJobService {

    private static final Duration CLAIMED_STALE_AFTER = Duration.ofMinutes(15);

    private final ImageSearchJobRepository imageSearchJobRepository;

    public ImageSearchJobService(ImageSearchJobRepository imageSearchJobRepository) {
        this.imageSearchJobRepository = imageSearchJobRepository;
    }

    @Transactional
    public Map<String, Object> create(ImageSearchJobCreateRequest request) {
        String imageUrl = request.getImageUrl() == null ? "" : request.getImageUrl().trim();
        if (imageUrl.isEmpty() || !imageUrl.matches("(?i)^https?://.+")) {
            throw new IllegalArgumentException("图片网址无效");
        }
        ImageSearchJob job = new ImageSearchJob();
        job.setImageUrl(imageUrl);
        job.setStatus(ImageSearchJobStatus.PENDING);
        job.setCreatedAt(Instant.now());

        String asin = request.getSourceAsin() == null ? null : request.getSourceAsin().trim().toUpperCase();
        if (asin != null && !asin.isEmpty()) {
            job.setSourceAsin(asin);
            job.setSourceRawId(request.getSourceRawId());
            job.setSourcePlatform(request.getSourcePlatform() != null
                    ? request.getSourcePlatform()
                    : Platform.AMAZON);
        }

        job = imageSearchJobRepository.save(job);
        return toMap(job);
    }

    @Transactional
    public Map<String, Object> claim() {
        Instant staleBefore = Instant.now().minus(CLAIMED_STALE_AFTER);
        imageSearchJobRepository.reclaimStaleClaimed(
                staleBefore, ImageSearchJobStatus.PENDING, ImageSearchJobStatus.CLAIMED);

        List<ImageSearchJob> pending = imageSearchJobRepository.findByStatusForUpdate(
                ImageSearchJobStatus.PENDING, PageRequest.of(0, 1));
        if (pending.isEmpty()) {
            return null;
        }
        ImageSearchJob job = pending.get(0);
        job.setStatus(ImageSearchJobStatus.CLAIMED);
        job.setClaimedAt(Instant.now());
        job.setErrorMessage(null);
        return toMap(imageSearchJobRepository.save(job));
    }

    @Transactional(readOnly = true)
    public Map<String, Object> pendingCount() {
        long count = imageSearchJobRepository.countByStatus(ImageSearchJobStatus.PENDING);
        return Map.of("count", count);
    }

    @Transactional
    public Map<String, Object> complete(Long id, ImageSearchJobCompleteRequest request) {
        ImageSearchJob job = imageSearchJobRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("图搜任务不存在: " + id));
        if (request != null && request.isOk()) {
            job.setStatus(ImageSearchJobStatus.DONE);
            job.setErrorMessage(null);
        } else {
            job.setStatus(ImageSearchJobStatus.FAILED);
            String err = request == null ? null : request.getError();
            job.setErrorMessage(err == null || err.isBlank() ? "图搜失败" : err.trim());
        }
        job.setCompletedAt(Instant.now());
        return toMap(imageSearchJobRepository.save(job));
    }

    @Transactional(readOnly = true)
    public Map<String, Object> get(Long id) {
        ImageSearchJob job = imageSearchJobRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("图搜任务不存在: " + id));
        return toMap(job);
    }

    private static Map<String, Object> toMap(ImageSearchJob job) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", job.getId());
        map.put("imageUrl", job.getImageUrl());
        map.put("status", job.getStatus());
        map.put("sourcePlatform", job.getSourcePlatform());
        map.put("sourceAsin", job.getSourceAsin());
        map.put("sourceRawId", job.getSourceRawId());
        map.put("errorMessage", job.getErrorMessage());
        map.put("createdAt", job.getCreatedAt());
        map.put("claimedAt", job.getClaimedAt());
        map.put("completedAt", job.getCompletedAt());
        return map;
    }
}
