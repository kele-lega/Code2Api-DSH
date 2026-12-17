@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "DOWNLOAD="
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
set "ARCH=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "ARCH=%PROCESSOR_ARCHITEW6432%"
if /I "%ARCH%"=="AMD64" (
  set "TARGET=win-x64"
  set "DIGEST=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
) else if /I "%ARCH%"=="ARM64" (
  set "TARGET=win-arm64"
  set "DIGEST=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"
) else (
  echo Windows requires x64 or ARM64.
  goto failed
)
if exist "platform.txt" (
  findstr.exe /x /l "%TARGET%" platform.txt >nul
  if errorlevel 1 (
    echo 当前系统需要 %TARGET%，请下载与系统匹配的版本或通用版。
    goto failed
  )
)
set "NODEBASE=%LOCALAPPDATA%\Code2ApiDSH"
set "NODEDIR=%NODEBASE%\node-v24.24.0-%TARGET%"
set "NODEZIP=%CD%\node-v24.24.0-%TARGET%.zip"
if exist "%NODEDIR%\node.exe" goto ready
if not exist "%NODEBASE%" mkdir "%NODEBASE%" || goto failed
if exist "%NODEZIP%" goto verify
echo 正在下载 Node.js，首次启动需要联网。
set "DOWNLOAD=%NODEBASE%\node-%RANDOM%-%RANDOM%.zip"
set "NODEZIP=%DOWNLOAD%"
curl.exe --proto "=https" --proto-redir "=https" -fSL --retry 2 "https://nodejs.org/dist/v24.24.0/node-v24.24.0-%TARGET%.zip" -o "%NODEZIP%" || goto failed
:verify
echo 正在校验 Node.js。
powershell.exe -NoProfile -NonInteractive -Command "if ((Get-FileHash -LiteralPath $env:NODEZIP -Algorithm SHA256).Hash -ne $env:DIGEST) { exit 1 }" || goto failed
tar.exe -xf "%NODEZIP%" -C "%NODEBASE%" || goto failed
if defined DOWNLOAD del "%DOWNLOAD%"
:ready
set "PATH=%NODEDIR%;%PATH%"
"%NODEDIR%\node.exe" ready.mjs
if not errorlevel 1 goto launch
echo 正在安装锁定版本的依赖，请保持网络连接。
call "%NODEDIR%\npm.cmd" ci --no-audit --no-fund --fetch-retries=2 || goto failed
"%NODEDIR%\node.exe" ready.mjs --record || goto failed
:launch
where git.exe >nul 2>nul || echo 未检测到 Git，版本管理功能可能受限。
if not exist "%USERPROFILE%\Code2Api Projects" mkdir "%USERPROFILE%\Code2Api Projects"
cd /d "%USERPROFILE%\Code2Api Projects" || goto failed
echo 启动 Code2Api DSH。保持此窗口开启，按 Ctrl+C 停止服务。
"%NODEDIR%\node.exe" "%~dp0start.mjs" %*
if not errorlevel 1 exit /b 0
:failed
if defined DOWNLOAD if exist "%DOWNLOAD%" del "%DOWNLOAD%"
echo 启动失败。请检查网络、系统凭据服务和本地安装目录。
if not defined CI pause
exit /b 1
