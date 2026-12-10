package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.dto.CandidateAsinExistsRequest;
import com.rgt.dms.dto.ExtensionIngestBatchRequest;
import com.rgt.dms.dto.ExtensionIngestRequest;
import com.rgt.dms.service.CandidateItemService;
import com.rgt.dms.service.ExtensionIngestService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/extension")
public class ExtensionIngestController {

    private final ExtensionIngestService extensionIngestService;
    private final CandidateItemService candidateItemService;

    public ExtensionIngestController(ExtensionIngestService extensionIngestService,
                                     CandidateItemService candidateItemService) {
        this.extensionIngestService = extensionIngestService;
        this.candidateItemService = candidateItemService;
    }

    @PostMapping("/ingest")
    public ApiResponse<Map<String, Object>> ingest(@Valid @RequestBody ExtensionIngestRequest request) {
        return ApiResponse.ok(extensionIngestService.ingest(request));
    }

    @PostMapping("/ingest-batch")
    public ApiResponse<Map<String, Object>> ingestBatch(@Valid @RequestBody ExtensionIngestBatchRequest request) {
        return ApiResponse.ok(extensionIngestService.ingestBatch(request));
    }

    @PostMapping("/candidate-asins/exists")
    public ApiResponse<Map<String, Object>> existingAsins(@RequestBody CandidateAsinExistsRequest request) {
        Platform platform = request == null || request.getPlatform() == null
                ? Platform.AMAZON
                : request.getPlatform();
        if (platform != Platform.AMAZON) {
            throw new IllegalArgumentException("目前仅支持 AMAZON ASIN 去重");
        }
        List<String> asins = request == null ? List.of() : request.getAsins();
        String site = request == null ? null : request.getSite();
        Map<String, Object> body = new LinkedHashMap<>();
        if (request != null && request.isRecordSearchHit()) {
            body.put("existing", candidateItemService.recordSearchHits(site, asins, request.getKeyword()));
            body.put("hitsRecorded", true);
        } else {
            body.put("existing", candidateItemService.existingAmazonAsins(site, asins));
        }
        return ApiResponse.ok(body);
    }
}
