# RGT 产品数据管理系统

多平台商品数据采集 → 清洗归类标记 → 检索管理。

打开 [选品中心](http://localhost:5173/planner)，默认选 30 款，数量和方向可改。点「先选 1 款」可试跑从瑞典调查到生成推荐清单的全过程。首页可逐轮查看入库商品、网页审核状态与评级回写，任务结束后可下载推荐清单。更新后请在 Chrome 重新加载 RGT 1.9.2 扩展。网页小组先调查 Fyndiq 瑞典市场，再从 Amazon US 找款，筛选适合中国直发的商品并综合排名。店铺直发权限待核实。详见 [中国直发候选版更新与操作](docs/sweden-operations.md)。

## 技术栈
- 后端：Java 21 / Spring Boot 3 / JPA / JWT / H2（本地）或 PostgreSQL
- 前端：Vue 3 / Vite / Element Plus / Pinia
- 平台适配：Amazon / TEMU / BOL / FRUUGO / CD

## 目录
- `backend/` API 与抓取清洗流水线
- `frontend/` 管理台
- `data/` 本地 H2 业务数据库（随项目移动/备份）
- `assets/` 桌面快捷方式图标
- `deploy/` Docker Compose
- `docs/` 部署与凭据说明

## 启动
日常用桌面快捷方式：

- `RGT数据管理 - 启动`：一键启动前后端
- `RGT数据管理 - 关闭`：一键停止并清理锁文件

**移动项目文件夹后**：打开新位置，双击根目录 `安装桌面图标.bat`，重新生成桌面图标（指向新路径，使用项目内 `assets/` 图标）。

备选：双击 `启动控制台.bat` 打开控制面板。

业务数据在根目录 `data/`，整夹复制/移动本项目即可带走数据。

详细步骤见 [docs/DEPLOY.md](docs/DEPLOY.md)。

请使用本机 RGT 账号登录，首次使用后及时修改初始密码。请勿在仓库或文档中填写密码、令牌或私钥。
