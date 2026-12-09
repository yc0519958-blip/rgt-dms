@echo off
chcp 65001 >nul
cd /d "C:\Users\au252\Desktop\数据管理系统RGT\frontend"
"C:\Program Files\nodejs\node.exe" "C:\Users\au252\Desktop\数据管理系统RGT\frontend\node_modules\vite\bin\vite.js" --host 127.0.0.1 --port 5173 --strictPort --clearScreen false > "C:\Users\au252\Desktop\数据管理系统RGT\scripts\logs\frontend.log" 2> "C:\Users\au252\Desktop\数据管理系统RGT\scripts\logs\frontend.err.log"
