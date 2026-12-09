package com.rgt.dms.domain.entity;

import com.rgt.dms.domain.enums.Platform;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "platform_accounts")
public class PlatformAccount {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Platform platform;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(columnDefinition = "CLOB")
    private String credentialsEncrypted;

    @Column(length = 500)
    private String proxyUrl;

    private Integer rateLimitMs = 500;

    @Column(nullable = false)
    private Boolean enabled = true;

    @Column(nullable = false)
    private Boolean mockMode = true;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();
}
