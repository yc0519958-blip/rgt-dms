package com.rgt.dms.research;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import java.time.Instant;

@Entity @Getter @Setter
public class ResearchRun {
    @Id private String id;
    @Version private Long version;
    @Column(length=400) private String direction;
    @Enumerated(EnumType.STRING) private ResearchMode mode;
    private String webStage;
    @Column(length=400) private String feedback;
    private String status;
    private Instant createdAt;
    private Instant startedAt;
    private Long jobId;
    private String campaignId;
    private Integer campaignRound;
    private String requestedGroup;
    private Integer candidateCount;
    private Integer termBudget;
    private Integer pageBudget;
    private Boolean sampleAllowed;
    private Boolean chinaFirst;
    private boolean revisit;
    @Column(columnDefinition="text") private String actionsJson;
    @Column(columnDefinition="text") private String planJson;
    private String error;
}
