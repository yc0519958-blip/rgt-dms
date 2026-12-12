package com.rgt.dms.dto;

import lombok.Data;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Data
public class CandidateSelectionMatrixResponse {
    private String batchId;
    private Instant createdAt;
    private int rows;
    private int cols;
    private String prompt;
    private boolean applied;
    private List<Long> skippedIds = new ArrayList<>();
    private List<Group> groups = new ArrayList<>();

    @Data
    public static class Group {
        private int groupIndex;
        private String title;
        private String imageUrl;
        private String svgUrl;
        private String fileName;
        private List<Cell> cells = new ArrayList<>();
    }

    @Data
    public static class Cell {
        private Long id;
        private String label;
        private String category;
        private String title;
        private String mainImageUrl;
        private int row;
        private int col;
        private boolean missingImage;
        // Kept as hex so the on-disk matrix can safely round-trip through JSON.
        private String pictureHash;
    }
}
