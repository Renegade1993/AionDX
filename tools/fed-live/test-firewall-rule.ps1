<#
  test-firewall-rule.ps1 - add-firewall-rule.ps1 against a firewall that exists only in this script's memory. Creates no rule.
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\fed-live\test-firewall-rule.ps1
  Functions win over cmdlets of the same name, so every firewall, network and Start-Process call below is a stand-in.
#>
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'add-firewall-rule.ps1'
$dir = Join-Path ([IO.Path]::GetTempPath()) ('aiondx fw test ' + $PID)
$core = Join-Path $dir 'resources\bundled-aioncore\win32-x64\aioncore.exe'
New-Item -ItemType Directory -Force (Split-Path $core) | Out-Null; Set-Content $core 'x'
$other = Join-Path $dir 'aioncore.exe'; Set-Content $other 'x'

$global:T = $null
function Reset-World {
  $global:T = @{ rules = @(); said = @(); answers = @(); uac = $true; elevations = 0; broken = $null; category = 'Private'; blockRules = @(); fwOn = 'True'
    cards = @(@{ i = 1; hw = $true; up = 'Up' }, @{ i = 2; hw = $false; up = 'Up' }, @{ i = 3; hw = $true; up = 'Disconnected' })
    ips = @(@{ ip = '192.168.51.194'; n = 24; i = 1; a = 'Ethernet' }, @{ ip = '10.8.0.2'; n = 8; i = 2; a = 'Some VPN' }); routes = @(1, 2, 3) }
}
function New-Fake($h) { $r = [pscustomobject]@{ Name = [guid]::NewGuid().ToString(); DisplayName = 'AionDX federation'; Enabled = 'True'; Direction = 'Inbound'; Action = 'Allow'; Profile = 'Private'; Protocol = 'TCP'; LocalPort = '47840'; RemoteAddress = '192.168.51.0/255.255.255.0'; Program = $core }
  foreach ($k in $h.Keys) { $r.$k = $h[$k] }; $r }
function Get-NetFirewallRule { [CmdletBinding()] param($DisplayName, $AssociatedNetFirewallApplicationFilter)
  if ($AssociatedNetFirewallApplicationFilter) { return $AssociatedNetFirewallApplicationFilter }
  if ($global:T.broken -eq 'read') { throw 'Access is denied.' }
  if ($global:T.rules.Count) { return $global:T.rules }
  $e = New-Object Management.Automation.ErrorRecord (New-Object Exception 'none'), 'CmdletizationQuery_NotFound_DisplayName,Get-NetFirewallRule', 'ObjectNotFound', $null
  $PSCmdlet.ThrowTerminatingError($e) }
function New-NetFirewallRule { [CmdletBinding()] param($DisplayName, $Description, $Direction, $Action, $Profile, $Protocol, $LocalPort, $RemoteAddress, $Program)
  if ($global:T.broken -eq 'add') { throw 'refused' }
  if ($global:T.broken -eq 'silent') { return }
  $ra = $RemoteAddress; if ($global:T.broken -eq 'wide') { $ra = 'LocalSubnet' }
  $global:T.rules += New-Fake @{ DisplayName = $DisplayName; Direction = $Direction; Action = $Action; Profile = $Profile; Protocol = $Protocol; LocalPort = "$LocalPort"; RemoteAddress = ($ra -replace '/24$', '/255.255.255.0'); Program = $Program } }
