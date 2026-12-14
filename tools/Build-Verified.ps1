# From the project root. Python needs numpy and soundfile.
param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
& $Python tools/check_audio.py
if ($LASTEXITCODE) { throw 'Audio verification failed' }
& .\gradlew.bat :engine:test :app:lintDebug :app:assembleDebug
if ($LASTEXITCODE) { throw 'Android build failed' }
& $Python tools/check_audio.py app/build/outputs/apk/debug/app-debug.apk
if ($LASTEXITCODE) { throw 'APK verification failed' }
