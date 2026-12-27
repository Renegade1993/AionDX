<#
Tests tools\core-patches.ps1: this checkout's own core-order.txt names every core patch, the order is the file's and not the names',
and a list that doesn't fit the folders stops the build.
Run: powershell -NoProfile -ExecutionPolicy Bypass -File tools\test-core-patches.ps1   (exit 0 when all pass)
Deletes its temp folder at the end.
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'core-patches.ps1')
$fails = 0
function Check([string]$name, [bool]$ok, [string]$detail) {
  if ($ok) { Write-Output "PASS  $name" } else { $script:fails++; Write-Output "FAIL  $name   [$detail]" }
}
$t = Join-Path $env:TEMP ('aiondx-coreorder-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
function Set-Order([string[]]$lines) { [IO.File]::WriteAllText((Join-Path $t 'core-order.txt'), ($lines -join "`r`n")) }
function Get-Refusal { try { $null = Get-CorePatches $t; '(none)' } catch { $_.Exception.Message } }

$own = Join-Path (Split-Path $PSScriptRoot -Parent) 'patches'
$real = @()
try { $real = @(Get-CorePatches $own); $said = '' } catch { $said = $_.Exception.Message }
Check 'every core patch of this checkout is in core-order.txt' ($real.Count -gt 0) $said
$build = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-aioncore.ps1'))
Check 'the build takes its core patches from there' ($build.Contains('$list = @(Get-CorePatches ')) 'no call of Get-CorePatches'

try {
  $a = 'core-0001-first/0001-first.patch'; $b = 'core-0002-second/0001-second.patch'; $c = 'core-0001-first/0002-more.patch'
  foreach ($p in $a, $b, $c) {
    $f = Join-Path $t $p
    New-Item -ItemType Directory -Force (Split-Path $f) | Out-Null
    [IO.File]::WriteAllText($f, $p)
  }
  [IO.File]::WriteAllText((Join-Path $t 'core-0001-first\PATCH.md'), 'notes')
  New-Item -ItemType Directory -Force (Join-Path $t 'engine-0001-other') | Out-Null
  [IO.File]::WriteAllText((Join-Path $t 'engine-0001-other\0001-other.patch'), 'engine')

  Check 'without the list the build stops' ((Get-Refusal) -like '*is missing*core-order.txt') (Get-Refusal)
  Set-Order '# a comment', $a, '', $b, $c
  $got = @(Get-CorePatches $t | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join ' '
  Check 'the order is the list''s, not the names''' ($got -eq "$a $b $c") $got
  Set-Order $a, $b
  Check 'a patch the list forgets is named' ((Get-Refusal) -like "*doesn't name these patches: $c") (Get-Refusal)
  Set-Order $a, $b, $c, 'core-0003-third/0001-third.patch'
  Check 'a patch that isn''t there is named' ((Get-Refusal) -like "*aren't there: core-0003-third/0001-third.patch") (Get-Refusal)
  Set-Order $a, $b, $c, $b
  Check 'a patch named twice is refused' ((Get-Refusal) -like "*twice: $b") (Get-Refusal)
  Set-Order $a, $b, $c, '../0001-first.patch'
  Check 'a line that names no core patch is refused' ((Get-Refusal) -like '*name no core patch: ../0001-first.patch') (Get-Refusal)

  # what a core's record says it was built from, against the folders
  function Get-Said($core, $engine) { @(Get-CoreMismatch ([pscustomobject]@{ patches = $core; engine = $(if ($engine) { [pscustomobject]@{ patches = $engine } } else { $null }) }) $t) -join '; ' }
  $both = @('core-0002-second', 'core-0001-first'); $own = @('engine-0001-other')
  Check 'a core with the same patches fits' ((Get-Said $both $own) -eq '') (Get-Said $both $own)
  Check 'a core without one of them doesn''t' ((Get-Said @('core-0001-first') $own) -eq 'the core was built without core-0002-second') (Get-Said @('core-0001-first') $own)
  Check 'a core with one more doesn''t' ((Get-Said ($both + 'core-0003-third') $own) -like 'the core was built with core-0003-third,*') (Get-Said ($both + 'core-0003-third') $own)
  Check 'a core without the engine''s patch doesn''t' ((Get-Said $both $null) -eq 'the engine was built without engine-0001-other') (Get-Said $both $null)
  Check 'a record that names no patches doesn''t fit' ((Get-Said $null $null) -like 'the core was built without core-0001-first, core-0002-second*') (Get-Said $null $null)
} finally { if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force } }
if ($fails) { Write-Output "$fails failed"; exit 1 }
Write-Output 'all pass'
