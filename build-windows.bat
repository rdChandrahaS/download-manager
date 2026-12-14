@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"
set "NEW_VER=%~1"

if not "%NEW_VER%"=="" (
    echo [1/4] Updating manifests to version %NEW_VER%...
    powershell -NoProfile -Command ^
        "$v = $env:NEW_VER; " ^
        "$tomlFiles = @('dm-core\Cargo.toml', 'dm-desktop\src-tauri\Cargo.toml'); " ^
        "foreach ($f in $tomlFiles) { " ^
        "  $p = Join-Path $env:ROOT_DIR $f; " ^
        "  $c = Get-Content -Raw $p; " ^
        "  $c = [regex]::Replace($c, '(?m)^version = \".*\"', \"version = `\"$v`\"\", 1); " ^
        "  Set-Content -NoNewline $p $c " ^
        "}; " ^
        "$jsonFiles = @('dm-desktop\src-tauri\tauri.conf.json', 'dm-desktop\package.json'); " ^
        "foreach ($f in $jsonFiles) { " ^
        "  $p = Join-Path $env:ROOT_DIR $f; " ^
        "  $c = Get-Content -Raw $p; " ^
        "  $c = [regex]::Replace($c, '\"version\":\s*\"[^\"]+\"', \"`\"version`\": `\"$v`\"\", 1); " ^
        "  Set-Content -NoNewline $p $c " ^
        "}; " ^
        "$banner = Join-Path $env:ROOT_DIR 'dm-desktop\src\components\UpdateBanner.tsx'; " ^
        "if (Test-Path $banner) { " ^
        "  $c = Get-Content -Raw $banner; " ^
        "  $c = [regex]::Replace($c, '\?\?\s*\"[^\"]+\"', \"?? `\"$v`\"\"); " ^
        "  Set-Content -NoNewline $banner $c " ^
        "}"
    if errorlevel 1 (
        echo Failed to update version strings.
        exit /b 1
    )
) else (
    echo [1/4] No version argument passed; keeping existing manifest versions.
)

echo [2/4] Detecting Rust target triple...
for /f "tokens=2" %%i in ('rustc -vV ^| findstr /b "host:"') do set "TARGET_TRIPLE=%%i"
if "%TARGET_TRIPLE%"=="" (
    echo Could not detect Rust host target triple. Ensure rustc is in PATH.
    exit /b 1
)
echo Target triple: %TARGET_TRIPLE%

echo [3/4] Building dm-core release binaries and staging sidecar...
pushd "%ROOT_DIR%dm-core"
cargo build --release
if errorlevel 1 (
    popd
    echo dm-core build failed.
    exit /b 1
)
popd

if not exist "%ROOT_DIR%dm-desktop\src-tauri\binaries" (
    mkdir "%ROOT_DIR%dm-desktop\src-tauri\binaries"
)

copy /Y "%ROOT_DIR%dm-core\target\release\dm-core.exe" "%ROOT_DIR%dm-desktop\src-tauri\binaries\dm-core-%TARGET_TRIPLE%.exe" >nul
if errorlevel 1 (
    echo Failed to copy dm-core sidecar binary.
    exit /b 1
)

if exist "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" (
    copy /Y "%ROOT_DIR%dm-core\target\release\dm-bridge.exe" "%ROOT_DIR%dm-desktop\src-tauri\binaries\dm-bridge-%TARGET_TRIPLE%.exe" >nul
)

echo [4/4] Building dm-desktop frontend and MSI installer...
pushd "%ROOT_DIR%dm-desktop"
if not "%NEW_VER%"=="" (
    call npm install --package-lock-only
    if errorlevel 1 (popd & exit /b 1)
)
call npm ci
if errorlevel 1 (popd & exit /b 1)

call npm run tauri build -- --bundles msi
if errorlevel 1 (popd & exit /b 1)
popd

echo.
echo Build complete. Installer output:
dir /b "%ROOT_DIR%dm-desktop\src-tauri\target\release\bundle\msi\*.msi"
endlocal
