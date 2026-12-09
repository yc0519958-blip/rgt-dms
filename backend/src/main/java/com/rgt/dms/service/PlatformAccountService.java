package com.rgt.dms.service;

import com.rgt.dms.domain.entity.PlatformAccount;
import com.rgt.dms.dto.PlatformAccountRequest;
import com.rgt.dms.repository.PlatformAccountRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class PlatformAccountService {

    private final PlatformAccountRepository platformAccountRepository;

    public PlatformAccountService(PlatformAccountRepository platformAccountRepository) {
        this.platformAccountRepository = platformAccountRepository;
    }

    public List<PlatformAccount> list() {
        return platformAccountRepository.findAllByOrderByPlatformAscNameAsc();
    }

    @Transactional
    public PlatformAccount create(PlatformAccountRequest req) {
        PlatformAccount account = new PlatformAccount();
        apply(account, req);
        return platformAccountRepository.save(account);
    }

    @Transactional
    public PlatformAccount update(Long id, PlatformAccountRequest req) {
        PlatformAccount account = platformAccountRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("账号不存在"));
        apply(account, req);
        return platformAccountRepository.save(account);
    }

    private void apply(PlatformAccount account, PlatformAccountRequest req) {
        account.setPlatform(req.getPlatform());
        account.setName(req.getName());
        account.setCredentialsEncrypted(req.getCredentialsJson());
        account.setProxyUrl(req.getProxyUrl());
        account.setRateLimitMs(req.getRateLimitMs() == null ? 500 : req.getRateLimitMs());
        account.setEnabled(req.getEnabled() == null || req.getEnabled());
        account.setMockMode(req.getMockMode() == null || req.getMockMode());
    }
}
