<#
.SYNOPSIS
  Builds the POLY-ISE installer from this git clone.

.DESCRIPTION
  Run it from anywhere; it works on the clone it lives in (the folder above scripts\).
  It checks for Node.js 20+, installs packages with npm ci, runs the tests, then builds
  dist\POLY-ISE-Setup-<version>.exe. It never deletes or moves your project files.
  Language runtimes (Python, .NET, ...) are installed later by the app's Setup wizard.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\Build-PolyISE.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\Build-PolyISE.ps1 -Launch
#>
[CmdletBinding()]
param(
  [switch]$Launch   # run the installer when the build finishes
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot

function Write-Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }
function Write-Ok($msg) { Write-Host "  [OK] $msg" -ForegroundColor Green }

function Invoke-Npm {
  param([Parameter(Mandatory)][string[]]$Arguments)
  Write-Host "  > npm $($Arguments -join ' ')" -ForegroundColor DarkGray
  # npm is a .cmd file; run it through cmd to get a reliable exit code.
  & cmd.exe /c npm @Arguments
  if ($LASTEXITCODE -ne 0) { throw "npm $($Arguments -join ' ') failed (exit code $LASTEXITCODE)." }
}

if (-not (Test-Path (Join-Path $project 'package.json'))) { throw "package.json not found in $project." }
Push-Location $project
try {
  Write-Step 'Checking Node.js'
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 20 or newer is required. Install it (for example: winget install OpenJS.NodeJS.LTS), open a new PowerShell window, and rerun.'
  }
  $major = [int]((node --version).TrimStart('v').Split('.')[0])
  if ($major -lt 20) { throw "Node.js $major found; 20 or newer is required." }
  Write-Ok "Node $(node --version)"

  Write-Step 'Installing packages (npm ci)'
  Invoke-Npm -Arguments @('ci', '--no-audit', '--no-fund')

  Write-Step 'Running tests (npm test)'
  Invoke-Npm -Arguments @('test')

  Write-Step 'Building the installer (npm run dist)'
  Invoke-Npm -Arguments @('run', 'dist')

  $version = (Get-Content (Join-Path $project 'package.json') -Raw | ConvertFrom-Json).version
  $setup = Join-Path $project "dist\POLY-ISE-Setup-$version.exe"
  if (-not (Test-Path $setup)) { throw "Build finished but $setup was not found." }
  Write-Ok "Built $setup"
  Write-Host 'The installer is unsigned, so Windows SmartScreen may warn: More info > Run anyway.'
  if ($Launch) { Start-Process $setup }
}
finally {
  Pop-Location
}
