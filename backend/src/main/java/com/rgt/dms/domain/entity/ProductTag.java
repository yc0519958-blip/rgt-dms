package com.rgt.dms.domain.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

import java.time.Instant;

@Getter
@Setter
@Entity
@Table(name = "product_tags", indexes = {
        @Index(name = "idx_product_tag_unique", columnList = "productId,tagId", unique = true)
})
public class ProductTag {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long productId;

    @Column(nullable = false)
    private Long tagId;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();
}
