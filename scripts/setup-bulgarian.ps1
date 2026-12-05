$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$venv = Join-Path $repoRoot 'artifacts\bulgarian-venv'
$python = Join-Path $venv 'Scripts\python.exe'
$models = Join-Path $repoRoot 'artifacts\bulgarian-model-files'
$release = 'https://huggingface.co/monydochev/bgmtts/resolve/73524e0d038183ffaa42dafb7c8c803437c924a5'
$version = '0.3.1'
$wheelHash = '3fcad327f0a70e48942454c45cee8cafe6035aa125abf95b2e358af523bcc8eb'
$modelHashes = [ordered]@{
    'text.int8.onnx' = '86FDBB36CBC359360F94DD4B9CA253F064C7195B630457D1764CE3F530CE9A37'
    'decoder.int8.onnx' = 'F2E99B82DD11496A70B982754D73AF21E28F004E68944D6D816755DB58ED4169'
    'stress_small.onnx' = '608529DF8A9050BB18E2C2BA586B0D5BC7AA095AD91CF0C470B20D3CFEF6F5C8'
    'LICENSE' = '6BAA8D18EDF5DDCADCA20E23A80DAAF4D262B97AE58105029AFE7DED60AD953B'
}

if (-not (Test-Path -LiteralPath $python)) {
    $kokoroPython = Join-Path $repoRoot 'artifacts\coqui-venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $kokoroPython) {
        & $kokoroPython -m venv $venv
    } else {
        & py -3.10 -m venv $venv
    }
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Bulgarian voice environment. Install Python 3.10 and try again.' }
}

$installed = & $python -c "from importlib.metadata import distributions; print(next((p.version for p in distributions() if p.metadata['Name'] == 'bgmtts'), ''))"
if ($LASTEXITCODE -ne 0) { throw 'Could not check the Bulgarian speech environment.' }
if ($installed -ne $version) {
    & $python -m pip install --disable-pip-version-check "bgmtts @ $release/bgmtts-$version-py3-none-any.whl#sha256=$wheelHash"
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the Bulgarian speech engine.' }
}

New-Item -ItemType Directory -Force -Path $models | Out-Null
foreach ($file in $modelHashes.Keys) {
    $target = Join-Path $models $file
    if ((Test-Path -LiteralPath $target -PathType Leaf) -and
        (Get-FileHash -LiteralPath $target).Hash -eq $modelHashes[$file]) { continue }
    Write-Output "Downloading $file"
    $download = "$target.partial"
    Invoke-WebRequest -UseBasicParsing -Uri "$release/$file" -OutFile $download
    if ((Get-FileHash -LiteralPath $download).Hash -ne $modelHashes[$file]) {
        Remove-Item -LiteralPath $download
        throw "The download for $file did not match the published model revision. Run setup again to retry."
    }
    Move-Item -LiteralPath $download -Destination $target -Force
}

& $python (Join-Path $PSScriptRoot 'bulgarian-worker.py') --check $models
if ($LASTEXITCODE -ne 0) { throw 'The downloaded Bulgarian voices failed the local synthesis check.' }
Write-Output 'Bulgarian voices are ready. Restart Voice Companion to use them.'
