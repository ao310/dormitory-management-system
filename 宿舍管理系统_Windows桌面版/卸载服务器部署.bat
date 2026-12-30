@echo off
chcp 65001 >nul
title 宿舍管理系统 - 卸载开机自启（保留数据）
set "APPDIR=%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo 正在申请管理员权限，请在弹窗中点击"是"...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
echo 正在停止常驻服务并取消开机自启...
echo stop > "%APPDIR%停止服务.flag"
schtasks /Change /TN "宿舍管理系统_开机自启" /DISABLE >nul 2>&1
schtasks /End /TN "宿舍管理系统_开机自启" >nul 2>&1
schtasks /Delete /TN "宿舍管理系统_开机自启" /F >nul 2>&1
netsh advfirewall firewall delete rule name="宿舍管理系统-5000" >nul 2>&1
echo.
echo 已取消开机自启与防火墙放行；服务将在几秒内停止。
echo 数据文件「宿舍数据.db」与「备份」目录均已完整保留，未做任何删除。
echo.
pause
