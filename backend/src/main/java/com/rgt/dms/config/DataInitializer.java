package com.rgt.dms.config;

import com.rgt.dms.domain.entity.Category;
import com.rgt.dms.domain.entity.CategoryRule;
import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.entity.Product;
import com.rgt.dms.domain.entity.Tag;
import com.rgt.dms.domain.entity.UserAccount;
import com.rgt.dms.domain.enums.Platform;
import com.rgt.dms.domain.enums.RoleType;
import com.rgt.dms.repository.*;
import com.rgt.dms.service.ProductCodeGenerator;
import org.springframework.boot.CommandLineRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Component
public class DataInitializer implements CommandLineRunner {

    private final UserAccountRepository userAccountRepository;
    private final CategoryRepository categoryRepository;
    private final CategoryRuleRepository categoryRuleRepository;
    private final TagRepository tagRepository;
    private final PlatformAccountRepository platformAccountRepository;
    private final ProductRepository productRepository;
    private final ProductCodeGenerator productCodeGenerator;
    private final PasswordEncoder passwordEncoder;

    public DataInitializer(UserAccountRepository userAccountRepository,
                           CategoryRepository categoryRepository,
                           CategoryRuleRepository categoryRuleRepository,
                           TagRepository tagRepository,
                           PlatformAccountRepository platformAccountRepository,
                           ProductRepository productRepository,
                           ProductCodeGenerator productCodeGenerator,
                           PasswordEncoder passwordEncoder) {
        this.userAccountRepository = userAccountRepository;
        this.categoryRepository = categoryRepository;
        this.categoryRuleRepository = categoryRuleRepository;
        this.tagRepository = tagRepository;
        this.platformAccountRepository = platformAccountRepository;
        this.productRepository = productRepository;
        this.productCodeGenerator = productCodeGenerator;
        this.passwordEncoder = passwordEncoder;
    }

    @Override
    @Transactional
    public void run(String... args) {
        seedUsers();
        seedCategories();
        seedTags();
        seedAccounts();
        backfillProductCodes();
    }

    private void backfillProductCodes() {
        List<Product> products = productRepository.findAll().stream()
                .filter(p -> p.getProductCode() == null || p.getProductCode().isBlank())
                .toList();
        if (products.isEmpty()) return;
        long start = 1L;
        Product latest = productRepository.findTopByProductCodeStartingWithOrderByProductCodeDesc("FC");
        if (latest != null && latest.getProductCode() != null && latest.getProductCode().startsWith("FC")) {
            try {
                start = Long.parseLong(latest.getProductCode().substring(2)) + 1;
            } catch (NumberFormatException ignored) {
                start = 1L;
            }
        }
        int i = 0;
        for (Product product : products) {
            product.setProductCode("FC" + String.format("%07d", start + i));
            productRepository.save(product);
            i++;
            if (i % 500 == 0) {
                productRepository.flush();
            }
        }
    }

    private void seedUsers() {
        createUser("admin", "admin123", "系统管理员", RoleType.ADMIN);
        createUser("crawler", "crawl123", "采集员", RoleType.CRAWLER);
        createUser("operator", "oper123", "运营", RoleType.OPERATOR);
    }

    private void createUser(String username, String password, String displayName, RoleType role) {
        if (userAccountRepository.existsByUsername(username)) return;
        UserAccount user = new UserAccount();
        user.setUsername(username);
        user.setPasswordHash(passwordEncoder.encode(password));
        user.setDisplayName(displayName);
        user.setRole(role);
        userAccountRepository.save(user);
    }

    private void seedCategories() {
        if (categoryRepository.count() > 0) return;
        Category electronics = saveCategory("电子产品", null, "ELECTRONICS");
        Category apparel = saveCategory("服饰鞋包", null, "APPAREL");
        Category home = saveCategory("家居生活", null, "HOME");
        saveCategory("耳机音箱", electronics.getId(), "AUDIO");
        saveCategory("男装", apparel.getId(), "MEN");
        saveCategory("收纳整理", home.getId(), "STORAGE");

        CategoryRule r1 = new CategoryRule();
        r1.setKeyword("wireless");
        r1.setCategoryId(electronics.getId());
        r1.setPriority(10);
        categoryRuleRepository.save(r1);

        CategoryRule r2 = new CategoryRule();
        r2.setKeyword("shirt");
        r2.setCategoryId(apparel.getId());
        r2.setPriority(10);
        categoryRuleRepository.save(r2);

        CategoryRule r3 = new CategoryRule();
        r3.setKeyword("home");
        r3.setCategoryId(home.getId());
        r3.setPriority(10);
        categoryRuleRepository.save(r3);
    }

    private Category saveCategory(String name, Long parentId, String code) {
        Category c = new Category();
        c.setName(name);
        c.setParentId(parentId);
        c.setCode(code);
        if (parentId == null) {
            c.setPath(name);
        } else {
            Category parent = categoryRepository.findById(parentId).orElseThrow();
            c.setPath(parent.getPath() + "/" + name);
        }
        return categoryRepository.save(c);
    }

    private void seedTags() {
        createTag("电子", "#C62828");
        createTag("服饰", "#BF4A2E");
        createTag("家居", "#E53935");
        createTag("低价", "#F57C00");
    }

    private void createTag(String name, String color) {
        if (tagRepository.findByName(name).isPresent()) return;
        Tag tag = new Tag();
        tag.setName(name);
        tag.setColor(color);
        tagRepository.save(tag);
    }

    private void seedAccounts() {
        if (platformAccountRepository.count() > 0) return;
        for (Platform platform : Platform.values()) {
            PlatformAccount account = new PlatformAccount();
            account.setPlatform(platform);
            account.setName(platform.name() + " Mock Account");
            account.setMockMode(true);
            account.setEnabled(true);
            account.setRateLimitMs(200);
            account.setCredentialsEncrypted("{\"mode\":\"mock\"}");
            platformAccountRepository.save(account);
        }
    }
}
