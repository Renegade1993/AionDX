# test-build-aioncore.ps1 [-Script <build-aioncore.ps1>] : the two lines of the build script that ask a program for its version, run as they
# stand there, in Windows PowerShell with 'Stop' as in the build, against stand-in programs. Builds nothing, asks no real rustup.
param([string]$Script = (Join-Path $PSScriptRoot 'build-aioncore.ps1'))
$ErrorActionPreference = 'Stop'
$parsed = $null; $problems = $null
$tree = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$parsed, [ref]$problems)
$bad = 0; $count = 0
function Check([string]$what, [bool]$ok, [string]$got) { $script:count++; if (-not $ok) { $script:bad++ }; '{0}  {1}{2}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $what, $(if ($ok) { '' } else { "  got: $got" }) }

# the script's own functions; Say only remembers what it's given
foreach ($name in 'Ask', 'Get-VersionLine') {
  $tree.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true) | ForEach-Object { . ([scriptblock]::Create($_.Extent.Text)) }
}
function Say([string]$m) { $script:said = $m }
$lines = Get-Content -LiteralPath $Script
$first = @($lines | Where-Object { $_ -match "^\s*Say \('rustup: '" }); $last = @($lines | Where-Object { $_ -match '^\s*\$ver = ' })
Check 'the script parses, and each of the two lines is there once' ($problems.Count -eq 0 -and $first.Count -eq 1 -and $last.Count -eq 1) "$($problems.Count) $($first.Count) $($last.Count)"

$dir = Join-Path $env:TEMP ('aiondx-version-line-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $dir | Out-Null
try {
  $late = "@ping -n 2 127.0.0.1 >nul`r`n"
  $stands = [ordered]@{
    'a note on the error output comes first' = "@echo info: a note 1>&2`r`n$late@echo tool 1.2.3`r`n@echo second line"
    'the note comes last' = "@echo tool 1.2.3`r`n$late@echo info: a note 1>&2"
    'no note' = '@echo tool 1.2.3'
  }
  $i = 0
  foreach ($case in $stands.Keys) {
    $i++; $rustup = $exe = Join-Path $dir "tool$i.cmd"; Set-Content -LiteralPath $exe -Value $stands[$case] -Encoding ascii
    $said = $null; $got = try { . ([scriptblock]::Create($first[0])); $script:said } catch { "stopped: $_" }
    Check "rustup's version, ${case}" ($got -eq 'rustup: tool 1.2.3') $got
    $ver = $null; $got = try { . ([scriptblock]::Create($last[0])); $ver } catch { "stopped: $_" }
    Check "the core's version, ${case}" ($got -eq 'tool 1.2.3') $got
  }
  $exe = Join-Path $dir 'broken.cmd'; Set-Content -LiteralPath $exe -Value "@echo tool 1.2.3`r`n@exit /b 3" -Encoding ascii
  $got = try { . ([scriptblock]::Create($last[0])); "went on with $ver" } catch { "stopped: $_" }
  Check 'a core that ends with an error stops the build' ($got -like 'stopped: exit 3*') $got
} finally { Remove-Item -LiteralPath $dir -Recurse -Force }
"$($count - $bad) of $count passed"
exit [int]($bad -gt 0)
