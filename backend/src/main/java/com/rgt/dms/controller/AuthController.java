package com.rgt.dms.controller;

import com.rgt.dms.common.ApiResponse;
import com.rgt.dms.dto.LoginRequest;
import com.rgt.dms.dto.LoginResponse;
import com.rgt.dms.security.UserPrincipal;
import com.rgt.dms.service.AuthService;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    public ApiResponse<LoginResponse> login(@Valid @RequestBody LoginRequest request) {
        return ApiResponse.ok(authService.login(request));
    }

    @GetMapping("/me")
    public ApiResponse<Map<String, Object>> me(@AuthenticationPrincipal UserPrincipal principal) {
        return ApiResponse.ok(Map.of(
                "id", principal.getId(),
                "username", principal.getUsername(),
                "displayName", principal.getDisplayName() == null ? principal.getUsername() : principal.getDisplayName(),
                "role", principal.getRole().name()
        ));
    }
}
