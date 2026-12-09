---
name: ai-source-match
description: >-
  Run RGT DMS AI source-match tasks: claim by taskId or use rawId only,
  load Amazon RAW + 1688 candidates, pick one offer and variant, POST result.
  Use when the user pastes a Cursor 选源 prompt, mentions ai-match / rawId,
  or asks to 选源 / 匹配1688货源.
---

# AI 选源（Cursor / 剪贴板）

用户从「标准化清洗」点 **发给 Cursor 选源** 后，把提示词粘贴到本对话运行。你负责拉数、选源并回写；页面「AI采集」会变为匹配完成 / 匹配失败。

## 前置

- 后端：`http://localhost:8080`
- 请求头：`Authorization: Bearer <token>`，`Content-Type: application/json`
- Token：浏览器 `localStorage.rgt_token`，或环境变量 `RGT_TOKEN`
- 脚本：`scripts/ai-match.ps1`

## 流程

### A. 有 taskId

1. `POST /api/ai-match/tasks/{taskId}/claim`
2. `GET /api/ai-match/tasks/{taskId}/bundle`
3. 综合亚马逊标题/主图/文案 vs 候选，选 1 个 offer + 1 个变体
4. `POST /api/ai-match/tasks/{taskId}/result`（见下方 JSON）
5. 失败：`POST /api/ai-match/tasks/{taskId}/fail` body `{"errorMessage":"..."}`

### B. 仅有 rawId（剪贴板常见）

1. `GET /api/clean/raw/{rawId}` — 亚马逊 RAW
2. `GET /api/ai-match/candidates?rawId={rawId}` — 已入库 1688
3. 综合判断选源
4. `POST /api/ai-match/apply?rawId={rawId}` — body 同 result schema → AI采集=匹配完成
5. 失败：`POST /api/ai-match/fail-by-raw?rawId={rawId}` body `{"errorMessage":"..."}` → 匹配失败

规则：

- 只能选候选中的 `matchId` / `offerId` / `skus[]`
- 价格：变体 `salePrice` 或 `price`
- 重量：`pack.weightG`（换算 kg）或 candidate.weight
- 禁止编造

## Result JSON

```json
{
  "selectedMatchId": 1,
  "selectedOfferId": "123456",
  "purchaseUrl": "https://detail.1688.com/offer/123456.html",
  "purchaseSpec": "颜色:红;规格:大号",
  "purchaseSkuId": "sku-1",
  "purchaseSpecId": "spec-1",
  "purchasePrice": 12.5,
  "purchaseCurrency": "CNY",
  "packageWeight": 0.15,
  "packageWeightUnit": "kg",
  "reason": "主图与标题均匹配…"
}
```

## 完成后

告诉用户：回到「标准化清洗」看「AI采集」列；详情顶部「选择货源」应有采购链接；再点「清洗入库」。
