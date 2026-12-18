param(
    [Parameter(Mandatory)]
    [string]$Source,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$sourceRoot = (Resolve-Path -LiteralPath $Source).Path
$desktop = Join-Path $sourceRoot 'packages/desktop'
$patch = Join-Path $PSScriptRoot 'rune/2.6.3.patch'

if (!(Test-Path -LiteralPath (Join-Path $desktop 'Cargo.lock') -PathType Leaf)) {
    throw '请指定解压后的 OpenCode 2.6.3 源码根目录。'
}

# Run against the supplied source tree even when it is an archive without a .git directory.
Push-Location -LiteralPath $sourceRoot
try {
    git apply --stat $patch
    if ($LASTEXITCODE -ne 0) { throw '无法读取 Rune 补丁。' }
    git apply --check $patch 2>$null
    if ($LASTEXITCODE -eq 0) {
        if ($CheckOnly) { return }
        git apply $patch
        if ($LASTEXITCODE -ne 0) { throw '无法应用 Rune 补丁。' }
    } else {
        git apply --reverse --check $patch
        if ($LASTEXITCODE -ne 0) { throw '需要干净的 2.6.3 源码，或已应用同一补丁的源码。' }
        if ($CheckOnly) { return }
    }
} finally {
    Pop-Location
}

$cargo = Get-Command cargo -ErrorAction SilentlyContinue
$cargoPath = if ($cargo) { $cargo.Source } else { Join-Path $HOME '.cargo/bin/cargo.exe' }
$previousBundle = $env:OPENCODE_RUNE_BUNDLE_I18N
Push-Location -LiteralPath $desktop
try {
    $env:OPENCODE_RUNE_BUNDLE_I18N = '1'
    & $cargoPath build --locked --profile dev-fast -p opencode-desktop
    if ($LASTEXITCODE -ne 0) { throw 'Rune 构建失败，请查看上方的 Cargo 日志。' }
    $bin = Join-Path $env:LOCALAPPDATA 'opencode-desktop-mod\bin\2.6.3'
    $exe = Join-Path $bin 'opencode-desktop.exe'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    $staged = Join-Path $bin "opencode-desktop-$([guid]::NewGuid()).tmp"
    try {
        Copy-Item -LiteralPath (Join-Path $desktop 'target/dev-fast/opencode-desktop.exe') -Destination $staged
        [System.IO.File]::Move($staged, $exe, $true)
    } finally {
        if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged }
    }
    Write-Output "构建完成：$exe"
} finally {
    $env:OPENCODE_RUNE_BUNDLE_I18N = $previousBundle
    Pop-Location
}
