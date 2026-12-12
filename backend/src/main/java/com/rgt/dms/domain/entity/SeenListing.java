package com.rgt.dms.domain.entity;
import jakarta.persistence.*;
import java.time.Instant;

@Entity
public class SeenListing {
    @Id public String listingKey;
    @Version public Long version;
    public Instant firstSeen;
    public SeenListing() {}
    public SeenListing(String key) { listingKey=key; firstSeen=Instant.now(); }
}
