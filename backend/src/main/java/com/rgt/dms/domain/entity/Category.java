package com.rgt.dms.domain.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "categories", indexes = {
        @Index(name = "idx_category_parent", columnList = "parentId")
})
public class Category {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 120)
    private String name;

    private Long parentId;

    @Column(length = 500)
    private String path;

    @Column(length = 64)
    private String code;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();
}
