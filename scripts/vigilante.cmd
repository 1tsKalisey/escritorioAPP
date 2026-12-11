@echo off
rem Arranca la app y la vuelve a abrir si se cierra sola (fallo, proceso matado...).
rem Si se sale con "Salir" de la bandeja (codigo 0) no se relanza.
rem Tras 5 caidas espera 10 minutos antes de seguir, para no quedarse en bucle.
setlocal
cd /d "%~dp0.."
set "ELECTRON=%CD%\node_modules\electron\dist\electron.exe"
set "LOG=%USERPROFILE%\Desktop\_Grupos\.escritorio-app\vigilante.log"
set /a caidas=0

:bucle
"%ELECTRON%" "%CD%"
set "codigo=%ERRORLEVEL%"
if "%codigo%"=="0" exit /b 0
>>"%LOG%" echo %DATE% %TIME% la app se cerro con codigo %codigo%: se vuelve a abrir
set /a caidas+=1
if %caidas% GEQ 5 (
  >>"%LOG%" echo %DATE% %TIME% demasiadas caidas seguidas: el vigilante espera 10 minutos
  ping -n 601 127.0.0.1 >nul
  set /a caidas=0
)
ping -n 6 127.0.0.1 >nul
goto bucle
