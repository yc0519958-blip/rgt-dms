# AI 选源 Prompt（移植用）

将 Skill `.cursor/skills/ai-source-match/SKILL.md` 中的判断规则迁到此处后，由后端/外部 Worker 调用大模型。

输入：`GET /api/ai-match/tasks/{id}/bundle` 的 JSON。  
输出：与 `POST /api/ai-match/tasks/{id}/result` 相同的 Result schema。

当前阶段由 Cursor 执行，本文件为移植占位。
