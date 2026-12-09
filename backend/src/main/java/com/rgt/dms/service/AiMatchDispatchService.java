package com.rgt.dms.service;

import com.rgt.dms.dto.AiMatchDispatchRequest;
import com.rgt.dms.dto.AiMatchDispatchResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Local-only helper: spawn scripts/ai-match-dispatch.ps1 for sdk_auto / paste_send.
 */
@Service
@Profile("local")
public class AiMatchDispatchService {

    private static final Logger log = LoggerFactory.getLogger(AiMatchDispatchService.class);

    @Value("${rgt.ai-match.dispatch-enabled:true}")
    private boolean enabled;

    @Value("${rgt.ai-match.project-root:}")
    private String projectRootConfig;

    public AiMatchDispatchResult dispatch(AiMatchDispatchRequest req) {
        String mode = req.getMode() == null ? "" : req.getMode().trim();
        if (!"sdk_auto".equals(mode) && !"paste_send".equals(mode)) {
            throw new IllegalArgumentException("dispatch 仅支持 sdk_auto 或 paste_send");
        }
        if (!enabled) {
            return AiMatchDispatchResult.builder()
                    .accepted(false)
                    .mode(mode)
                    .message("本机 dispatch 已关闭（rgt.ai-match.dispatch-enabled=false）")
                    .build();
        }

        Path root = resolveProjectRoot();
        Path script = root.resolve("scripts").resolve("ai-match-dispatch.ps1");
        if (!Files.isRegularFile(script)) {
            return AiMatchDispatchResult.builder()
                    .accepted(false)
                    .mode(mode)
                    .message("找不到脚本: " + script)
                    .build();
        }

        Path promptFile = null;
        try {
            promptFile = Files.createTempFile("rgt-ai-match-prompt-", ".txt");
            Files.writeString(promptFile, req.getPrompt() == null ? "" : req.getPrompt(), StandardCharsets.UTF_8);

            List<String> cmd = new ArrayList<>();
            cmd.add("powershell.exe");
            cmd.add("-NoProfile");
            cmd.add("-ExecutionPolicy");
            cmd.add("Bypass");
            cmd.add("-File");
            cmd.add(script.toAbsolutePath().toString());
            cmd.add("-Mode");
            cmd.add(mode);
            cmd.add("-PromptFile");
            cmd.add(promptFile.toAbsolutePath().toString());
            cmd.add("-ProjectRoot");
            cmd.add(root.toAbsolutePath().toString());
            if (req.getRawId() != null) {
                cmd.add("-RawId");
                cmd.add(String.valueOf(req.getRawId()));
            }

            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(root.toFile());
            pb.redirectErrorStream(true);

            Path keepPrompt = promptFile;
            promptFile = null;

            if ("sdk_auto".equals(mode)) {
                Process p = pb.start();
                // Wait briefly so early failures (no key / no node / no script) are not reported as success.
                boolean finishedEarly = p.waitFor(5, TimeUnit.SECONDS);
                if (finishedEarly) {
                    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                    int code = p.exitValue();
                    try {
                        Files.deleteIfExists(keepPrompt);
                    } catch (IOException ignored) {
                    }
                    log.info("ai-match sdk_auto early exit={} out={}", code, truncate(out, 500));
                    return AiMatchDispatchResult.builder()
                            .accepted(false)
                            .mode(mode)
                            .exitCode(code)
                            .message(friendlySdkFail(code, out))
                            .build();
                }

                Thread t = new Thread(() -> {
                    try {
                        boolean finished = p.waitFor(600, TimeUnit.SECONDS);
                        if (!finished) {
                            p.destroyForcibly();
                            log.warn("ai-match sdk_auto timed out after 600s");
                        } else {
                            String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                            log.info("ai-match sdk_auto exit={} out={}", p.exitValue(), truncate(out, 500));
                        }
                    } catch (Exception ex) {
                        log.error("ai-match sdk_auto background failed", ex);
                    } finally {
                        try {
                            Files.deleteIfExists(keepPrompt);
                        } catch (IOException ignored) {
                        }
                    }
                }, "ai-match-sdk-auto");
                t.setDaemon(true);
                t.start();
                return AiMatchDispatchResult.builder()
                        .accepted(true)
                        .mode(mode)
                        .message("已后台启动 Cursor SDK 选源（不会出现在聊天框）")
                        .build();
            }

            Process p = pb.start();
            boolean finished = p.waitFor(30, TimeUnit.SECONDS);
            if (!finished) {
                p.destroyForcibly();
                try {
                    Files.deleteIfExists(keepPrompt);
                } catch (IOException ignored) {
                }
                return AiMatchDispatchResult.builder()
                        .accepted(false)
                        .mode(mode)
                        .message("模拟粘贴超时（30s）；提示词已在剪贴板，请手动 Ctrl+V")
                        .build();
            }
            String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            int code = p.exitValue();
            try {
                Files.deleteIfExists(keepPrompt);
            } catch (IOException ignored) {
            }
            log.info("ai-match dispatch mode={} exit={} out={}", mode, code, truncate(out, 500));
            return AiMatchDispatchResult.builder()
                    .accepted(code == 0)
                    .mode(mode)
                    .exitCode(code)
                    .message(code == 0
                            ? (out.isBlank() ? "已模拟粘贴并发送" : truncate(out, 300))
                            : friendlyPasteFail(code, out))
                    .build();
        } catch (Exception e) {
            log.error("ai-match dispatch failed", e);
            return AiMatchDispatchResult.builder()
                    .accepted(false)
                    .mode(mode)
                    .message("派发异常: " + e.getMessage())
                    .build();
        } finally {
            if (promptFile != null) {
                try {
                    Files.deleteIfExists(promptFile);
                } catch (IOException ignored) {
                }
            }
        }
    }

    private static String friendlyPasteFail(int code, String out) {
        String body = truncate(out, 280);
        if (code == 2 || (out != null && out.contains("Cursor window not found"))
                || (out != null && out.contains("未找到 Cursor"))) {
            return body.isBlank()
                    ? "未找到 Cursor 窗口；提示词已在剪贴板，请手动 Ctrl+V"
                    : body;
        }
        return body.isBlank() ? ("模拟粘贴失败 exit=" + code) : body;
    }

    private static String friendlySdkFail(int code, String out) {
        String body = truncate(out, 280);
        if (code == 4 || (out != null && out.contains("CURSOR_API_KEY"))) {
            return "未设置 CURSOR_API_KEY；SDK 不会进聊天框。请改用「模拟粘贴并发送」或配置密钥后重试";
        }
        if (code == 3) {
            return "缺少 @cursor/sdk 或脚本；请改用「模拟粘贴并发送」";
        }
        if (code == 5) {
            return "本机未找到 node；请改用「模拟粘贴并发送」";
        }
        return body.isBlank() ? ("SDK 启动失败 exit=" + code) : body;
    }

    private Path resolveProjectRoot() {
        if (projectRootConfig != null && !projectRootConfig.isBlank()) {
            return Path.of(projectRootConfig).toAbsolutePath().normalize();
        }
        Path cwd = Path.of("").toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd.resolve("scripts").resolve("ai-match-dispatch.ps1"))) {
            return cwd;
        }
        Path parent = cwd.getParent();
        if (parent != null && Files.isRegularFile(parent.resolve("scripts").resolve("ai-match-dispatch.ps1"))) {
            return parent;
        }
        return cwd;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max) + "…";
    }
}
