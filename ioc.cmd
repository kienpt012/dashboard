@echo off
rem IOC Lai Thieu - bang dieu khien van hanh: trang thai, khoi dong, dung, nhat ky, sao luu,
rem khoi phuc, doi chieu migration, doi nhanh ma nguon.
rem Nhap dup de mo bang chon, hoac chay: ioc.cmd <lenh>   (ioc.cmd help de xem cac lenh)
rem Toan bo logic nam o scripts\ioc.ps1.
setlocal EnableDelayedExpansion

rem PowerShell doi bang ma cua so sang UTF-8 de hien tieng Viet; ghi lai de tra ve sau.
for /f "tokens=2 delims=:" %%c in ('chcp') do set "IOC_CODEPAGE=%%c"
set "IOC_CODEPAGE=%IOC_CODEPAGE: =%"
set "IOC_CODEPAGE=%IOC_CODEPAGE:.=%"

rem Chay PowerShell va thoat tren CUNG MOT DONG: doi nhanh ma nguon co the ghi de chinh file .cmd
rem nay; cmd.exe da doc het dong nay truoc khi chay nen lan chay dang do khong bi hong.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ioc.ps1" %* & set "IOC_EXIT=!ERRORLEVEL!" & (if defined IOC_CODEPAGE chcp !IOC_CODEPAGE! >nul 2>&1) & exit /b !IOC_EXIT!
