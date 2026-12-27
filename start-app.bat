@echo off
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel% neq 0 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "PATH=C:\Program Files\nodejs;%PATH%"
  )
)
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Node.js is not installed yet.
  echo Please install Node.js LTS from https://nodejs.org/ and re-run this file.
  pause
  exit /b 1
)
if not exist "node_modules\.bin\vite.cmd" (
  echo Installing packages (first run only)...
  call npm install --include=dev
  if %errorlevel% neq 0 (
    echo.
    echo Failed to install npm packages. Check your internet connection and try again.
    pause
    exit /b 1
  )
)
echo Starting VitalFuel...
call npm run dev
pause
