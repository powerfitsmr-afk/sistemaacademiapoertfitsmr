@echo off
title Quiosque Power Fitness (nao feche esta janela)
REM =====================================================================
REM  POWER FITNESS - abre o QUIOSQUE em tela cheia no monitor 2
REM  Edite so as 2 linhas abaixo (ENDERECO e POSICAO_X) e salve.
REM  Dois cliques neste arquivo abrem o quiosque na hora.
REM =====================================================================

REM 1) Endereco do seu app na Vercel + /quiosque.html  (sem espacos)
set ENDERECO=https://COLE-AQUI-O-ENDERECO-DA-VERCEL.vercel.app/quiosque.html

REM 2) Onde comeca o monitor 2. Se o monitor 1 tem 1920 de largura e o
REM    monitor 2 fica a DIREITA dele, deixe 1920. Se fica a ESQUERDA, use -1920.
set POSICAO_X=1920

REM ---------------------------------------------------------------------
echo.
echo  Quiosque Power Fitness
echo  ----------------------
echo  Endereco: %ENDERECO%
echo.

echo %ENDERECO% | find "COLE-AQUI" >nul
if not errorlevel 1 (
  echo  ERRO: voce ainda nao colocou o endereco da Vercel na linha 11 deste arquivo.
  echo  Clique com o botao direito no arquivo ^> Editar, troque o endereco e salve.
  echo.
  pause
  exit /b
)

set CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% (
  echo  ERRO: nao achei o Google Chrome neste computador.
  pause
  exit /b
)

REM Perfil proprio do quiosque: guarda o login, a camera e a catraca (COM2)
set PERFIL=%LocalAppData%\PowerFitnessQuiosque

:abrir
echo  Abrindo o quiosque no monitor 2...  (para sair: Alt+F4 no quiosque e feche esta janela)
%CHROME% --user-data-dir="%PERFIL%" --kiosk --app=%ENDERECO% --window-position=%POSICAO_X%,0 --window-size=1920,1080 --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --disable-session-crashed-bubble --disable-features=WebRtcHideLocalIpsWithMdns --disable-infobars --disable-translate --overscroll-history-navigation=0

REM Se o Chrome do quiosque for fechado/travar, abre de novo em 5 segundos.
echo  Quiosque fechado. Reabrindo em 5 segundos... (feche esta janela para parar)
timeout /t 5 /nobreak >nul
goto abrir
