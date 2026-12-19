@echo off
setlocal enabledelayedexpansion

if "%~1"=="" (
    echo Usage: release.bat ^<version^> [commit/tag message]
    echo Example: release.bat 3.1.0 "UI overhaul and bug fixes"
    exit /b 1
)

set "RAW_VER=%~1"
set "NEW_VER=%RAW_VER%"
if /i "%NEW_VER:~0,1%"=="v" set "NEW_VER=%NEW_VER:~1%"

set "TAG=v%NEW_VER%"
if "%~2"=="" (
    set "MSG=Release Download Manager %TAG%"
) else (
    set "MSG=%~2"
)

set "ROOT_DIR=%~dp0"
pushd "%ROOT_DIR%"

where git >nul 2>&1 || (echo [ERROR] git not found in PATH. & popd & exit /b 1)
git rev-parse --is-inside-work-tree >nul 2>&1 || (
    echo [ERROR] Not inside a Git repository. Run "git init" and add your "origin" remote first.
    popd
    exit /b 1
)

git rev-parse "%TAG%" >nul 2>&1
if not errorlevel 1 (
    echo [ERROR] Git tag "%TAG%" already exists locally. Choose a newer version.
    popd
    exit /b 1
)

echo ==^> Updating version to %NEW_VER% across project files...
powershell -NoProfile -Command ^
    "$v = $env:NEW_VER; " ^
    "function Update-File($path, $pattern, $repl, $firstOnly) { " ^
    "  if (-not (Test-Path $path)) { return }; " ^
    "  $c = Get-Content -Raw $path; " ^
    "  if ($firstOnly) { $r = [regex]::new($pattern, [System.Text.RegularExpressions.RegexOptions]::Multiline); $u = $r.Replace($c, $repl, 1) } " ^
    "  else { $u = [regex]::Replace($c, $pattern, $repl, [System.Text.RegularExpressions.RegexOptions]::Multiline) }; " ^
    "  if ($u -ne $c) { Set-Content -NoNewline -Encoding UTF8 $path $u; Write-Host ('  updated ' + $path) } " ^
    "}; " ^
    "foreach ($f in @('dm-desktop\package.json', 'dm-desktop\src-tauri\tauri.conf.json', 'dm-extension\manifest.json')) { " ^
    "  Update-File $f '(\"version\"\s*:\s*)\"[^\"]+\"' ('$1\"' + $v + '\"') $true " ^
    "}; " ^
    "foreach ($f in @('dm-core\Cargo.toml', 'dm-desktop\src-tauri\Cargo.toml')) { " ^
    "  Update-File $f '^(version\s*=\s*)\"[^\"]+\"' ('$1\"' + $v + '\"') $true " ^
    "}; " ^
    "Update-File 'dm-desktop\src\components\SettingsModal.tsx' 'Download Manager v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?' ('Download Manager v' + $v) $false; " ^
    "Update-File 'dm-desktop\src\components\UpdateBanner.tsx' '\?\?\s*\"[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?\"' ('?? \"' + $v + '\"') $false; " ^
    "Update-File 'dm-extractor\server.py' '(version\s*=\s*)\"[^\"]+\"' ('$1\"' + $v + '\"') $true"

if errorlevel 1 (
    echo [ERROR] Failed to update version strings.
    popd
    exit /b 1
)

echo.
echo ==^> Changes to be committed:
git status -s
echo.
set /p "CONFIRM=Commit and push branch + tag %TAG% to GitHub? [y/N]: "
if /i not "%CONFIRM%"=="y" (
    echo Aborted. Files were updated locally; nothing was committed or pushed.
    popd
    exit /b 0
)

for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%b"
git add .
git commit -m "%MSG%"
if errorlevel 1 (popd & exit /b 1)
git push -u origin "%BRANCH%"
if errorlevel 1 (popd & exit /b 1)
git tag -a "%TAG%" -m "%MSG%"
if errorlevel 1 (popd & exit /b 1)
git push origin "%TAG%"
if errorlevel 1 (popd & exit /b 1)

echo.
echo ==^> Done! Pushed %BRANCH% and tag %TAG% to origin.
popd
endlocal