function Remove-NetFirewallRule { [CmdletBinding()] param($Name) if ($global:T.broken -eq 'remove') { throw 'refused' }; $global:T.rules = @($global:T.rules | Where-Object { $_.Name -ne $Name }) }
function Get-NetFirewallPortFilter { param($AssociatedNetFirewallRule) $AssociatedNetFirewallRule }
function Get-NetFirewallAddressFilter { param($AssociatedNetFirewallRule) $AssociatedNetFirewallRule }
function Get-NetFirewallApplicationFilter { [CmdletBinding()] param($AssociatedNetFirewallRule, $Program) if ($Program) { $global:T.blockRules } else { $AssociatedNetFirewallRule } }
function Get-NetFirewallProfile { [CmdletBinding()] param($Name, $PolicyStore) [pscustomobject]@{ Enabled = $global:T.fwOn; AllowInboundRules = 'True' } }
function Get-NetAdapter { $global:T.cards | ForEach-Object { [pscustomobject]@{ ifIndex = $_.i; HardwareInterface = $_.hw; Status = $_.up } } }
function Get-NetRoute { [CmdletBinding()] param($DestinationPrefix) $global:T.routes | ForEach-Object { [pscustomobject]@{ InterfaceIndex = $_ } } }
function Get-NetIPAddress { param($AddressFamily) $global:T.ips | ForEach-Object { [pscustomobject]@{ IPAddress = $_.ip; PrefixLength = $_.n; InterfaceIndex = $_.i; InterfaceAlias = $_.a } } }
function Get-NetConnectionProfile { [CmdletBinding()] param($InterfaceIndex) [pscustomobject]@{ Name = 'Home'; NetworkCategory = $global:T.category } }
function Write-Host { param([Parameter(Position = 0)]$Object) $global:T.said += "$Object" }
function Read-Host { param($Prompt) $a = $global:T.answers; if (-not $a.Count) { if ($global:T.noKeyboard) { return }; return '' }; $global:T.answers = @($a | Select-Object -Skip 1); $a[0] }
# The part with permission really runs, from the very command line the script made, against the same stand-ins.
function Start-Process { param($FilePath, $ArgumentList, $Verb, [switch]$Wait, [switch]$PassThru)
  $global:T.elevations++
  if (-not $global:T.uac) { throw 'The operation was canceled by the user.' }
  if ($Verb -ne 'RunAs' -or "$ArgumentList" -notmatch '-File "([^"]+)"(.*)$') { throw "bad command line: $ArgumentList" }
  $h = @{}; [regex]::Matches($Matches[2], '-(\w+) (?:"([^"]*)"|(\S+))') | ForEach-Object { $h[$_.Groups[1].Value] = $_.Groups[2].Value + $_.Groups[3].Value }
  & $script @h
  [pscustomobject]@{ ExitCode = $LASTEXITCODE } }

$env:AIONDX_FW_TEST = '1'   # the script asks although this test has no keyboard; every answer comes from Read-Host above
$fail = 0; $n = 0
function Check([string]$name, [bool]$ok) { $script:n++; if (-not $ok) { $script:fail++ }; [Console]::WriteLine($(if ($ok) { 'ok    ' } else { 'FAIL  ' }) + $name); if (-not $ok) { [Console]::WriteLine('      ' + ($global:T.said -join "`n      ")) } }
function Run([hashtable]$p) { if (-not $p.ContainsKey('Program') -and -not $p.ContainsKey('Remove')) { $p.Program = $dir }; & $script @p; $LASTEXITCODE }
function Said([string]$re) { ($global:T.said -join "`n") -match $re }

Reset-World; $c = Run @{ DryRun = $true }
Check 'dry run: shows the fields, asks for no permission, adds nothing' ($c -eq 0 -and $T.elevations -eq 0 -and $T.rules.Count -eq 0 -and (Said 'Only from\s+192\.168\.51\.0/24') -and (Said 'TCP 47840') -and (Said 'nothing was added'))
Reset-World; $T.answers = @('y'); $c = Run @{}
$r = $T.rules[0]
Check 'add: one rule, every field right, permission asked once, says it worked' ($c -eq 0 -and $T.rules.Count -eq 1 -and $T.elevations -eq 1 -and (Said 'It worked') -and $r.Direction -eq 'Inbound' -and $r.Action -eq 'Allow' -and $r.Profile -eq 'Private' -and $r.Protocol -eq 'TCP' -and $r.LocalPort -eq '47840' -and $r.RemoteAddress -eq '192.168.51.0/255.255.255.0' -and $r.Program -eq $core)
$T.said = @(); $c = Run @{}
Check 'again: it is there already, no second rule, no permission' ($c -eq 0 -and $T.rules.Count -eq 1 -and $T.elevations -eq 1 -and (Said 'already there'))
$T.answers = @('r'); $T.said = @(); $c = Run @{}
Check 'again, then R: the rule is gone' ($c -eq 0 -and $T.rules.Count -eq 0 -and (Said 'the rule is gone'))
Reset-World; $c = Run @{}
Check 'Enter instead of Y: nothing happens' ($c -eq 3 -and $T.rules.Count -eq 0 -and $T.elevations -eq 0)
foreach ($a in '', ' ', 'n', 'no', 'yy', 'yikes', 'maybe y', 'j', '1') { Reset-World; $T.answers = @($a); $c = Run @{}
  Check "the answer '$a' is not a yes" ($c -eq 3 -and $T.rules.Count -eq 0 -and $T.elevations -eq 0) }
