# Registers the iCloud for Windows password helper as a native messaging host for
# Passbridge, under our own host name. Apple's registration is left untouched.
#   powershell -ExecutionPolicy Bypass -File install-windows.ps1 [-Remove] [-ExtId <id>]
param([switch]$Remove, [string]$ExtId = "")
$ErrorActionPreference = "Stop"
$HostName = "dev.passbridge.helper"
$Browsers = @("Google\Chrome", "Chromium", "BraveSoftware\Brave-Browser", "Microsoft\Edge", "Vivaldi")
$Dir = Join-Path $env:LOCALAPPDATA "Passbridge"
$OurManifest = Join-Path $Dir "$HostName.json"
# Allowed extension IDs: extension-ids.txt (developer + Web Store builds), plus -ExtId.
$Ids = @(Get-Content (Join-Path $PSScriptRoot "extension-ids.txt") -ErrorAction SilentlyContinue | Where-Object { $_ -match '^[a-p]{32}$' })
if (-not $Ids) { $Ids = @("nafclhgdbmcmhnmhkdmmcilioojcbpjm") }
if ($ExtId) { $Ids = @($ExtId) + $Ids }
$Origins = @($Ids | Select-Object -Unique | ForEach-Object { "chrome-extension://$_/" })

if ($Remove) {
  foreach ($b in $Browsers) { Remove-Item "HKCU:\Software\$b\NativeMessagingHosts\$HostName" -ErrorAction SilentlyContinue }
  Remove-Item $OurManifest -ErrorAction SilentlyContinue
  Write-Host "Removed $HostName."; exit 0
}

# Find Apple's manifest via the registry (iCloud for Windows registers it for Chrome/Edge).
$AppleManifest = $null
foreach ($root in "HKCU:", "HKLM:", "HKLM:\Software\WOW6432Node") {
  foreach ($b in "Google\Chrome", "Microsoft\Edge") {
    $k = if ($root -like "*WOW6432Node") { "$root\$b\NativeMessagingHosts\com.apple.passwordmanager" } else { "$root\Software\$b\NativeMessagingHosts\com.apple.passwordmanager" }
    if (Test-Path $k) { $v = (Get-Item $k).GetValue(""); if ($v -and (Test-Path $v)) { $AppleManifest = $v; break } }
  }
  if ($AppleManifest) { break }
}
if (-not $AppleManifest) { throw "iCloud for Windows password helper not found. Install iCloud for Windows and turn on Passwords." }

$m = Get-Content $AppleManifest -Raw | ConvertFrom-Json
$helper = $m.path
if (-not [System.IO.Path]::IsPathRooted($helper)) { $helper = Join-Path (Split-Path $AppleManifest) $helper }
Write-Host "Helper: $helper"

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
@{ name = $HostName; description = "Apple password manager helper (registered for Passbridge)"; path = $helper; type = "stdio";
   allowed_origins = $Origins } | ConvertTo-Json | Set-Content -Encoding UTF8 $OurManifest

foreach ($b in $Browsers) {
  $k = "HKCU:\Software\$b\NativeMessagingHosts\$HostName"
  New-Item -Path $k -Force | Out-Null
  Set-ItemProperty -Path $k -Name "(default)" -Value $OurManifest
}
Write-Host "Done. Reload the extension (chrome://extensions) and open its popup."
