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

rem Doi nhanh ma nguon co the ghi de hoac xoa chinh file .cmd nay khi no dang chay. Ca viec chay
rem PowerShell lan tra ma thoat nam tren CUNG MOT DONG (cmd.exe doc het dong truoc khi chay), va
rem "(goto) 2>nul" roi khoi file lenh truoc khi thoat nen cmd.exe khong mo lai file da mat.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ioc.ps1" %* & for /f %%e in ("!ERRORLEVEL!") do @((if defined IOC_CODEPAGE chcp !IOC_CODEPAGE! >nul 2>&1) & (goto) 2>nul & cmd /d /c exit %%e)
