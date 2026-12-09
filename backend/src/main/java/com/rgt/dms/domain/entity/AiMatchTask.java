package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.AiMatchTaskStatus;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "ai_match_tasks", indexes = {
        @Index(name = "idx_ai_match_raw", columnList = "rawId"),
        @Index(name = "idx_ai_match_status", columnList = "status")
})
public class AiMatchTask {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long rawId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    private AiMatchTaskStatus status = AiMatchTaskStatus.PENDING;

    @Column(columnDefinition = "CLOB")
    private String resultJson;

    @Column(length = 1000)
    private String errorMessage;

    /** Ready-to-paste Cursor prompt (generated on create). */
    @Column(columnDefinition = "CLOB")
    private String cursorPrompt;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    @PreUpdate
    public void onUpdate() {
        this.updatedAt = Instant.now();
    }
}
