@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Dang khoi dong Web DeCuongPro (Tet Edition)...
start "" "http://127.0.0.1:3456"
node src/index.js
pause
