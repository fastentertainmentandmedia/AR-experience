# ============================================================
# [FILE: scripts/deploy-s3.ps1]
# Выгрузка статики в S3 Cloud.ru (origins для CDN VK Cloud).
#
# Пример:
#   aws configure --profile cloudru
#   .\scripts\deploy-s3.ps1 -Bucket my-bucket -Profile cloudru `
#       -EndpointUrl https://storage.cloud.ru
#
# По умолчанию opencv.js/opencv_js.wasm загружаются уже сжатыми
# (.br) с Content-Encoding: br, Content-Type: application/wasm и
# Cache-Control: public, max-age=31536000, immutable.
# Если CDN сам сжимает wasm, используйте -NoPrecompress.
# ============================================================
param(
  [Parameter(Mandatory = $true)][string]$Bucket,
  [string]$Prefix = '',
  [string]$EndpointUrl = '',
  [string]$Region = '',
  [string]$Profile = '',
  [switch]$NoPrecompress,
  [switch]$Delete
)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$prefix = $Prefix.Trim('/')
$target = if ($prefix) { "s3://$Bucket/$prefix" } else { "s3://$Bucket" }

function Invoke-Aws {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$AwsArgs)
  $base = @()
  if ($Profile) { $base += @('--profile', $Profile) }
  if ($Region) { $base += @('--region', $Region) }
  if ($EndpointUrl) { $base += @('--endpoint-url', $EndpointUrl) }
  & aws @($base + $AwsArgs)
  if ($LASTEXITCODE -ne 0) { throw "aws $($AwsArgs[0..1] -join ' ') failed" }
}

$opencvDir = Join-Path $repo 'common\vendor\opencv\4.10.0-slim-2'
$dracoDir = Join-Path $repo 'common\vendor\draco\1.5.6'

# 1. Статика приложения (без OpenCV и Draco — их загрузим отдельно с метаданными).
$syncArgs = @(
  's3', 'sync', $repo, $target,
  '--exclude', '.git/*',
  '--exclude', 'scripts/*',
  '--exclude', 'deploy/*',
  '--exclude', 'README.md',
  '--exclude', '.gitignore',
  '--exclude', '*.br',
  '--exclude', '*.gz',
  '--exclude', 'common/vendor/opencv/4.10.0-slim-2/opencv.js',
  '--exclude', 'common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm',
  '--exclude', 'common/vendor/opencv/4.10.0-slim-2/LICENSE',
  '--exclude', 'common/vendor/draco/1.5.6/*'
)
if ($Delete) { $syncArgs += '--delete' }
Invoke-Aws @syncArgs

# 2. HTML и config.json — без долгого кэша, чтобы обновления были видны сразу.
foreach ($name in @('index.html', 'privacy.html')) {
  $file = Join-Path $repo $name
  $key = if ($prefix) { "$target/$name" } else { "$target/$name" }
  Invoke-Aws s3 cp $file $key --content-type 'text/html; charset=utf-8' --cache-control 'no-cache' --metadata-directive REPLACE
}
$configKey = if ($prefix) { "$target/config.json" } else { "$target/config.json" }
Invoke-Aws s3 cp (Join-Path $repo 'config.json') $configKey --content-type 'application/json; charset=utf-8' --cache-control 'no-cache' --metadata-directive REPLACE

# Скрипты, которые должны обновляться сразу (SW и загрузчик OpenCV).
foreach ($rel in @('service-worker.js', 'common/js/opencv-loader.js', 'common/js/sw-register.js')) {
  $file = Join-Path $repo ($rel.Replace('/', '\'))
  $key = if ($prefix) { "$target/$rel" } else { "$target/$rel" }
  Invoke-Aws s3 cp $file $key --content-type 'application/javascript; charset=utf-8' --cache-control 'no-cache' --metadata-directive REPLACE
}

# 3. OpenCV: immutable-кэш на год + application/wasm + brotli.
$immutable = 'public, max-age=31536000, immutable'
$jsKey = if ($prefix) { "$target/common/vendor/opencv/4.10.0-slim-2/opencv.js" } else { "$target/common/vendor/opencv/4.10.0-slim-2/opencv.js" }
$wasmKey = if ($prefix) { "$target/common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm" } else { "$target/common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm" }

if ($NoPrecompress) {
  Invoke-Aws s3 cp (Join-Path $opencvDir 'opencv.js') $jsKey `
    --content-type 'application/javascript; charset=utf-8' --cache-control $immutable --metadata-directive REPLACE
  Invoke-Aws s3 cp (Join-Path $opencvDir 'opencv_js.wasm') $wasmKey `
    --content-type 'application/wasm' --cache-control $immutable --metadata-directive REPLACE
} else {
  $jsBr = Join-Path $opencvDir 'opencv.js.br'
  $wasmBr = Join-Path $opencvDir 'opencv_js.wasm.br'
  if (-not (Test-Path $jsBr) -or -not (Test-Path $wasmBr)) {
    throw 'Не найдены .br файлы. Запустите scripts/build-opencv-slim.ps1 или укажите -NoPrecompress.'
  }
  Invoke-Aws s3 cp $jsBr $jsKey `
    --content-type 'application/javascript; charset=utf-8' --content-encoding 'br' `
    --cache-control $immutable --metadata-directive REPLACE
  Invoke-Aws s3 cp $wasmBr $wasmKey `
    --content-type 'application/wasm' --content-encoding 'br' `
    --cache-control $immutable --metadata-directive REPLACE
}

# 4. Лицензия OpenCV (не обязательна для работы, но хорошая практика).
$license = Join-Path $opencvDir 'LICENSE'
if (Test-Path $license) {
  $licKey = if ($prefix) { "$target/common/vendor/opencv/4.10.0-slim-2/LICENSE" } else { "$target/common/vendor/opencv/4.10.0-slim-2/LICENSE" }
  Invoke-Aws s3 cp $license $licKey --content-type 'text/plain; charset=utf-8' --cache-control 'public, max-age=86400' --metadata-directive REPLACE
}

# 5. Draco-декодер: immutable-кэш на год (версия в пути).
foreach ($name in @('draco_decoder.js', 'draco_wasm_wrapper.js', 'draco_decoder.wasm')) {
  $file = Join-Path $dracoDir $name
  if (-not (Test-Path $file)) { continue }
  $key = if ($prefix) { "$target/common/vendor/draco/1.5.6/$name" } else { "$target/common/vendor/draco/1.5.6/$name" }
  $ct = if ($name.EndsWith('.wasm')) { 'application/wasm' } else { 'application/javascript; charset=utf-8' }
  Invoke-Aws s3 cp $file $key --content-type $ct --cache-control $immutable --metadata-directive REPLACE
}
$dracoLicense = Join-Path $dracoDir 'LICENSE'
if (Test-Path $dracoLicense) {
  $key = if ($prefix) { "$target/common/vendor/draco/1.5.6/LICENSE" } else { "$target/common/vendor/draco/1.5.6/LICENSE" }
  Invoke-Aws s3 cp $dracoLicense $key --content-type 'text/plain; charset=utf-8' --cache-control 'public, max-age=86400' --metadata-directive REPLACE
}

Write-Host "Deployed to $target"
Write-Host "Проверьте: curl -sI -H 'Accept-Encoding: br' https://<ваш-домен>/common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm"
