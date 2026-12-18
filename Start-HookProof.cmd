@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 with npm, then reopen this file.
  pause
  exit /b 1
)
node -e "const [major,minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)"
if errorlevel 1 (
  echo HookProof requires Node.js 22.13 or newer. Node.js 24 is recommended.
  pause
  exit /b 1
)
if not exist package.json (
  echo Extract the whole HookProof ZIP before running the launcher.
  pause
  exit /b 1
)
if not exist node_modules\.bin\vite.cmd goto install
if exist node_modules\nodemailer\package.json goto run
:install

  echo Installing packages for the first run...
  if exist package-lock.json (
    call npm.cmd ci
  ) else (
    call npm.cmd install
  )
  if errorlevel 1 (
    echo Installation failed. Check your internet connection and npm installation.
    pause
    exit /b 1
  )
:run
echo Keep this window open while using HookProof.
call npm.cmd run dev -- --open
if errorlevel 1 pause
