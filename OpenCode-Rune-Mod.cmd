@echo off
setlocal

set "MOD_EXE=%LOCALAPPDATA%\opencode-desktop-mod\bin\2.6.3\opencode-desktop.exe"
set "OFFICIAL_EXE=%LOCALAPPDATA%\Programs\@opencode-aidesktop\opencode-desktop.exe"

if /i "%~1"=="/mod" goto :mod
if /i "%~1"=="/restore" goto :official

echo [1] Start OpenCode Desktop 2.6.3 Mod
echo [2] Return to official OpenCode Desktop
echo [Q] Quit
choice /c 12Q /n /m "Select: "
if errorlevel 3 exit /b 0
if errorlevel 2 goto :official
if not errorlevel 1 exit /b 1

:mod
if not exist "%MOD_EXE%" goto :missing_mod
set "RUNE_DIRS_ROOT=%LOCALAPPDATA%\opencode-desktop-mod\rune-2.6.3"
start "" "%MOD_EXE%"
exit /b %errorlevel%

:official
if not exist "%OFFICIAL_EXE%" goto :missing_official
set "RUNE_DIRS_ROOT="
start "" "%OFFICIAL_EXE%"
exit /b %errorlevel%

:missing_mod
echo [Error] Mod executable not found: "%MOD_EXE%"
echo See rune\README.md to rebuild it.
pause
exit /b 1

:missing_official
echo [Error] Official executable not found: "%OFFICIAL_EXE%"
pause
exit /b 1
