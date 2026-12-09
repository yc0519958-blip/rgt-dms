@echo off
chcp 65001 >nul
cd /d "C:\Users\au252\Desktop\数据管理系统RGT\backend"
java -XX:TieredStopAtLevel=1 -jar "C:\Users\au252\Desktop\数据管理系统RGT\backend\target\rgt-dms-1.0.0.jar" --spring.main.banner-mode=off > "C:\Users\au252\Desktop\数据管理系统RGT\scripts\logs\backend-run.log" 2> "C:\Users\au252\Desktop\数据管理系统RGT\scripts\logs\backend-run.err.log"
