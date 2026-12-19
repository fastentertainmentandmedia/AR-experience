# ============================================================
# [FILE: scripts/build-opencv-slim.ps1]
# Сборка slim OpenCV.js 4.10.0 через официальный build_js.py.
#
#   --build_wasm --disable_single_file
#   --config scripts/opencv-slim.config.py  (кастомный whitelist)
#   BUILD_LIST = core,imgproc,objdetect,video,calib3d,features2d,flann,js
#   objdetect/aruco нужен для placement.mode = 'marker' и marker.html.
#
# Требования: git, python, cmake, ninja, node.
# На Windows build_js.py вызывает `make`; скрипт кладёт рядом
# shim make.cmd, который переадресует вызов в `cmake --build`.
# ============================================================
param(
  [string]$WorkDir = (Join-Path $env:TEMP 'opencv-slim-build'),
  [string]$OutDir = (Join-Path $PSScriptRoot '..\common\vendor\opencv\4.10.0-slim-2'),
  [string]$EmsdkVersion = '3.1.54',
  [string]$OpenCvVersion = '4.10.0',
  [int]$Jobs = 12,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

function Require-Command([string]$Name) {
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if (-not $cmd) {
    throw "Не найдена команда '$Name'. Установите её и повторите запуск."
  }
  return $cmd
}

$git = Require-Command git
$python = Require-Command python
$cmake = Require-Command cmake
$ninja = Require-Command ninja
$node = Require-Command node

$WorkDir = [IO.Path]::GetFullPath($WorkDir)
$OutDir = [IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force $WorkDir, $OutDir | Out-Null

$srcDir = Join-Path $WorkDir "opencv-$OpenCvVersion"
$emsdkDir = Join-Path $WorkDir 'emsdk'
$buildDir = Join-Path $WorkDir 'build'
$shimDir = Join-Path $WorkDir 'bin'
New-Item -ItemType Directory -Force $shimDir | Out-Null

# --- 1. Исходники OpenCV ---------------------------------------------------
if (-not (Test-Path (Join-Path $srcDir 'platforms\js\build_js.py'))) {
  $tar = Join-Path $WorkDir "opencv-$OpenCvVersion.tar.gz"
  if (-not (Test-Path $tar)) {
    Write-Host "Downloading OpenCV $OpenCvVersion..."
    & curl.exe -fL --retry 3 "https://codeload.github.com/opencv/opencv/tar.gz/refs/tags/$OpenCvVersion" -o $tar
    if ($LASTEXITCODE -ne 0) { throw 'OpenCV download failed' }
  }
  Write-Host "Extracting OpenCV..."
  & tar.exe -xzf $tar -C $WorkDir
  if ($LASTEXITCODE -ne 0) { throw 'OpenCV extract failed' }
}

# --- 2. Emscripten SDK -----------------------------------------------------
if (-not (Test-Path (Join-Path $emsdkDir 'emsdk.py'))) {
  Write-Host "Cloning emsdk $EmsdkVersion..."
  & git clone --depth 1 --branch $EmsdkVersion https://github.com/emscripten-core/emsdk.git $emsdkDir
  if ($LASTEXITCODE -ne 0) { throw 'emsdk clone failed' }
}
if (-not (Test-Path (Join-Path $emsdkDir 'upstream\emscripten\emcc.py'))) {
  Push-Location $emsdkDir
  try {
    & python emsdk.py install $EmsdkVersion
    if ($LASTEXITCODE -ne 0) { throw 'emsdk install failed' }
    & python emsdk.py activate $EmsdkVersion
    if ($LASTEXITCODE -ne 0) { throw 'emsdk activate failed' }
  } finally {
    Pop-Location
  }
}

# --- 3. make.cmd shim для build_js.py на Windows ---------------------------
$makeShim = @'
@echo off
setlocal enabledelayedexpansion
set PARALLEL=1
set TARGET=
:parse
if "%~1"=="" goto run
if /I "%~1"=="-j" (
  set PARALLEL=%~2
  shift
) else (
  set TARGET=%~1
)
shift
goto parse
:run
cmake --build . --target %TARGET% --parallel %PARALLEL%
exit /b %ERRORLEVEL%
'@
Set-Content -Path (Join-Path $shimDir 'make.cmd') -Value $makeShim -Encoding ASCII

# --- 4. Конфигурация и сборка через официальный build_js.py ----------------
if (-not $SkipBuild) {
  $toolchain = "$($WorkDir.Replace('\', '/'))/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake"
  $cmakeBin = Split-Path $cmake.Source
  $ninjaBin = Split-Path $ninja.Source
  $configFile = Join-Path $PSScriptRoot 'opencv-slim.config.py'
  $buildScript = Join-Path $srcDir 'platforms\js\build_js.py'

  $launcher = Join-Path $WorkDir 'run-build.cmd'
  $launcherBody = @"
@echo off
call "$emsdkDir\emsdk_env.bat" >nul 2>&1
set "PATH=$shimDir;$cmakeBin;$ninjaBin;%PATH%"
python "$buildScript" "$buildDir" ^
  --opencv_dir="$srcDir" ^
  --build_wasm ^
  --disable_single_file ^
  --config="$configFile" ^
  --cmake_option=-G ^
  --cmake_option=Ninja ^
  --cmake_option=-DCMAKE_TOOLCHAIN_FILE=$toolchain ^
  --cmake_option=-DBUILD_LIST=core,imgproc,objdetect,video,calib3d,features2d,flann,js ^
  --cmake_option=-DBUILD_TESTS=OFF ^
  --cmake_option=-DBUILD_PERF_TESTS=OFF ^
  --cmake_option=-DBUILD_EXAMPLES=OFF ^
  --cmake_option=-DCPU_BASELINE= ^
  --cmake_option=-DCPU_DISPATCH= ^
  --cmake_option=-DCMAKE_CXX_FLAGS_RELEASE=-Os ^
  --cmake_option=-DCMAKE_C_FLAGS_RELEASE=-Os ^
  --build_flags="-Os "
"@
  Set-Content -Path $launcher -Value $launcherBody -Encoding ASCII
  Write-Host "Building OpenCV.js (this may take 20-60 minutes)..."
  & cmd.exe /c "`"$launcher`""
  if ($LASTEXITCODE -ne 0) { throw "OpenCV build failed (exit $LASTEXITCODE)" }
}

# --- 5. Копирование артефактов --------------------------------------------
$builtJs = Join-Path $buildDir 'bin\opencv.js'
$builtWasm = Join-Path $buildDir 'bin\opencv_js.wasm'
if (-not (Test-Path $builtJs)) { throw "Not found: $builtJs" }
if (-not (Test-Path $builtWasm)) { throw "Not found: $builtWasm" }

Copy-Item $builtJs (Join-Path $OutDir 'opencv.js') -Force
Copy-Item $builtWasm (Join-Path $OutDir 'opencv_js.wasm') -Force

$license = Join-Path $srcDir 'LICENSE'
if (Test-Path $license) {
  $licenseOut = Join-Path $OutDir 'LICENSE'
  Copy-Item $license $licenseOut -Force

  # Пункт 4(b) Apache-2.0: помечаем изменённые файлы. Добавляем уведомление
  # о модификации (slim-сборке) в начало скопированной лицензии.
  $modNotice = @"
================================================================================
OpenCV.js — модифицированная (slim) сборка версии $OpenCvVersion
================================================================================

ВНИМАНИЕ: файлы ``opencv.js`` и ``opencv_js.wasm`` в этом каталоге НЕ являются
официальной сборкой OpenCV.js. Это изменённая сборка, полученная из
официального исходного кода OpenCV $OpenCvVersion.

Изменения относительно оригинального дистрибутива:
  - сборка выполнена только для WebAssembly (--build_wasm) с раздельными
    файлами js/wasm (--disable_single_file);
  - отключены неиспользуемые модули и примеры; включён ограниченный набор
    модулей: core, imgproc, objdetect, video, calib3d, features2d, flann, js;
  - сборка оптимизирована по размеру (-Os).

Процедура воспроизводимой сборки: ``scripts/build-opencv-slim.ps1`` и
``scripts/opencv-slim.config.py`` в корне проекта.

Оригинальный код OpenCV распространяется под лицензией Apache License 2.0
(текст ниже). Уведомление о модификации добавлено в соответствии с пунктом 4(b)
лицензии, требующим помечать изменённые файлы.

В сборку также входят компоненты под BSD-лицензией (например, ORB —
Copyright (c) 2009, Willow Garage, Inc.), уведомления о которых сохраняются
в составе исходного кода OpenCV.
================================================================================

"@
  $original = Get-Content -Raw $licenseOut
  Set-Content -Path $licenseOut -Value ($modNotice + $original) -Encoding UTF8
}

# --- 6. Brotli / gzip ------------------------------------------------------
$brotliScript = Join-Path $PSScriptRoot 'brotli-file.js'
& node $brotliScript (Join-Path $OutDir 'opencv_js.wasm') (Join-Path $OutDir 'opencv_js.wasm.br')
if ($LASTEXITCODE -ne 0) { throw 'brotli failed for wasm' }
& node $brotliScript (Join-Path $OutDir 'opencv.js') (Join-Path $OutDir 'opencv.js.br')
if ($LASTEXITCODE -ne 0) { throw 'brotli failed for js' }

# --- 7. Отчёт --------------------------------------------------------------
Write-Host ''
Write-Host '=== OpenCV slim artifacts ==='
Get-ChildItem $OutDir | Sort-Object Name | ForEach-Object {
  $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.Substring(0, 16)
  '{0,-24} {1,10:N0} bytes  sha256:{2}...' -f $_.Name, $_.Length, $hash
}
