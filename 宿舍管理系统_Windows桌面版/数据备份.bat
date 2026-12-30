@echo off
chcp 65001 >nul
title 宿舍管理系统 - 数据备份
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
echo ============================================================
echo   正在备份「宿舍数据.db」到本文件夹下的「备份」目录...
echo ============================================================
echo.
"%~dp0runtime\python.exe" "%~dp0备份数据.py"
echo.
pause
