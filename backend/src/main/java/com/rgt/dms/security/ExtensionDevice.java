package com.rgt.dms.security;
import jakarta.persistence.*;
import java.time.Instant;
@Entity
class ExtensionDevice {
    @Id String id;
    @Version Long version;
    Long ownerId;
    @Column(unique=true) String digest;
    Instant expires;
    boolean paired;
}
