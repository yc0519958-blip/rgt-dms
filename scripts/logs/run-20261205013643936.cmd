@echo off
chcp 65001 >nul
cd /d "D:\项目\数据管理系统RGT\backend"
java -XX:TieredStopAtLevel=1 -jar "D:\项目\数据管理系统RGT\backend\target\rgt-dms-1.0.0.jar" --spring.main.banner-mode=off > "D:\项目\数据管理系统RGT\scripts\logs\backend-run.log" 2> "D:\项目\数据管理系统RGT\scripts\logs\backend-run.err.log"
