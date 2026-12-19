@echo off
chcp 65001 >nul
REM =====================================================================
REM  POWER FITNESS - abre o QUIOSQUE sozinho na 2a tela ao ligar o PC
REM  Edite so as 3 linhas abaixo (ENDERECO, POSICAO_X, ESPERA) e salve.
REM =====================================================================

REM 1) Endereco do seu app na Vercel + /quiosque.html  (sem espacos)
set ENDERECO=https://COLE-AQUI-O-ENDERECO-DA-VERCEL.vercel.app/quiosque.html

REM 2) Onde comeca o monitor 2. Se o monitor 1 tem 1920 de largura e o
REM    monitor 2 fica a DIREITA dele, deixe 1920. Se fica a ESQUERDA, use -1920.
set POSICAO_X=1920

REM 3) Segundos de espera depois de ligar (para rede e monitores acordarem)
set ESPERA=20

REM ---------------------------------------------------------------------
timeout /t %ESPERA% /nobreak >nul

set CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="%LocalAppData%\Google\Chrome\Application\chrome.exe"

REM Perfil proprio do quiosque: guarda o login, a camera e a catraca (COM2)
set PERFIL=%LocalAppData%\PowerFitnessQuiosque

:abrir
%CHROME% --user-data-dir="%PERFIL%" --kiosk --app=%ENDERECO% --window-position=%POSICAO_X%,0 --window-size=1920,1080 --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --disable-session-crashed-bubble --disable-infobars --disable-translate --overscroll-history-navigation=0

REM Se o Chrome do quiosque for fechado/travar, abre de novo em 5 segundos.
timeout /t 5 /nobreak >nul
goto abrir
