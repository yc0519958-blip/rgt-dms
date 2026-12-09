package com.rgt.dms.repository;

import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.domain.enums.Platform;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PlatformAccountRepository extends JpaRepository<PlatformAccount, Long> {
    List<PlatformAccount> findByPlatformAndEnabledTrue(Platform platform);
    List<PlatformAccount> findAllByOrderByPlatformAscNameAsc();
}
