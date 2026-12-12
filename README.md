# RGT 产品数据管理系统

多平台商品数据采集 → 清洗归类标记 → 检索管理。

日常铺货请从 [选品中心](http://localhost:5173/planner) 启动，支持试选 1 款、按方向找款和每日预约。综合排名按七项证据评分，待补资料的商品单列。核价与转化复盘在经营分析中完成。详见 [综合排名版更新与选品操作](docs/sweden-operations.md)。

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

默认登录：`admin` / `admin123`
