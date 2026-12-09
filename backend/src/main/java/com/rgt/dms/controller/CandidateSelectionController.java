package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.CandidateSelectionApplyRequest;
import com.rgt.dms.dto.CandidateSelectionApplyResponse;
import com.rgt.dms.dto.CandidateSelectionMatrixRequest;
import com.rgt.dms.dto.CandidateSelectionMatrixResponse;
import com.rgt.dms.service.CandidateSelectionService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.file.Path;

@RestController
@RequestMapping("/api/candidate-data/selection")
public class CandidateSelectionController {

    private final CandidateSelectionService candidateSelectionService;

    public CandidateSelectionController(CandidateSelectionService candidateSelectionService) {
        this.candidateSelectionService = candidateSelectionService;
    }

    @PostMapping("/matrix")
    public ApiResponse<CandidateSelectionMatrixResponse> matrix(@RequestBody CandidateSelectionMatrixRequest request) {
        return ApiResponse.ok(candidateSelectionService.createMatrix(request));
    }

    @PostMapping("/apply")
    public ApiResponse<CandidateSelectionApplyResponse> apply(@RequestBody CandidateSelectionApplyRequest request) {
        return ApiResponse.ok(candidateSelectionService.apply(request));
    }

    @GetMapping("/matrix/{batchId}")
    public ApiResponse<CandidateSelectionMatrixResponse> getMatrix(@PathVariable String batchId) {
        return ApiResponse.ok(candidateSelectionService.getMatrix(batchId));
    }

    @GetMapping("/files/{batchId}/{fileName}")
    public ResponseEntity<Resource> file(@PathVariable String batchId, @PathVariable String fileName) {
        Path path = candidateSelectionService.resolveFile(batchId, fileName);
        FileSystemResource resource = new FileSystemResource(path);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + fileName + "\"")
                .contentType(fileName.endsWith(".svg") ? MediaType.valueOf("image/svg+xml") : MediaType.IMAGE_PNG)
                .body(resource);
    }
}
