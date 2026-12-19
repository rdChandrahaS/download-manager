@echo off
setlocal

echo ========================================================
echo   Download Manager - Windows Uninstaller
echo ========================================================
echo.
echo Removing autostart and browser native messaging bridge entries...

reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "Download Manager" /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "dm-desktop" /f >nul 2>&1
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.dmcore.bridge" /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.dmcore.bridge" /f >nul 2>&1
reg delete "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.dmcore.bridge" /f >nul 2>&1
reg delete "HKCU\Software\Vivaldi\NativeMessagingHosts\com.dmcore.bridge" /f >nul 2>&1

echo Opening Windows Apps & Features to remove the MSI/NSIS package if installed...
start ms-settings:appsfeatures

echo.
echo Cleanup complete. Your downloaded files and history database were preserved.
pause
endlocal
