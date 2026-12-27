# The order of AionCore's patches, for tools\build-aioncore.ps1, tools\build-release.ps1 and the test. Load it with:  . tools\core-patches.ps1
# patches\core-order.txt names every patch file of patches\core-*, one per line, in the order they are applied. The numbers of the folders
# don't give that order: a patch with a low number can stand on a later one.

# The patch files in their order. Throws unless the list and the folders name exactly the same files.
function Get-CorePatches([string]$patches) {
  $orderFile = Join-Path $patches 'core-order.txt'
  if (-not (Test-Path -LiteralPath $orderFile -PathType Leaf)) { throw "the order of the core patches is missing: $orderFile" }
  $listed = @(Get-Content -LiteralPath $orderFile -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') })
  $odd = @($listed | Where-Object { $_ -notmatch '^core-\d{4}-[a-z0-9-]+/\d{4}-[a-z0-9-]+\.patch$' })
  if ($odd) { throw "core-order.txt has lines that name no core patch: $($odd -join ', ')" }
  $twice = @($listed | Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name })
  if ($twice) { throw "core-order.txt names these patches twice: $($twice -join ', ')" }
  $folders = @(Get-ChildItem -LiteralPath $patches -Directory -Filter 'core-*')
  $there = @($folders | ForEach-Object { $folder = $_.Name; Get-ChildItem -LiteralPath $_.FullName -File -Filter '*.patch' | ForEach-Object { "$folder/$($_.Name)" } })
  $missing = @($listed | Where-Object { $there -notcontains $_ })
  if ($missing) { throw "core-order.txt names patches that aren't there: $($missing -join ', ')" }
  $forgotten = @($there | Where-Object { $listed -notcontains $_ })
  if ($forgotten) { throw "core-order.txt doesn't name these patches: $($forgotten -join ', ')" }
  $listed | ForEach-Object { Get-Item -LiteralPath (Join-Path $patches $_) }
}

# How a core build's record (vendor\aioncore\aioncore.json) differs from this checkout's patches for AionCore and its engine; nothing if it doesn't.
# The page counts on what those patches do: with a core that lacks one, it can offer something that core gets wrong.
function Get-CoreMismatch($record, [string]$patches) {
  $engine = @(); if ($record.engine) { $engine = @($record.engine.patches) }
  foreach ($kind in @(@{ name = 'core'; has = @($record.patches) }, @{ name = 'engine'; has = $engine })) {
    $has = @($kind.has | Where-Object { $_ })
    $want = @(Get-ChildItem -LiteralPath $patches -Directory -Filter "$($kind.name)-*" | ForEach-Object { $_.Name })
    $lacks = @($want | Where-Object { $has -notcontains $_ }); $more = @($has | Where-Object { $want -notcontains $_ })
    if ($lacks) { "the $($kind.name) was built without $($lacks -join ', ')" }
    if ($more) { "the $($kind.name) was built with $($more -join ', '), which this checkout doesn't have" }
  }
}
