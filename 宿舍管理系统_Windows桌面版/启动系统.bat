@echo off
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
title 宿舍管理系统 - 本地服务（请勿关闭本窗口）
set "APPDIR=%~dp0"
if not exist "%APPDIR%runtime\python.exe" (
  echo [错误] 未找到 "%APPDIR%runtime\python.exe"
  echo 请将整个「宿舍管理系统_Windows桌面版」文件夹复制到 Windows 本地磁盘后再启动。
  pause
  exit /b 1
)
echo.
echo ============================================================
echo   本窗口是本地服务后台，不是操作界面，请勿关闭！
echo   稍等 2 秒，系统会自动在浏览器中打开登录页面。
echo   若浏览器没有自动弹出，请手动打开浏览器，在地址栏输入：
echo       http://127.0.0.1:5000
echo   注意：必须是 http:// ，不要加 s ，不要用 https://
echo   建议：先把本文件夹复制到 Windows 桌面再运行，
echo         不要直接在 \\Mac\Home 等网络共享盘里运行。
echo   服务器长期部署/开机自启请双击「一键部署到服务器.bat」。
echo ============================================================
echo.
pushd "%APPDIR%" 2>nul
if not errorlevel 1 (
  echo [提示] 已自动兼容当前网络共享路径，正在启动服务...
  "runtime\python.exe" "server.py" %*
  popd
  goto DONE
)
echo [提示] 正在从原始路径启动服务...
"%APPDIR%runtime\python.exe" "%APPDIR%server.py" %*
:DONE
echo.
echo 服务已停止，按任意键关闭窗口...
pause >nul
