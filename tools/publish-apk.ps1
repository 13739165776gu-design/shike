param(
  [Parameter(Mandatory=$true)][string]$Version
)
$ErrorActionPreference = 'Stop'
$apkPath = Join-Path $PSScriptRoot '..\update-site\shike.apk'
if (-not (Test-Path $apkPath)) { throw "APK not found: $apkPath" }

$blob = (git hash-object -w $apkPath).Trim()
$tree = ("100644 blob $blob`tshike.apk" | git mktree).Trim()
$commit = ("release: v$Version shike.apk" | git commit-tree $tree).Trim()
git push -f origin "${commit}:refs/heads/apk-release"
Write-Output "PUBLISHED_APK_BRANCH=$commit"
