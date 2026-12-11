package com.rgt.dms.research;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import java.time.Instant;

@Entity @Getter @Setter
public class ResearchMemory {
    @Id private String memoryKey;
    @Version private Long version;
    private String label;
    private String lastRunId;
    private Instant lastUsed;
}
