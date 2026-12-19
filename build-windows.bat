@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"
set "NEW_VER=%~1"

echo ========================================================
echo   Download Manager - Windows Release Builder
echo ========================================================
echo.

where rustc >nul 2>&1 || (echo [ERROR] rustc not found in PATH. Install Rust from https://rustup.rs/ & exit /b 1)
where cargo >nul 2>&1 || (echo [ERROR] cargo not found in PATH. & exit /b 1)
where npm >nul 2>&1 || (echo [ERROR] npm not found in PATH. Install Node.js from https://nodejs.org/ & exit /b 1)
where uv >nul 2>&1 || (echo [ERROR] uv not found in PATH. Install uv from https://docs.astral.sh/uv/ & exit /b 1)

if not "%NEW_VER%"=="" (
    echo [1/5] Updating manifests to version %NEW_VER%...
    powershell -NoProfile -Command ^
        "$v = $env:NEW_VER; " ^
        "$tomlFiles = @('dm-core\Cargo.toml', 'dm-desktop\src-tauri\Cargo.toml'); " ^
        "foreach ($f in $tomlFiles) { " ^
        "  $p = Join-Path $env:ROOT_DIR $f; " ^
        "  $c = Get-Content -Raw $p; " ^
        "  $c = [regex]::Replace($c, '(?m)^version = \".*\"', \"version = `\"$v`\"\", 1); " ^
        "  Set-Content -NoNewline $p $c " ^
        "}; " ^
        "$jsonFiles = @('dm-desktop\src-tauri\tauri.conf.json', 'dm-desktop\package.json', 'dm-extension\manifest.json'); " ^
        "foreach ($f in $jsonFiles) { " ^
        "  $p = Join-Path $env:ROOT_DIR $f; " ^
        "  if (Test-Path $p) { " ^
        "    $c = Get-Content -Raw $p; " ^
        "    $c = [regex]::Replace($c, '\"version\":\s*\"[^\"]+\"', \"`\"version`\": `\"$v`\"\", 1); " ^
        "    Set-Content -NoNewline $p $c " ^
        "  } " ^
        "}"
    if errorlevel 1 (
        echo [ERROR] Failed to update version strings.
        exit /b 1
    )
) else (
    echo [1/5] Keeping existing manifest versions.
)

echo [2/5] Detecting Rust target triple...
for /f "tokens=2" %%i in ('rustc -vV ^| findstr /b "host:"') do set "TARGET_TRIPLE=%%i"
if "%TARGET_TRIPLE%"=="" (
    echo [ERROR] Could not detect Rust host target triple.
    exit /b 1
)
echo Target triple: %TARGET_TRIPLE%

set "BIN_DIR=%ROOT_DIR%dm-desktop\src-tauri\binaries"
if not exist "%BIN_DIR%" mkdir "%BIN_DIR%"

echo [3/5] Building dm-core and dm-bridge (Rust release)...
pushd "%ROOT_DIR%dm-core"
cargo build --release
if errorlevel 1 (
    popd
    echo [ERROR] dm-core build failed.
    exit /b 1
)
popd

copy /Y "%ROOT_DIR%dm-core\target\release\dm-core.exe" "%BIN_DIR%\dm-core-%TARGET_TRIPLE%.exe" >nul
if errorlevel 1 (
    echo [ERROR] Failed to stage dm-core sidecar binary.
    exit /b 1
)

if exist "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" (
    copy /Y "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" "%BIN_DIR%\dm-bridge-%TARGET_TRIPLE%.exe" >nul
)

echo [4/5] Building standalone dm-extractor sidecar (PyInstaller + yt-dlp)...
pushd "%ROOT_DIR%dm-extractor"
uv sync
if errorlevel 1 (
    popd
    echo [ERROR] uv sync failed for dm-extractor.
    exit /b 1
)
uv run pyinstaller ^
    --onefile ^
    --clean ^
    --noconfirm ^
    --name dm-extractor ^
    --paths . ^
    --hidden-import=plugins.youtube ^
    --hidden-import=plugins.generic ^
    --collect-all yt_dlp ^
    server.py
if errorlevel 1 (
    popd
    echo [ERROR] dm-extractor PyInstaller build failed.
    exit /b 1
)
popd

copy /Y "%ROOT_DIR%dm-extractor\dist\dm-extractor.exe" "%BIN_DIR%\dm-extractor-%TARGET_TRIPLE%.exe" >nul
if errorlevel 1 (
    echo [ERROR] Failed to stage dm-extractor sidecar binary.
    exit /b 1
)

echo [5/5] Building Download Manager frontend and Windows installers (MSI + NSIS)...
pushd "%ROOT_DIR%dm-desktop"
call npm install
if errorlevel 1 (popd & exit /b 1)

call npm run tauri build -- --bundles msi,nsis
if errorlevel 1 (popd & exit /b 1)
popd

echo.
powershell -NoProfile -Command ^
    "$b = Join-Path $env:ROOT_DIR 'dm-desktop\src-tauri\target\release\bundle'; " ^
    "$files = Get-ChildItem -Path $b -Recurse -Include *.msi,*.exe -File -ErrorAction SilentlyContinue; " ^
    "if ($files) { $files | ForEach-Object { $h = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(); "$h  $($_.Name)" } | Set-Content (Join-Path $b 'SHA256SUMS.txt') }"

echo ========================================================
echo   Build Complete!
echo ========================================================
if exist "%ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\msi" (
    echo MSI Installer:
    dir /b "%ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\msi\*.msi"
)
if exist "%ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\nsis" (
    echo NSIS Installer:
    dir /b "%ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\nsis\*.exe"
)
endlocal
