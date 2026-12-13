package com.rgt.dms.research;

import jakarta.persistence.*;
import java.time.*;
import com.fasterxml.jackson.annotation.JsonIgnore;

@Entity
public class PickCampaign {
    @Id public String id;
    @Version public Long version;
    public Instant started;
    public Instant deadline;
    public Instant finished;
    public String direction;
    public int target;
    // Null preserves the original goal of tasks already running during upgrade.
    public Integer poolGoal;
    public Integer stockSent;
    // Null identifies pre-upgrade tasks, including partially processed stock queues.
    public Boolean chinaFirst;
    public boolean scheduled;
    public String phase;
    @Column(length=500) public String message;
    public int rounds;
    public int emptyRounds;
    public int sent;
    public int collected;
    public String researchId;
    public Long jobId;
    public int attempts;
    public Instant retryAt;
    public String wave;
    public String waveState;
    public String matrixId;
    public String submission;
    public Integer matrixSize;
    public int waveSize;
    public int waveDone;
    @JsonIgnore @Column(columnDefinition="text") public String waveIds;
    @JsonIgnore @Column(columnDefinition="text") public String remaining;
}
