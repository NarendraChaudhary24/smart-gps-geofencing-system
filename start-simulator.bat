@echo off
setlocal
echo Starting Smart GPS Geofencing Simulator & Mobile Dashboard...
start "" "http://localhost:8080"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0simulator\server.ps1" -Port 8080
