@echo off
rem Comando "salotto" su Windows:  salotto  (avvia)  |  salotto doctor  (controlla cosa manca)
setlocal
set "ROOT=%~dp0.."
if /I "%~1"=="doctor" (
  pushd "%ROOT%"
  call npm run -s doctor
  popd
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\salotto-launch.ps1"