foreach ($a in 'y', 'Y', 'yes', ' y ') { Reset-World; $T.answers = @($a); $c = Run @{}
  Check "the answer '$a' is a yes" ($c -eq 0 -and $T.rules.Count -eq 1) }
# A dry run, with every answer a yes (or R), from every starting point: never the part with permission, never a change
foreach ($w in @{ n = 'no rule' }, @{ n = 'the right rule'; r = @{} }, @{ n = 'a wrong rule'; r = @{ RemoteAddress = 'Any' } }) { foreach ($rm in $false, $true) { foreach ($a in 'y', 'r') {
  Reset-World; if ($w.r) { $T.rules = @(New-Fake $w.r) }; $was = ($T.rules | ForEach-Object { $_.Name + $_.RemoteAddress }) -join ""; $T.answers = @($a, $a, $a)
  $p = @{ DryRun = $true }; if ($rm) { $p.Remove = $true }; $c = Run $p
  Check "dry run, $($w.n), remove=$rm, answers '$a': no permission, no change" ($c -eq 0 -and $T.elevations -eq 0 -and (($T.rules | ForEach-Object { $_.Name + $_.RemoteAddress }) -join "") -eq $was) } } }
Reset-World; & $script -Elevated add -Program $core -Subnet '192.168.51.0/24' -DryRun
Check 'the part with permission itself refuses a dry run' ($LASTEXITCODE -eq 2 -and $T.rules.Count -eq 0)
Reset-World; $T.noKeyboard = $true; $c = Run @{}
Check 'no answer at all is not a yes' ($c -eq 3 -and $T.rules.Count -eq 0 -and $T.elevations -eq 0)
Reset-World; $T.noKeyboard = $true; $T.rules = @(New-Fake @{}); $c = Run @{ Remove = $true }
Check 'no answer at all: -Remove leaves the rule' ($c -eq 3 -and $T.rules.Count -eq 1 -and $T.elevations -eq 0)
Reset-World; $T.answers = @('y'); $T.uac = $false; $c = Run @{}
Check 'no to Windows: says nothing changed' ($c -eq 3 -and $T.rules.Count -eq 0 -and (Said 'did not get permission') -and -not (Said 'It worked'))
foreach ($b in 'add', 'silent', 'wide') { Reset-World; $T.answers = @('y'); $T.broken = $b; $c = Run @{}
  Check "Windows goes wrong ($b): says it did NOT work" ($c -eq 1 -and (Said 'did NOT work') -and -not (Said 'It worked')) }
Reset-World; $T.broken = 'read'; $c = Run @{}
Check 'rules that cannot be read are not taken for "none"' ($c -eq 2 -and (Said 'could not be read') -and $T.elevations -eq 0)
foreach ($w in @{ RemoteAddress = 'LocalSubnet' }, @{ Program = $other }, @{ Enabled = 'False' }, @{ Profile = 'Any' }, @{ LocalPort = '47820' }, @{ Action = 'Block' }, @{ RemoteAddress = @('192.168.51.0/255.255.255.0', '10.0.0.0/255.0.0.0') }) {
  Reset-World; $T.rules = @(New-Fake $w); $T.answers = @('y'); $c = Run @{}
  Check "a wrong rule ($($w.Keys) $($w.Values)): named, and replaced by one right rule" ($c -eq 0 -and $T.rules.Count -eq 1 -and (Said 'not the right one') -and (Said "should be '") -and $T.rules[0].Program -eq $core -and $T.rules[0].RemoteAddress -eq '192.168.51.0/255.255.255.0' -and $T.rules[0].Enabled -eq 'True') }
