[CmdletBinding()]
param(
    [switch]$Force,
    [int]$WebPort = 8080
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$TemplatePath = Join-Path $RepoRoot ".env.docker.example"
$OutputPath = Join-Path $RepoRoot ".env.docker"

if (-not (Test-Path $TemplatePath)) {
    throw "Missing template file: $TemplatePath"
}

if ((Test-Path $OutputPath) -and -not $Force) {
    Write-Host "Preserving existing .env.docker (pass -Force to regenerate)."
    exit 0
}

function New-RandomHex {
    param([int]$ByteCount)
    $bytes = New-Object byte[] $ByteCount
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace "-", "").ToLowerInvariant()
}

$JwtSecret = New-RandomHex -ByteCount 48
$MongoRootPassword = New-RandomHex -ByteCount 24
$MongoAppPassword = New-RandomHex -ByteCount 24

$Content = Get-Content -Path $TemplatePath -Raw -Encoding UTF8
$Content = $Content -replace "WEB_PORT=8080", "WEB_PORT=$WebPort"
$Content = $Content -replace "CLIENT_URL=http://127\.0\.0\.1:8080", "CLIENT_URL=http://127.0.0.1:$WebPort"
$Content = $Content -replace "JWT_SECRET=CHANGE_ME_GENERATE_WITH_SETUP_SCRIPT_MINIMUM_64_HEX_CHARACTERS", "JWT_SECRET=$JwtSecret"
$Content = $Content -replace "MONGO_INITDB_ROOT_PASSWORD=CHANGE_ME_ROOT_PASSWORD", "MONGO_INITDB_ROOT_PASSWORD=$MongoRootPassword"
$Content = $Content -replace "MONGO_APP_PASSWORD=CHANGE_ME_APP_PASSWORD", "MONGO_APP_PASSWORD=$MongoAppPassword"
$Content = $Content -replace "MONGODB_URI=mongodb://infralens_app:CHANGE_ME_APP_PASSWORD@mongo:27017/infralens_prod\?authSource=infralens_prod", "MONGODB_URI=mongodb://infralens_app:$MongoAppPassword@mongo:27017/infralens_prod?authSource=infralens_prod"

# Normalize to LF to keep environment files consistent across Windows and Linux Docker Compose
$NormalizedContent = $Content -replace "`r`n", "`n"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($OutputPath, $NormalizedContent, $Utf8NoBom)

Write-Host "Generated .env.docker with fresh random credentials (secret values omitted)."
Write-Host "Configured host endpoint: http://127.0.0.1:$WebPort"
