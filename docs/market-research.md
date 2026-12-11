# 市场选品工作台（美国站）

从左侧“市场选品”进入。填写产品方向，或留空自主发现。勾选复访可研究历史方向，但不会再次派发完全相同的搜索词。
后台通过两轮独立联网模型请求（研究员与复核小组）发现机会并交叉核实。每次最多10个方向、每方向10个英文词，不要求凑满100。模型输出不等于实际销量或转化率。缺少近期证据则保留观察或拒绝派单。

## 部署
- 在后端运行环境配置 OPENAI_API_KEY（不写入源码/扩展）；可设置 RGT_RESEARCH_MODEL，默认 gpt-4.1，须支持 Responses API web_search。API 费用另计，与 ChatGPT 网页订阅独立。
- 重启后端并重新构建前端。新表由现有 JPA ddl-auto=update 创建；生产环境先备份数据库。
- 启动扩展并登录系统。研究成功后复用现有 AmazonKeywordBatchJobService，US、1–5页、快速模式。扩展领取后才真正开始采集。安全验证由现有采集流程处理，不自动绕过。
- 研究及派发历史写入数据库。失败可重新创建任务，未确认的证据不派单。模型仅提供搜索词；产品级审核、去重仍由候选数据原流程处理。
- 研究方向与关键词是规范化文本精确去重，不是视觉同款判定；历史关键词不重复派发。研究请求 UUID 用于避免重复提交。页面轮询状态，关闭页面不停止后台。
- 运行验证：node --test scripts/*.test.mjs；frontend npm run build；mvn -f backend/pom.xml test；另可使用 JDK 21 编译 ResearchPlan.java 与 scripts/ResearchPlanCheck.java 后执行 ResearchPlanCheck。
- 实际 API、数据库、扩展端到端需部署环境验证；未配置 API Key 时页面显示提示而不会伪造研究结果。
