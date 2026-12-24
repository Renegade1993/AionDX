@echo off
rem Double-click: lets the other PC on your home network reach AionDX federation on this PC (one Windows Firewall rule).
rem Drop another aioncore.exe, or an AionDX folder, onto this file to make the rule for that one instead.
rem Options: -DryRun (changes nothing), -Remove, -Program PATH, -Address THIS-PCS-LAN-ADDRESS, -Port N
setlocal
rem Started from PowerShell 7, Windows PowerShell would inherit module folders that are not its own.
set "PSModulePath="
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0add-firewall-rule.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
