@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=5000
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
rem 常驻守护：服务若异常退出，3 秒后自动重启；看到「停止服务.flag」则正常退出
rem 若 5000 端口已有实例在运行，则只等待，避免重复启动造成端口冲突
:LOOP
if exist "%~dp0停止服务.flag" (
  del "%~dp0停止服务.flag" /f /q >nul 2>nul
  exit /b
)
"%~dp0runtime\python.exe" -c "import socket,sys;s=socket.socket();s.settimeout(0.5);sys.exit(0 if s.connect_ex(('127.0.0.1',5000))==0 else 1)" >nul 2>nul
if not errorlevel 1 (
  "%~dp0runtime\python.exe" -c "import urllib.request,json,sys;d=json.load(urllib.request.urlopen('http://127.0.0.1:5000/api/config/public',timeout=1));sys.exit(0 if d.get('data',{}).get('name')=='宿舍人员登记与用电/维修管理系统' else 1)" >nul 2>&1
  if not errorlevel 1 (
    ping -n 6 127.0.0.1 >nul
    goto LOOP
  )
  echo [%date% %time%] 5000 端口已被其他程序占用，宿舍管理系统无法启动。请关闭占用程序或联系 IT 检查。 >> "%~dp0运行日志.txt"
  exit /b 1
)
"%~dp0runtime\python.exe" "%~dp0server.py" --no-browser >> "%~dp0运行日志.txt" 2>&1
if exist "%~dp0停止服务.flag" goto LOOP
echo [%date% %time%] 服务意外退出，3 秒后自动拉起... >> "%~dp0运行日志.txt"
ping -n 4 127.0.0.1 >nul
goto LOOP