Reset-World; $T.rules = @((New-Fake @{}), (New-Fake @{})); $T.answers = @('y'); $c = Run @{}
Check 'two rules of this name become one' ($c -eq 0 -and $T.rules.Count -eq 1 -and (Said 'there are 2 rules'))
Reset-World; $T.category = 'Public'; $c = Run @{}
Check 'a Public network: stops, says where to change it' ($c -eq 2 -and $T.elevations -eq 0 -and (Said "as 'Public'"))
Reset-World; $T.ips = @($T.ips | Where-Object { $_.i -eq 2 }); $c = Run @{}
Check 'only a VPN: it is never taken for the home network' ($c -eq 2 -and (Said 'No home network'))
Reset-World; $T.cards += @{ i = 4; hw = $true; up = 'Up' }; $T.routes += 4; $T.ips += @{ ip = '10.20.30.5'; n = 24; i = 4; a = 'Wi-Fi' }; $c = Run @{}
Check 'two home networks: asks which' ($c -eq 2 -and (Said 'more than one'))
$T.said = @(); $c = Run @{ Address = '10.20.30.5'; DryRun = $true }
Check '-Address picks one' ($c -eq 0 -and (Said 'Only from\s+10\.20\.30\.0/24'))
Reset-World; $T.ips[0].n = 16; $c = Run @{ DryRun = $true }
Check 'a /16 network: the rule stays a /24 and says so' ($c -eq 0 -and (Said 'Only from\s+192\.168\.51\.0/24') -and (Said 'must also start with 192\.168\.51'))
Reset-World; $T.ips[0].n = 26; $c = Run @{ DryRun = $true }
Check 'a /26 network: the rule is no wider than it' ($c -eq 0 -and (Said 'Only from\s+192\.168\.51\.192/26'))
Reset-World; $T.fwOn = 'False'; $T.blockRules = @(New-Fake @{ DisplayName = 'aioncore.exe'; Action = 'Block' }); $c = Run @{ DryRun = $true }
Check 'notes: the firewall is off, and a blocking rule wins' ($c -eq 0 -and (Said 'is off for Private') -and (Said 'blocking wins'))
Reset-World; $c = Run @{ Program = "$env:SystemRoot\System32\cmd.exe" }
Check 'another program than aioncore.exe is refused' ($c -eq 2 -and (Said 'not AionDX'))
foreach ($bad in 'LocalSubnet', 'Any', '192.168.0.0/16', '0.0.0.0/0', '26.0.0.0/24') { Reset-World; & $script -Elevated add -Program $core -Subnet $bad
  Check "the part with permission refuses $bad" ($LASTEXITCODE -eq 1 -and $T.rules.Count -eq 0) }
Reset-World; $c = Run @{ Remove = $true }
Check '-Remove with no rule: nothing to do' ($c -eq 0 -and $T.elevations -eq 0)
Reset-World; $T.rules = @(New-Fake @{}); $c = Run @{ Remove = $true; DryRun = $true }
Check '-Remove -DryRun leaves it' ($c -eq 0 -and $T.rules.Count -eq 1 -and $T.elevations -eq 0)
Reset-World; $T.rules = @(New-Fake @{}); $T.answers = @('y'); $T.broken = 'remove'; $c = Run @{ Remove = $true }
Check '-Remove that fails says so' ($c -eq 1 -and (Said 'still there'))

Remove-Item -LiteralPath $dir -Recurse -Force
$env:AIONDX_FW_TEST = $null
[Console]::WriteLine("$($n - $fail)/$n")
exit [int]($fail -gt 0)
