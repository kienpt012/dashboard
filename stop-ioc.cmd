@echo off
rem IOC Lai Thieu - dung toan bo he thong (container, tien trinh dev, Ollama, Docker, WSL), giai phong RAM va GPU.
rem Du lieu duoc giu nguyen. Tham so: -NoAutostart -KeepDocker -KeepAI -NoPause
rem Toan bo logic nam o scripts\stop-ioc.ps1.
setlocal EnableDelayedExpansion

for /f "tokens=2 delims=:" %%c in ('chcp') do set "IOC_CODEPAGE=%%c"
set "IOC_CODEPAGE=%IOC_CODEPAGE: =%"
set "IOC_CODEPAGE=%IOC_CODEPAGE:.=%"

rem Chay PowerShell va thoat tren CUNG MOT DONG: cmd.exe doc het dong nay truoc khi chay, nen
rem trinh khoi dong tu cap nhat (ghi de chinh file .cmd nay) cung khong lam hong lan chay dang do.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-ioc.ps1" %* & set "IOC_EXIT=!ERRORLEVEL!" & (if defined IOC_CODEPAGE chcp !IOC_CODEPAGE! >nul 2>&1) & exit /b !IOC_EXIT!
