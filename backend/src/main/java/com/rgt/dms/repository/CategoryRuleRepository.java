package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.CategoryRule;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CategoryRuleRepository extends JpaRepository<CategoryRule, Long> {
    List<CategoryRule> findByEnabledTrueOrderByPriorityAsc();
}
