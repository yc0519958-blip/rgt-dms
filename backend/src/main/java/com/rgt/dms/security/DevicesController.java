package com.rgt.dms.security;
import com.rgt.dms.common.ApiResponse;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import lombok.RequiredArgsConstructor;
import java.util.Map;

@RestController @RequestMapping("/api/devices") @RequiredArgsConstructor
public class DevicesController {
    private final DeviceAccess access;
    @PostMapping public ApiResponse<?> issue(@AuthenticationPrincipal UserPrincipal user) {
        return ApiResponse.ok(Map.of("code",access.issue(user.getId())));
    }
    @GetMapping public ApiResponse<?> list(@AuthenticationPrincipal UserPrincipal user) {
        return ApiResponse.ok(access.list(user.getId()));
    }
    @PostMapping("/pair") public ApiResponse<?> pair(@RequestBody Map<String,String> data) {
        return ApiResponse.ok(Map.of("token",access.pair(data.getOrDefault("code",""))));
    }
    @DeleteMapping("/{id}") public ApiResponse<?> revoke(@AuthenticationPrincipal UserPrincipal user,@PathVariable String id) {
        access.revoke(user.getId(),id);
        return ApiResponse.ok(Map.of());
    }
}
