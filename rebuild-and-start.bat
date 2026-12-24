@echo off
cd /d "%~dp0"
if not exist logs mkdir logs
echo [%date% %time%] launcher started > logs\status.txt
docker info >nul 2>&1
if errorlevel 1 (
  echo Starting Docker Desktop...
  echo [%time%] starting Docker Desktop >> logs\status.txt
  start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
)
set /a tries=0
:waitdocker
docker info >nul 2>&1
if not errorlevel 1 goto dockerready
set /a tries+=1
if %tries% gtr 60 (
  echo [%time%] Docker did not start >> logs\status.txt
  echo Docker Desktop did not start. Open it manually and run this again.
  pause
  exit /b 1
)
timeout /t 5 /nobreak >nul
goto waitdocker
:dockerready
echo [%time%] Docker ready, building GPU backend >> logs\status.txt
echo Building the CharchaNotes backend (GPU). Progress: logs\build-gpu.log
docker build --progress=plain --network host -f Dockerfile.backend -t meeting-summarizer-backend:latest . > logs\build-gpu.log 2>&1
if not errorlevel 1 goto built
echo [%time%] GPU build failed, trying CPU diarization build >> logs\status.txt
echo GPU build failed. Trying the CPU-diarization build. Progress: logs\build-cpu.log
docker build --progress=plain --network host --build-arg TORCH_INDEX=https://download.pytorch.org/whl/cpu --build-arg GPU_LIBS=0 -f Dockerfile.backend -t meeting-summarizer-backend:latest . > logs\build-cpu.log 2>&1
if errorlevel 1 (
  echo [%time%] CPU build failed too >> logs\status.txt
  echo Both builds failed. See the logs folder.
  pause
  exit /b 1
)
:built
echo [%time%] backend built, starting services >> logs\status.txt
docker compose up -d > logs\compose-up.log 2>&1
docker compose ps >> logs\compose-up.log 2>&1
echo [%time%] compose up finished >> logs\status.txt
type logs\compose-up.log
echo.
echo First start downloads Qwen3-8B (about 5 GB) and the Whisper model.
echo When all three containers show healthy, open http://localhost:5173
pause
