package com.rgt.dms.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class CandidateGradeUpdateRequest {
    @NotBlank
    private String grade;

    private String note;
}
