package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.SelectionGrade;
import jakarta.persistence.*;
import java.time.Instant;

/** One US ASIN per decision. Survives moving the candidate to the clean queue. */
@Entity
@Table(indexes={@Index(name="pick_day",columnList="grade,approvedAt"),
        @Index(name="pick_run",columnList="campaignId,grade"),
        @Index(name="pick_review",columnList="grade,reviewedAt")})
public class PickRecord {
    @Id public String asin;
    @Version public Long version;
    public Long candidateId;
    public String campaignId;
    public Long rawId;
    @Column(length=500) public String title;
    @Column(length=1000) public String image;
    @Column(length=500) public String reason;
    @Enumerated(EnumType.STRING) public SelectionGrade grade;
    public Instant approvedAt;
    public Instant reviewedAt;
    public String weight;
    public String sellerCount;
    public String reviews;
    public String keyword;
    @Column(columnDefinition="text") public String competition;
    @com.fasterxml.jackson.annotation.JsonIgnore @Column(columnDefinition="text")
    public String marketEvidence;
    @com.fasterxml.jackson.annotation.JsonIgnore @Column(columnDefinition="text")
    public String manualEvidence;
    @com.fasterxml.jackson.annotation.JsonIgnore
    public Long pictureHash;
}
