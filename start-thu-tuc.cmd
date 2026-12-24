@echo off
setlocal
cd /d "%~dp0"
set "VITE_API_URL=/api"
if not exist node_modules\.bin\tsc.cmd (
  call npm ci
  if errorlevel 1 goto failed
  call npm run db:generate
  if errorlevel 1 goto failed
)
if not exist apps\api\dist\procedures.js goto build
if not exist apps\web\dist\index.html goto build
goto run
:build
call npm run build
if errorlevel 1 goto failed
:run
echo Mo http://127.0.0.1:4179/thu-tuc tren may nay. Nhan Ctrl+C de dung.
call npm run procedures:preview
if not errorlevel 1 exit /b 0
:failed
echo Kiem tra cua so loi phia tren. Neu cong 4179 dang chay, mo http://127.0.0.1:4179/thu-tuc
pause
exit /b 1
