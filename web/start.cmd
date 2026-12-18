@echo off
cd /d "%~dp0"
if not exist node_modules\.bin\vite.cmd (
 call npm ci
 if errorlevel 1 goto fail
)
call npm run build || goto fail
call npm start
exit /b
:fail
pause
exit /b 1
