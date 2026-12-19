@echo off
setlocal

set "ROOT_DIR=%~dp0"

echo ========================================================
echo   Download Manager - Windows Setup & Installer Builder
echo ========================================================
echo.

echo Checking required tools...
set "MISSING=0"
where rustc >nul 2>&1 || (echo   [MISSING] Rust (rustc)  - https://rustup.rs/ & set "MISSING=1")
where cargo >nul 2>&1 || (echo   [MISSING] Cargo         - https://rustup.rs/ & set "MISSING=1")
where node  >nul 2>&1 || (echo   [MISSING] Node.js       - https://nodejs.org/ & set "MISSING=1")
where npm   >nul 2>&1 || (echo   [MISSING] npm           - https://nodejs.org/ & set "MISSING=1")
where uv    >nul 2>&1 || (echo   [MISSING] uv (Python)   - https://docs.astral.sh/uv/ & set "MISSING=1")

if "%MISSING%"=="1" (
    echo.
    echo Please install the missing prerequisites above, restart your terminal, and re-run install-windows.bat.
    pause
    exit /b 1
)

where ffmpeg >nul 2>&1 || (
    echo   [NOTE] ffmpeg not found in PATH. Adaptive video+audio muxing requires ffmpeg: https://ffmpeg.org/
)

echo All required build tools found.
echo.
call "%ROOT_DIR%build-windows.bat" %*
if errorlevel 1 (
    echo.
    echo [ERROR] Build failed. See messages above for details.
    pause
    exit /b 1
)

echo.
echo Installers are ready in:
echo   %ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\
echo.
pause
endlocal
