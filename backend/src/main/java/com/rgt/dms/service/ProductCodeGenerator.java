package com.rgt.dms.service;

import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.repository.ProductRepository;
import org.springframework.stereotype.Service;

@Service
public class ProductCodeGenerator {

    public static final String PREFIX = "FC";
    public static final int WIDTH = 7;

    private final ProductRepository productRepository;
    private final Object lock = new Object();

    public ProductCodeGenerator(ProductRepository productRepository) {
        this.productRepository = productRepository;
    }

    public String nextCode() {
        synchronized (lock) {
            long next = 1L;
            Product latest = productRepository.findTopByProductCodeStartingWithOrderByProductCodeDesc(PREFIX);
            if (latest != null && latest.getProductCode() != null) {
                String code = latest.getProductCode().trim();
                if (code.startsWith(PREFIX) && code.length() > PREFIX.length()) {
                    try {
                        next = Long.parseLong(code.substring(PREFIX.length())) + 1;
                    } catch (NumberFormatException ignored) {
                        next = productRepository.count() + 1;
                    }
                }
            }
            return PREFIX + String.format("%0" + WIDTH + "d", next);
        }
    }

    public void assignIfMissing(Product product) {
        if (product.getProductCode() == null || product.getProductCode().isBlank()) {
            product.setProductCode(nextCode());
        }
    }
}
