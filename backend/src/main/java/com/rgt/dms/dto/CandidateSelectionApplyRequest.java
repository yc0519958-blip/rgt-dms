package com.rgt.dms.dto;

import lombok.Data;

import java.util.List;

@Data
public class CandidateSelectionApplyRequest {
    private String batchId;
    private List<Item> items;

    @Data
    public static class Item {
        private Long id;
        private String grade;
        private String note;
    }
}
