@echo off
title Power Fitness - abrindo (nao feche esta janela)
REM =====================================================================
REM  POWER FITNESS
REM  1) Abre o sistema da RECEPCAO numa aba do seu Chrome (monitor 1)
REM  2) Abre o QUIOSQUE da catraca no Chrome, em tela cheia, no monitor 2
REM  Dois cliques neste arquivo abrem tudo na hora.
REM =====================================================================

REM Endereco do seu sistema na Vercel (com a barra no final)
set BASE=https://sistemaacademiapoertfitsmr.vercel.app/

REM Onde comeca o monitor 2. Se o monitor 2 fica a DIREITA do monitor 1 (de 1920
REM de largura), deixe 1920. Se fica a ESQUERDA, use -1920.
set POSICAO_X=1920

REM Abrir tambem a recepcao no Chrome normal? (sim ou nao)
set ABRIR_RECEPCAO=sim

REM ---------------------------------------------------------------------
set CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% (
  echo  ERRO: nao achei o Google Chrome neste computador.
  pause
  exit /b
)

REM Libera a camera para o sistema sem perguntar (vale so para o seu usuario do Windows)
set ORIGEM=%BASE:~0,-1%
reg add "HKCU\Software\Policies\Google\Chrome\VideoCaptureAllowedUrls" /v 1 /t REG_SZ /d "%ORIGEM%" /f >nul 2>&1

REM Libera a catraca (porta serial COM2) sem precisar escolher a porta toda vez
reg add "HKCU\Software\Policies\Google\Chrome\SerialAllowAllPortsForUrls" /v 1 /t REG_SZ /d "%ORIGEM%" /f >nul 2>&1

REM Tira o aviso de seguranca do Windows dos arquivos desta pasta (valeu para as proximas vezes)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath '%~dp0' | Unblock-File" >nul 2>&1

echo.
echo  Power Fitness
echo  -------------
if /i "%ABRIR_RECEPCAO%"=="sim" (
  echo  Abrindo a recepcao no Chrome...
  start "" %CHROME% "%BASE%"
  timeout /t 4 /nobreak >nul
)

REM Perfil proprio do quiosque: guarda o login, a camera e a catraca (COM2)
set PERFIL=%LocalAppData%\PowerFitnessQuiosque

:abrir
echo  Abrindo o quiosque no monitor 2...
%CHROME% --user-data-dir="%PERFIL%" --new-window "%BASE%quiosque.html" --window-position=%POSICAO_X%,0 --window-size=1280,720 --start-fullscreen --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --disable-session-crashed-bubble --disable-features=WebRtcHideLocalIpsWithMdns --disable-translate --ignore-gpu-blocklist --enable-gpu-rasterization --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows

REM Se o Chrome do quiosque for fechado, abre de novo em 5 segundos.
echo  Quiosque fechado. Reabrindo em 5 segundos... (feche ESTA janela para parar)
timeout /t 5 /nobreak >nul
goto abrir
