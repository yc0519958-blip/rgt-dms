# AI 选源（模拟粘贴 / 剪贴板 / SDK）

## 做什么

在「标准化清洗」对亚马逊 RAW 点 **发给 Cursor 选源**：

1. 生成提示词（尽量建任务 / 标「匹配中」）
2. 按 **选源设置** 中的模式执行（**默认：模拟粘贴并发送**）
3. Agent 按 Skill 拉 RAW + 1688 候选，选出采购链接/规格/价格/重量并回写
4. 列表 **AI采集** 字段变为：匹配完成 / 匹配失败；未做过为 **未匹配**；进行中为 **匹配中**

网页无法直接写 Cursor 输入框；**要在 Cursor 对话里看到提示词，请用「模拟粘贴并发送」**（本机后端 `local` profile 的 dispatch）。

## 选源设置（三种模式）

工具栏 **选源设置** → 保存在浏览器 `localStorage`（`rgt_ai_match_settings`）。

| 模式 | 行为 |
|------|------|
| `paste_send`（**默认**） | 复制后 `POST /api/ai-match/dispatch`：聚焦 Cursor → Ctrl+V → Enter。请先打开 Cursor 并点开 Agent 输入框 |
| `clipboard` | 只复制提示词，自行粘贴到 Cursor 对话运行 |
| `sdk_auto` | **不会**出现在聊天框；本机 Cursor SDK `Agent.prompt` 后台跑；需 **`CURSOR_API_KEY`**。缺密钥会立刻失败并提示改用模拟粘贴 |

失败时都会尽量保留剪贴板内容，可手动 Ctrl+V。

### 模拟粘贴注意

- Windows SendKeys，依赖能把 Cursor 拉到前台；全屏别的应用或无主窗口时可能失败。
- 脚本：`scripts/ai-match-dispatch.ps1`
- 后端需 `spring.profiles.active=local`；配置 `rgt.ai-match.dispatch-enabled`、`rgt.ai-match.project-root`（可选）

### SDK 依赖（可选）

- 本机 Node + `npm i @cursor/sdk`
- `scripts/ai-match-sdk.mjs` + 环境变量 `CURSOR_API_KEY`（勿写入仓库）

生产 / 非 local 不会启用 dispatch Bean。

## 怎么用

1. 后端 `8080` 已启动；前端已登录。
2. 打开 Cursor，点开 Agent / Chat 输入框。
3. 先「以图搜货」并入库 1688。
4. 选源设置确认是「模拟粘贴并发送」（或新装默认即是）。
5. 点「发给 Cursor 选源」→ 应自动粘贴并回车；失败则手动 Ctrl+V。
6. 页面轮询约 2 分钟内刷新「AI采集」；确认「选择货源」后「清洗入库」。

若详情里 `tasks` / `candidates` / `image-search-matches` 曾 500：用当前源码重新打包并重启后端。

## AI采集状态

| 值 | 文案 |
|----|------|
| UNMATCHED | 未匹配 |
| RUNNING | 匹配中 |
| MATCHED | 匹配完成 |
| FAILED | 匹配失败 |

存在 RAW `payloadJson.aiCollectStatus`；清洗时写入 Product `attrsJson`。

## API

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/ai-match/tasks` | 可选建任务 |
| POST | `/api/ai-match/mark-running` | `?rawId=` 标匹配中 |
| GET | `/api/ai-match/tasks?rawId=` | 最新任务；无则 `data: null` |
| GET | `/api/ai-match/candidates?rawId=` | 已入库 1688 |
| GET | `/api/clean/raw/{id}` | 亚马逊 RAW |
| POST | `/api/ai-match/apply?rawId=` | 无 taskId 回写成功 |
| POST | `/api/ai-match/fail-by-raw?rawId=` | 无 taskId 回写失败 |
| POST | `/api/ai-match/tasks/{id}/result` | 有 taskId 回写 |
| POST | `/api/ai-match/tasks/{id}/fail` | 有 taskId 失败 |
| POST | `/api/ai-match/dispatch` | **仅 local**：`{ mode, prompt, rawId }`；`paste_send` / `sdk_auto` |

鉴权：`Authorization: Bearer <rgt_token>`。

## 移植

保留同一套 apply/result schema；非本机环境关闭 dispatch 即可。
