@echo off
title Power Fitness - configurar o Chrome (so uma vez)
REM =====================================================================
REM  Rode este arquivo UMA VEZ neste computador (dois cliques).
REM  Ele deixa o Chrome liberar, so para o seu sistema:
REM   - a webcam (sem perguntar)
REM   - a catraca (porta COM2, sem precisar escolher toda vez)
REM   - abrir o quiosque no outro monitor
REM  Depois feche TODAS as janelas do Chrome e abra de novo.
REM =====================================================================
set BASE=https://sistemaacademiapoertfitsmr.vercel.app
set RAIZ=HKCU\Software\Policies\Google\Chrome

reg add "%RAIZ%\VideoCaptureAllowedUrls" /v 1 /t REG_SZ /d "%BASE%" /f >nul
reg add "%RAIZ%\SerialAllowAllPortsForUrls" /v 1 /t REG_SZ /d "%BASE%" /f >nul
reg add "%RAIZ%\WindowManagementAllowedForUrls" /v 1 /t REG_SZ /d "%BASE%" /f >nul
reg add "%RAIZ%\WindowPlacementAllowedForUrls" /v 1 /t REG_SZ /d "%BASE%" /f >nul

REM tira o aviso de seguranca do Windows dos arquivos desta pasta
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath '%~dp0' | Unblock-File" >nul 2>&1

echo.
echo  Pronto! Agora FECHE todas as janelas do Chrome e abra de novo.
echo  (No Chrome, o menu pode passar a dizer "Gerenciado pela sua organizacao". E normal.)
echo.
pause
