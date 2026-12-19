@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"

echo ========================================================
echo   Download Manager - Windows Development Launcher
echo ========================================================
echo.

where rustc >nul 2>&1 || (echo [ERROR] rustc not found in PATH. & exit /b 1)
where npm   >nul 2>&1 || (echo [ERROR] npm not found in PATH. & exit /b 1)
where uv    >nul 2>&1 || (echo [ERROR] uv not found in PATH. & exit /b 1)

for /f "tokens=2" %%i in ('rustc -vV ^| findstr /b "host:"') do set "TARGET_TRIPLE=%%i"
set "BIN_DIR=%ROOT_DIR%dm-desktop\src-tauri\binaries"
if not exist "%BIN_DIR%" mkdir "%BIN_DIR%"

if not exist "%BIN_DIR%\dm-core-%TARGET_TRIPLE%.exe" (
    echo Building Rust sidecars (dm-core, dm-bridge)...
    pushd "%ROOT_DIR%dm-core"
    cargo build --release
    if errorlevel 1 (popd & exit /b 1)
    popd
    copy /Y "%ROOT_DIR%dm-core\target\release\dm-core.exe" "%BIN_DIR%\dm-core-%TARGET_TRIPLE%.exe" >nul
    if exist "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" (
        copy /Y "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" "%BIN_DIR%\dm-bridge-%TARGET_TRIPLE%.exe" >nul
    )
)

if not exist "%BIN_DIR%\dm-extractor-%TARGET_TRIPLE%.exe" (
    echo Building Python sidecar (dm-extractor)...
    pushd "%ROOT_DIR%dm-extractor"
    uv sync
    if errorlevel 1 (popd & exit /b 1)
    uv run pyinstaller --onefile --clean --noconfirm --name dm-extractor --paths . --hidden-import=plugins.youtube --hidden-import=plugins.generic --collect-all yt_dlp server.py
    if errorlevel 1 (popd & exit /b 1)
    popd
    copy /Y "%ROOT_DIR%dm-extractor\dist\dm-extractor.exe" "%BIN_DIR%\dm-extractor-%TARGET_TRIPLE%.exe" >nul
)

pushd "%ROOT_DIR%dm-desktop"
if not exist "node_modules" (
    echo Installing frontend dependencies...
    call npm install
    if errorlevel 1 (popd & exit /b 1)
)
echo Starting Download Manager in development mode...
call npm run tauri dev
popd
endlocal
