@echo off
chcp 65001 >nul
cd /d "D:\项目\数据管理系统RGT\frontend"
"D:\安装包\node\node.exe" "D:\项目\数据管理系统RGT\frontend\node_modules\vite\bin\vite.js" --host 127.0.0.1 --port 5173 --strictPort --clearScreen false > "D:\项目\数据管理系统RGT\scripts\logs\frontend.log" 2> "D:\项目\数据管理系统RGT\scripts\logs\frontend.err.log"
