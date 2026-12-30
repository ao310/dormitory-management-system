@echo off
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
title 宿舍管理系统 - 服务器一键部署
set "APPDIR=%~dp0"

echo ============================================================
echo   宿舍管理系统 · 服务器一键部署（双击即可完成）
echo ============================================================
echo.

rem 1. 拒绝网络共享/UNC 路径（服务器开机自启必须以本地磁盘路径运行）
if "%APPDIR:~0,2%"=="\\" (
  echo [错误] 当前位于网络共享路径：%APPDIR%
  echo 请先把整个文件夹复制到服务器本地磁盘（如 C:\宿舍管理系统），再双击本文件。
  echo 网络共享盘无法保证服务器开机自启与数据库稳定读写。
  pause
  exit /b 1
)

cd /d "%APPDIR%"

rem 2. 检查内置运行环境与程序文件
if not exist "%APPDIR%runtime\python.exe" (
  echo [错误] 未找到内置运行环境 runtime\python.exe，请保持文件夹完整。
  pause
  exit /b 1
)
if not exist "%APPDIR%server.py" (
  echo [错误] 未找到 server.py，请保持文件夹完整。
  pause
  exit /b 1
)
if not exist "%APPDIR%model.py" (
  echo [错误] 未找到 model.py，请重新解压完整压缩包。
  pause
  exit /b 1
)
if not exist "%APPDIR%static\index.html" (
  echo [错误] 未找到 static\index.html，网页文件不完整。
  pause
  exit /b 1
)
if not exist "%APPDIR%static\app.js" (
  echo [错误] 未找到 static\app.js，网页文件不完整。
  pause
  exit /b 1
)
if not exist "%APPDIR%static\style.css" (
  echo [错误] 未找到 static\style.css，网页文件不完整。
  pause
  exit /b 1
)

rem 2.5 启动前自检：验证内置 Python 能导入服务并找到网页文件
"%APPDIR%runtime\python.exe" -c "import os,sys;sys.path.insert(0,os.path.abspath('.'));import server;print('PREFLIGHT_OK')" > "%APPDIR%部署检查.txt" 2>&1
if errorlevel 1 (
  echo [错误] 启动前自检未通过，请把 部署检查.txt 截图发给我。
  type "%APPDIR%部署检查.txt"
  pause
  exit /b 1
)

rem 3. 自动申请管理员权限（注册开机自启与防火墙规则需要）
net session >nul 2>&1
if errorlevel 1 (
  echo 正在申请管理员权限，请在弹窗中点击"是"...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo [1/5] 放行局域网访问端口 5000（防火墙）...
netsh advfirewall firewall delete rule name="宿舍管理系统-5000" >nul 2>&1
netsh advfirewall firewall add rule name="宿舍管理系统-5000" dir=in action=allow protocol=TCP localport=5000 >nul
if errorlevel 1 (
  echo [警告] 防火墙规则添加失败，可手动放行 TCP 5000 端口
) else (
  echo       完成：同一局域网内手机/电脑可访问
)

echo [2/5] 注册"开机自启"任务计划（服务器重启后自动运行）...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$a = New-ScheduledTaskAction -Execute '%APPDIR%服务器常驻.bat'; ^
   $t = New-ScheduledTaskTrigger -AtStartup; ^
   $p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest; ^
   $s = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0); ^
   Register-ScheduledTask -TaskName '宿舍管理系统_开机自启' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null; ^
   if (-not (Get-ScheduledTask -TaskName '宿舍管理系统_开机自启' -ErrorAction SilentlyContinue)) { exit 1 }"
if errorlevel 1 (
  echo [错误] 开机自启注册失败，请确认以管理员身份运行
  pause
  exit /b 1
)
echo       完成：开机自动启动 + 异常自动重启 + 常驻守护

echo [3/5] 立即启动服务...
if exist "%APPDIR%停止服务.flag" del "%APPDIR%停止服务.flag" /f /q >nul 2>nul
start "宿舍管理系统常驻服务" /MIN "%APPDIR%服务器常驻.bat"

echo [4/5] 等待网页与接口就绪...
powershell -NoProfile -Command "$ok=$false;for($i=0;$i -lt 40;$i++){try{$j=Invoke-RestMethod -TimeoutSec 2 'http://127.0.0.1:5000/api/config/public';if($j.data.name -eq '宿舍人员登记与用电/维修管理系统'){$r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:5000/';$a=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:5000/app.js';if($r.StatusCode -eq 200 -and $a.StatusCode -eq 200){$ok=$true;break}}}catch{};Start-Sleep -Milliseconds 500};if(-not $ok){exit 1}"
if errorlevel 1 (
  echo [错误] 服务未能启动。以下是 运行日志.txt 最后 30 行，请截图发给我：
  echo ------------------------------------------------------------
  if exist "%APPDIR%运行日志.txt" powershell -NoProfile -Command "Get-Content -LiteralPath '%APPDIR%运行日志.txt' -Tail 30"
  echo ------------------------------------------------------------
  pause
  exit /b 1
)

set "LANIP=未获取到"
for /f "delims=" %%I in ('"%APPDIR%runtime\python.exe" -c "import sys,os;sys.path.insert(0,os.path.dirname(os.path.abspath('%APPDIR%server.py')));import server;print(server.lan_ip())"') do set "LANIP=%%I"

echo [5/5] 部署完成，正在打开浏览器...
start "" "http://127.0.0.1:5000"

echo.
echo ============================================================
echo   部署成功！以后服务器开机自动运行，无需再双击。
echo.
echo   本机打开：      http://127.0.0.1:5000
echo   同局域网手机/电脑：http://%LANIP%:5000
echo   （地址必须是 http:// ，不要写成 https://）
echo.
echo   数据文件：      %APPDIR%宿舍数据.db
echo                  全部数据只在这一个文件里，程序自动建表；
echo                  需要备份时双击「数据备份.bat」。
echo   运行日志：      %APPDIR%运行日志.txt
echo   账号：          admin/admin123  filler/filler123
echo                  reviewer/reviewer123  viewer/viewer123
echo ============================================================
echo.
pause
