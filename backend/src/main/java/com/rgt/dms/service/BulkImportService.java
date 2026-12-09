package com.rgt.dms.service;

import com.rgt.dms.common.ImageUrls;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.ProductStatus;
import com.rgt.dms.repository.ProductRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Locale;
import java.util.Map;

@Service
public class BulkImportService {

    private final ProductRepository productRepository;
    private final ProductCodeGenerator productCodeGenerator;

    public BulkImportService(ProductRepository productRepository, ProductCodeGenerator productCodeGenerator) {
        this.productRepository = productRepository;
        this.productCodeGenerator = productCodeGenerator;
    }

    /**
     * Generate sample catalog rows for index / query smoke tests.
     */
    @Transactional
    public Map<String, Object> generateSamples(int count, Platform platform) {
        int safe = Math.max(1, Math.min(count, 50000));
        Platform p = platform == null ? Platform.AMAZON : platform;
        int created = 0;
        for (int i = 1; i <= safe; i++) {
            String pid = "bulk-" + p.name().toLowerCase(Locale.ROOT) + "-" + System.currentTimeMillis() + "-" + i;
            if (productRepository.findByPlatformAndPlatformProductId(p, pid).isPresent()) {
                continue;
            }
            Product product = new Product();
            product.setPlatform(p);
            product.setPlatformProductId(pid);
            product.setSku("BULK-" + i);
            product.setTitle("[" + p.name() + "] Bulk Sample Product " + i);
            product.setCopywriting("Bulk imported sample for performance validation #" + i);
            product.setPrice(BigDecimal.valueOf(5 + (i % 100) * 0.37).setScale(2, RoundingMode.HALF_UP));
            product.setCurrency("EUR");
            product.setSize(i % 2 == 0 ? "M" : "L");
            product.setColor(i % 3 == 0 ? "Black" : "Blue");
            product.setWeight(BigDecimal.valueOf(0.3 + (i % 10) * 0.05).setScale(3, RoundingMode.HALF_UP));
            product.setWeightUnit("kg");
            product.setProductUrl("https://example.com/p/" + pid);
            product.setPurchaseUrl("https://supplier.example.com/" + pid);
            product.setAttrsJson("{\"source\":\"bulk\"}");
            product.setStatus(ProductStatus.CLEANED);
            product.setCreatedBy("bulk");
            product.setUpdatedBy("bulk");
            productCodeGenerator.assignIfMissing(product);
            int imageCount = 3 + (i % 5); // 3~7 images, first is main
            product.setImagesJson(ImageUrls.toJson(ImageUrls.placeholder(product.getProductCode(), imageCount)));
            productRepository.save(product);
            created++;
            if (i % 500 == 0) {
                productRepository.flush();
            }
        }
        return Map.of("requested", safe, "created", created, "totalProducts", productRepository.count());
    }
}
