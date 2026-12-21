@echo off
title Power Fitness - configurar o Chrome (so uma vez)
REM =====================================================================
REM  Rode este arquivo UMA VEZ neste computador, COMO ADMINISTRADOR:
REM  botao direito no arquivo > "Executar como administrador".
REM  Ele deixa o Chrome liberar, so para o seu sistema:
REM   - a webcam (sem perguntar)
REM   - a catraca (porta COM2, sem precisar escolher toda vez)
REM   - abrir o quiosque no outro monitor
REM  Depois feche TODAS as janelas do Chrome e abra de novo.
REM =====================================================================
net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo  Faltou rodar como ADMINISTRADOR.
  echo  Feche esta janela, clique com o botao direito em CONFIGURAR-CHROME.bat
  echo  e escolha "Executar como administrador".
  echo.
  pause
  exit /b
)

set BASE=https://sistemaacademiapoertfitsmr.vercel.app
set RAIZ=HKLM\SOFTWARE\Policies\Google\Chrome

reg add "%RAIZ%\VideoCaptureAllowedUrls" /v 1 /t REG_SZ /d "%BASE%" /f
reg add "%RAIZ%\SerialAllowAllPortsForUrls" /v 1 /t REG_SZ /d "%BASE%" /f
reg add "%RAIZ%\WindowManagementAllowedForUrls" /v 1 /t REG_SZ /d "%BASE%" /f
reg add "%RAIZ%\WindowPlacementAllowedForUrls" /v 1 /t REG_SZ /d "%BASE%" /f

REM tira o aviso de seguranca do Windows dos arquivos desta pasta
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath '%~dp0' | Unblock-File" >nul 2>&1

echo.
echo  Pronto! Agora FECHE todas as janelas do Chrome e abra de novo.
echo  (No Chrome, o menu pode passar a dizer "Gerenciado pela sua organizacao". E normal.)
echo  Para conferir, digite chrome://policy no Chrome e clique em "Recarregar politicas".
echo.
pause
