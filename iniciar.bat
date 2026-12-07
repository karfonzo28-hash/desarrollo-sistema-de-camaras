@echo off
title Sistema Sentinel - Vigilancia y Control Facial (CVG ALCASA)
cd /d "%~dp0"

echo ======================================================================
echo       CENTRO DE CONTROL BIOMETRICO Y VIGILANCIA - CVG ALCASA
echo ======================================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] No se encontro el entorno de Python en .venv\Scripts\python.exe
    echo Verifica que estes ejecutando el archivo en la carpeta del proyecto.
    echo.
    pause
    exit /b 1
)

echo  Iniciando servidor...
echo  Direccion web: http://localhost:8000
echo.
echo  (NO cierres esta ventana mientras uses el sistema)
echo ======================================================================
echo.

:: Espera 2 segundos en segundo plano y abre el navegador cuando Uvicorn ya escuchando
start "" /b cmd /c "timeout /t 2 /nobreak >nul && start "" http://localhost:8000"

:: Ejecuta el servidor
".venv\Scripts\python.exe" run.py

echo.
echo El servidor se ha detenido.
pause


