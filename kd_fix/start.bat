@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 狂点榜 · 对战服务器

if not exist "node_modules\ws" (
  echo [1/2] 首次运行，正在安装依赖 ws ...
  call npm i ws --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [失败] 需要 Node.js 环境，请先安装：https://nodejs.org
    pause
    exit /b 1
  )
)

if not exist "public" mkdir public
echo [2/2] 启动中 ...
echo.
echo   本机访问:  http://localhost:3000
echo   健康检查:  http://localhost:3000/health
echo   局域网:    http://%COMPUTERNAME%:3000
echo   把游戏 html 放进 public\index.html
echo   按 Ctrl+C 停止
echo ==========================================
node server.js
pause
