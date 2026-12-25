param(
  [Parameter(Mandatory=$true)][string]$Version
)
$ErrorActionPreference = 'Stop'
$apkPath = Join-Path $PSScriptRoot '..\update-site\shike.apk'
if (-not (Test-Path $apkPath)) { throw "APK not found: $apkPath" }

$blob = (git hash-object -w $apkPath).Trim()
$tree = (node -e "const {execSync}=require('child_process'); process.stdout.write(execSync('git mktree', {input: '100644 blob $blob\tshike.apk\n'}).toString().trim());").Trim()
$commit = (node -e "const {execSync}=require('child_process'); process.stdout.write(execSync('git commit-tree $tree', {input: 'release: v$Version shike.apk\n'}).toString().trim());").Trim()
git ls-tree -r $commit

$proxyArgs = @()
try {
  $p = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
  if ($p.ProxyEnable -eq 1 -and $p.ProxyServer) {
    $url = if ($p.ProxyServer -match '^https?://') { $p.ProxyServer } else { "http://$($p.ProxyServer)" }
    $proxyArgs = @('-c', "http.proxy=$url", '-c', "https.proxy=$url")
  }
} catch {}

& git @proxyArgs push -f origin "${commit}:refs/heads/apk-release"
Write-Output "PUBLISHED_APK_BRANCH=$commit"
