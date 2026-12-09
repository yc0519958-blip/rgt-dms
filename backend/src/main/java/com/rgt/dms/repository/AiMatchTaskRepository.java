package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.AiMatchTask;
import com.rgt.dms.domain.enums.AiMatchTaskStatus;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface AiMatchTaskRepository extends JpaRepository<AiMatchTask, Long> {

    List<AiMatchTask> findByStatusOrderByIdAsc(AiMatchTaskStatus status);

    Optional<AiMatchTask> findTopByRawIdOrderByIdDesc(Long rawId);

    List<AiMatchTask> findByRawIdOrderByIdDesc(Long rawId);
}
