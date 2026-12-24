@echo off
cd /d "%~dp0"
echo Starting CharchaNotes Docker setup...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0docker-setup.ps1"
echo.
echo When it finishes, open http://localhost:5173
pause
