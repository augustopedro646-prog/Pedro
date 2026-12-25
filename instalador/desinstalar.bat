@echo off
rem Desinstala o Sistema da Loja deste computador. Antes de apagar, faz uma copia final do banco na Area de Trabalho e confere;
rem se a copia falhar, nada e apagado. Pede permissao de administrador e roda a partir de uma copia no TEMP (a pasta vai ser apagada).
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
chcp 65001 >nul
set "K_DESTINO=C:\SistemaLoja"
if exist "%~dp0dados\PG_VERSION" set "K_DESTINO=%~dp0."
set "K_TMP=%TEMP%\sistema-loja-desinstalar-%RANDOM%%RANDOM%"
mkdir "%K_TMP%" || exit /b 1
copy /y "%~dp0runtime\node.exe" "%K_TMP%\node.exe" >nul || (echo Nao achei o runtime\node.exe ao lado deste arquivo. & pause & exit /b 1)
copy /y "%~dp0desinstalar.js" "%K_TMP%\desinstalar.js" >nul || (echo Nao achei o desinstalar.js ao lado deste arquivo. & pause & exit /b 1)
cd /d "%K_TMP%"
rem tudo num bloco so: o cmd le o bloco inteiro antes, entao apagar esta pasta no meio nao atrapalha
(
  "%K_TMP%\node.exe" "%K_TMP%\desinstalar.js" --destino "%K_DESTINO%" %*
  echo.
  pause
  cd /d "%TEMP%"
  rmdir /s /q "%K_TMP%" 2>nul
  exit /b
)
