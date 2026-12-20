@echo off
cd /d "%~dp0"
if not defined DATABASE_URL (
  echo DATABASE_URL is required. Set it to your PostgreSQL connection string first.
  echo Example: set "DATABASE_URL=postgres://user:password@localhost:5432/chatty"
  pause
  exit /b 1
)
set "HOST=0.0.0.0"
if not defined PORT set "PORT=3002"
call npm.cmd start
