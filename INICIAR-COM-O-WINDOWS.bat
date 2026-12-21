@echo off
REM Este e o arquivo que vai na pasta Inicializar do Windows (Windows+R > shell:startup).
REM Ele espera 20 segundos (rede e monitores acordarem) e abre o ABRIR-QUIOSQUE.bat minimizado.
REM Os dois arquivos precisam ficar na MESMA pasta (ex.: C:\PowerFitness\).
timeout /t 20 /nobreak >nul
cd /d "%~dp0"
start "" /min "%~dp0ABRIR-QUIOSQUE.bat"
