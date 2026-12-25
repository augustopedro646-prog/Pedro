@echo off
rem Atualiza o sistema da loja ja instalado em C:\SistemaLoja: pede permissao de administrador e roda com o Node que vem no pacote.
chcp 65001 >nul
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
"%~dp0runtime\node.exe" "%~dp0atualizar.js" %*
echo.
pause
