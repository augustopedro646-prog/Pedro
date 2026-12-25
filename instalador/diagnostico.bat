@echo off
rem Diagnostico do sistema da loja: use quando o sistema nao abrir. So le; salva um relatorio para o suporte.
chcp 65001 >nul
cd /d "%~dp0"
"%~dp0runtime\node.exe" "%~dp0diagnostico.js"
echo.
pause
