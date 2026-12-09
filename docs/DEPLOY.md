# RGT 部署说明

## 本地快速启动（无需 Docker）

### 后端
```bash
cd backend
# 需 JDK 21 + Maven
mvn -DskipTests spring-boot:run
```
默认使用 H2 文件库：项目根目录 `data/rgt-dms.*`，端口 `8080`。整夹移动项目即可带走数据。

### 前端
```bash
cd frontend
npm install
npm run dev
```
访问 http://localhost:5173

### 默认账号
- admin / admin123（管理员）
- crawler / crawl123（采集员）
- operator / oper123（运营）

## PostgreSQL 模式

```bash
# 启动数据库后
set SPRING_PROFILES_ACTIVE=postgres
set DB_HOST=localhost
set DB_USER=rgt
set DB_PASSWORD=rgt123
mvn -DskipTests spring-boot:run
```

或使用 `deploy/docker-compose.yml`。

## 平台凭据配置

在「平台账号」页新增账号，关闭 Mock，填入 JSON：

- Amazon: `{"endpoint":"https://...","accessToken":"..."}`
- TEMU: `{"endpoint":"https://...","appKey":"..."}`
- BOL: `{"endpoint":"https://api.bol.com/...","clientId":"...","clientSecret":"..."}`
- FRUUGO: `{"feedUrl":"https://...","apiKey":"..."}`
- CD: `{"endpoint":"https://...","apiKey":"..."}`

无正式凭据时保持 Mock=true，系统会生成可清洗的样例商品数据。
