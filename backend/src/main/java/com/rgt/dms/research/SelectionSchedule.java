package com.rgt.dms.research;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
public class SelectionSchedule {
    @Id public int id = 1;
    @Version public Long version;
    @Column(columnDefinition="text") public String settings;
    public String lastSlot;
    public String lastRun;
    public Instant leaseUntil;
    public Instant heartbeat;
    public int attempts;
    public String reviewRun;
    public Integer reviewCount;
}
