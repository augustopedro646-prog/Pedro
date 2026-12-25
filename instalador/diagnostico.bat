@echo off
rem Diagnostico do sistema da loja: use quando o sistema nao abrir. So le; salva um relatorio para o suporte.
chcp 65001 >nul
cd /d "%~dp0"
rem as senhas ficam fechadas para usuarios comuns: sem permissao para ler, pede o administrador
type "%~dp0app\api\.env" >nul 2>&1 && goto :rodar
net session >nul 2>&1 && goto :rodar
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b
:rodar
"%~dp0runtime\node.exe" "%~dp0diagnostico.js"
echo.
pause
