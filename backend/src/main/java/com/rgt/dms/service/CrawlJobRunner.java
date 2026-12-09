package com.rgt.dms.service;

import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

@Component
public class CrawlJobRunner {

    private final CrawlJobService crawlJobService;

    public CrawlJobRunner(CrawlJobService crawlJobService) {
        this.crawlJobService = crawlJobService;
    }

    @Async("crawlExecutor")
    public void run(Long jobId) {
        crawlJobService.executeJob(jobId);
    }
}
