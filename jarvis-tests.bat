@echo off
rem Runs Jarvis's safety and money tests (about a second). Nothing here calls the AI or touches your data.
cd /d "%~dp0"
set "VENV=%LOCALAPPDATA%\JarvisVenv"
"%VENV%\Scripts\python.exe" -m pip install -q -r requirements-dev.txt
"%VENV%\Scripts\python.exe" -m pytest -q tests
pause
