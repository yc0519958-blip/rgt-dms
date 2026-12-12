package com.rgt.dms.security;

import com.rgt.dms.repository.UserAccountRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;

@Service @RequiredArgsConstructor
public class DeviceAccess {
    private final ExtensionDevices devices;
    private final UserAccountRepository users;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static String random(int size) {
        byte[] bytes = new byte[size];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    @Transactional
    public String issue(Long owner) {
        String code=random(16);
        var device=new ExtensionDevice();
        device.id=UUID.randomUUID().toString();
        device.ownerId=owner;
        device.digest=digest(code);
        device.expires=Instant.now().plusSeconds(300);
        devices.save(device);
        return code;
    }
    @Transactional
    public String pair(String code) {
        var device=devices.lockCode(digest(code)).filter(d->!d.paired && d.expires.isAfter(Instant.now()))
                .orElseThrow(()->new IllegalArgumentException("配对码无效或已过期"));
        String token="device_"+random(32);
        device.digest=digest(token);
        device.paired=true;
        device.expires=Instant.now().plus(Duration.ofDays(90));
        return token;
    }
    @Transactional
    public String identify(String token,String path) {
        if (!(path.matches("/api/extension/[a-z0-9/-]+") || path.matches("/api/candidate-data/selection/(matrix|apply|files)(/[a-zA-Z0-9_./-]+)?")
                || path.matches("/api/market-research/[a-f0-9-]{36}/(open|status|reply|progress)")
                || path.equals("/api/planner/work") || path.equals("/api/planner/claim") || path.equals("/api/auth/me"))) return null;
        var now=Instant.now();
        var device=devices.findByDigest(digest(token)).filter(d->d.paired && d.expires.isAfter(now)).orElse(null);
        if(device==null) return null;
        var user=users.findById(device.ownerId).orElse(null);
        if(user==null || !Boolean.TRUE.equals(user.getEnabled())) return null;
        if(device.expires.isBefore(now.plus(Duration.ofDays(60)))) device.expires=now.plus(Duration.ofDays(90));
        return user.getUsername();
    }
    public record Info(String id,Instant expires,boolean paired) {}
    public List<Info> list(Long owner) {
        return devices.findByOwnerId(owner).stream().filter(d->d.expires.isAfter(Instant.now()))
                .map(d->new Info(d.id,d.expires,d.paired)).toList();
    }
    @Transactional
    public void revoke(Long owner,String id) {
        devices.findById(id).filter(d->d.ownerId.equals(owner)).ifPresent(devices::delete);
    }
}
