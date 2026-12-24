<#
  add-firewall-rule.ps1 - one Windows Firewall rule, so that AionDX on the other PC at home can reach this one.
  Started by add-firewall-rule.cmd. The person at the PC runs it; no other script here does.

  It shows the rule, asks, lets Windows ask for permission once, adds the rule, reads it back and says whether it worked.
  The rule: "AionDX federation", inbound, allow, TCP 47840, Private networks only, for one program (aioncore.exe), and only
  from the home network's own addresses (its /24). Not "LocalSubnet": a VPN adapter can count as Private too, and that
  word would let the VPN's network in as well.

  Exit code: 0 as asked (also: it was there already), 1 it did not work, 2 it could not start, 3 the user said no.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Program,   # aioncore.exe, or an AionDX folder. Default: the installed AionDX.
  [string]$Address,                            # this PC's address on the home network, when the script finds the wrong one
  [ValidateRange(1024, 65535)][int]$Port = 47840,
  [switch]$Remove,
  [switch]$DryRun,
  [ValidateSet('', 'add', 'remove')][string]$Elevated = '',   # internal: the part that runs with permission
  [string]$Subnet                                             # internal: what the first part found and showed
)
$ErrorActionPreference = 'Stop'
$RuleName = 'AionDX federation'
$CoreInApp = 'resources\bundled-aioncore\win32-x64\aioncore.exe'

function Say([string]$text = '') { Write-Host $text }
# True only for a typed answer that matches. With no keyboard Read-Host gives nothing at all, and to PowerShell "nothing -notmatch 'y'"
# is not true either: so every question here asks for the yes, never for the absence of a no.
function Confirm-Typed([string]$question, [string]$pattern) {
  if ([Console]::IsInputRedirected -and -not $env:AIONDX_FW_TEST) { return $false }
  [string]$answer = Read-Host $question
  return [bool]($answer -match $pattern)
}
function Stop-Here([string]$text, [int]$code = 2) { Say; Say $text; exit $code }

# Every rule of this name. "None" only when Windows says there is none: any other error stops the script.
function Get-OurRules {
  try { @(Get-NetFirewallRule -DisplayName $RuleName -ErrorAction Stop) }
  catch { if ($_.FullyQualifiedErrorId -notlike 'CmdletizationQuery_NotFound*') { throw } }
}

# 192.168.1.0/255.255.255.0 (how Windows gives it back) -> 192.168.1.0/24
function Format-Range([string]$range) {
  if ($range -notmatch '^([\d.]+)/(\d+\.\d+\.\d+\.\d+)$') { return $range }
  $ones = (($Matches[2] -split '\.' | ForEach-Object { [Convert]::ToString([int]$_, 2) }) -join '').Replace('0', '').Length
  return $Matches[1] + '/' + $ones
}

function Get-RuleFields($rule) {
  $p = Get-NetFirewallPortFilter -AssociatedNetFirewallRule $rule
  $a = Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule
  $app = Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule
  [ordered]@{
    'Switched on'   = "$($rule.Enabled)"
    'Direction'     = "$($rule.Direction)"
    'Action'        = "$($rule.Action)"
    'Networks'      = "$($rule.Profile)"
    'Port'          = "$($p.Protocol) $(@($p.LocalPort) -join ',')"
    'Only from'     = (@($a.RemoteAddress) | ForEach-Object { Format-Range "$_" }) -join ','
    'Program'       = [Environment]::ExpandEnvironmentVariables("$($app.Program)")
  }
}
function Get-WantedFields {
  [ordered]@{ 'Switched on' = 'True'; 'Direction' = 'Inbound'; 'Action' = 'Allow'; 'Networks' = 'Private'; 'Port' = "TCP $Port"; 'Only from' = $Subnet; 'Program' = $Program }
}
# The fields that differ, in words. Nothing when the rule is exactly the wanted one.
function Get-Differences($rule) {
  $have = Get-RuleFields $rule; $want = Get-WantedFields
  foreach ($k in $want.Keys) { if ($have[$k] -ne $want[$k]) { "$k is '$($have[$k])', should be '$($want[$k])'" } }
}
function Show-Fields($fields) {
  Say ("  {0,-12} {1}" -f 'Name', $RuleName)
  foreach ($k in $fields.Keys) { Say ("  {0,-12} {1}" -f $k, $fields[$k]) }
}

# ---- the part that runs with permission. It checks what it was given again, and does that one thing.
if ($Elevated) {
  if ($DryRun) { Stop-Here 'A dry run changes nothing.' }
  try {
    if ($Elevated -eq 'add') {
      if ((Split-Path $Program -Leaf) -ne 'aioncore.exe' -or -not (Test-Path -LiteralPath $Program -PathType Leaf)) { throw "not an aioncore.exe: $Program" }
      if ($Subnet -notmatch '^(10|172|192)\.\d+\.\d+\.\d+/(2[4-9]|30)$') { throw "not a home network range: $Subnet" }
    }
    # Replacing takes the old one away first, so there are never two.
    foreach ($r in @(Get-OurRules)) { Remove-NetFirewallRule -Name $r.Name -ErrorAction Stop }
    if ($Elevated -eq 'add') {
      New-NetFirewallRule -DisplayName $RuleName -Description 'AionDX on your other PC may reach AionDX on this one, from the home network only.' `
        -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalPort $Port -RemoteAddress $Subnet -Program $Program -ErrorAction Stop | Out-Null
    }
    exit 0
  } catch {
    Say ('Windows refused: ' + $_.Exception.Message)
    $null = Read-Host 'Press Enter to close this window'
    exit 1
  }
}

# ---- the part the user sees
# Runs the part above with permission: 0 it ran, 1 it failed, 3 the user said no to Windows.
function Invoke-WithPermission([string]$what) {
  if ($DryRun) { throw 'a dry run never asks for permission' }
  $line = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Elevated $what -Port $Port"
  if ($what -eq 'add') { $line += " -Program `"$Program`" -Subnet $Subnet" }
  Say 'Windows now asks for permission.'
  try { $p = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $line -Verb RunAs -Wait -PassThru }
  catch { return 3 }
  if ($p.ExitCode -eq 0) { return 0 }
  return 1
}
function Remove-OurRule {
  $code = Invoke-WithPermission 'remove'
  $left = @(Get-OurRules).Count
  if ($left -eq 0) { Say; Say 'It worked: the rule is gone.'; exit 0 }
  if ($code -eq 3) { Stop-Here 'Windows did not get permission, so nothing changed. The rule is still there.' 3 }
  Stop-Here 'It did NOT work: the rule is still there.' 1
}

Say 'AionDX federation: the Windows Firewall rule on this PC'
if ($DryRun) { Say '(dry run: nothing is changed)' }
Say
try { $rules = @(Get-OurRules) } catch { Stop-Here ('The firewall rules could not be read, so nothing was changed: ' + $_.Exception.Message) }

if ($Remove) {
  if (-not $rules.Count) { Stop-Here "There is no rule named `"$RuleName`" on this PC. Nothing to remove." 0 }
  foreach ($r in $rules) { Say 'This rule will be removed:'; Show-Fields (Get-RuleFields $r); Say }
  if ($DryRun) { Stop-Here 'Dry run: nothing was removed.' 0 }
  if (-not (Confirm-Typed 'Type Y and press Enter to remove it' '^\s*y(es)?\s*$')) { Stop-Here 'Nothing was changed.' 3 }
  Remove-OurRule
}

# The program
if ($Program) {
  if (Test-Path -LiteralPath $Program -PathType Container) { $Program = Join-Path $Program $CoreInApp }
} else {
  $Program = @($env:LOCALAPPDATA, $env:ProgramFiles) | Where-Object { $_ } |
    ForEach-Object { Join-Path $_ "Programs\AionDX\$CoreInApp"; Join-Path $_ "AionDX\$CoreInApp" } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
  if (-not $Program) { Stop-Here 'AionDX is not installed in its usual place on this PC. Drop the AionDX folder you use onto add-firewall-rule.cmd.' }
}
if (-not (Test-Path -LiteralPath $Program -PathType Leaf) -or (Split-Path $Program -Leaf) -ne 'aioncore.exe') { Stop-Here "This is not AionDX's aioncore.exe: $Program" }
$Program = (Get-Item -LiteralPath $Program).FullName

# The home network: a real network card (not a VPN's or a virtual one) with a home address and a way to the internet.
$cards = @(Get-NetAdapter | Where-Object { $_.HardwareInterface -and "$($_.Status)" -eq 'Up' } | ForEach-Object { $_.ifIndex })
$routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue)
$found = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $ip = $_
    if ($Address) { return $ip.IPAddress -eq $Address }
    $cards -contains $ip.InterfaceIndex -and @($routes | Where-Object { $_.InterfaceIndex -eq $ip.InterfaceIndex }).Count
  } | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' })
if (-not $found.Count) {
  if ($Address) { Stop-Here "$Address is not a home network address of this PC." }
  Stop-Here 'No home network was found on this PC. Connect it, or name its address: add-firewall-rule.cmd -Address 192.168.x.y'
}
if ($found.Count -gt 1) {
  Stop-Here ("This PC has more than one home network address: " + (($found | ForEach-Object { "$($_.IPAddress) ($($_.InterfaceAlias))" }) -join ', ') +
    ".`nName the one the other PC is on: add-firewall-rule.cmd -Address " + $found[0].IPAddress)
}
$net = $found[0]
# Its /24, or the network itself when that is smaller.
$bits = [Math]::Min(30, [Math]::Max(24, [int]$net.PrefixLength))
$o = $net.IPAddress -split '\.' | ForEach-Object { [int]$_ }
$size = [int][Math]::Pow(2, 32 - $bits)
$Subnet = '{0}.{1}.{2}.{3}/{4}' -f $o[0], $o[1], $o[2], ($o[3] - $o[3] % $size), $bits

$profileOfNet = Get-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1
Say "Home network: $($profileOfNet.Name), on $($net.InterfaceAlias). This PC is $($net.IPAddress) there."
if ([int]$net.PrefixLength -lt 24) { Say "Your network is larger than the rule: the other PC's address must also start with $($o[0]).$($o[1]).$($o[2])." }
if ("$($profileOfNet.NetworkCategory)" -ne 'Private') {
  Stop-Here ("Windows has this network as '$($profileOfNet.NetworkCategory)', and the rule only works on a Private one. Nothing was changed.`n" +
    'If this is your home network: Settings > Network & internet > the connection > Private network. Then start this again.')
}
Say

$same = @($rules | Where-Object { -not @(Get-Differences $_).Count })
if ($rules.Count -eq 1 -and $same.Count -eq 1) {
  Say 'The rule is already there, and it is right:'
} else {
  if ($rules.Count) {
    Say "There is already a rule of this name on this PC, but it is not the right one:"
    foreach ($r in $rules) { foreach ($d in @(Get-Differences $r)) { Say "  $d" } }
    if ($rules.Count -gt 1) { Say "  there are $($rules.Count) rules of this name, and there should be one" }
    Say
    Say 'It will be replaced by this one:'
  } else { Say 'This rule will be added:' }
}
Show-Fields (Get-WantedFields)
Say
Say "In words: PCs whose address is in $Subnet may reach AionDX on this PC, on port $Port. Nothing else changes."

# Things that change what the rule does
$fw = Get-NetFirewallProfile -Name Private -PolicyStore ActiveStore -ErrorAction SilentlyContinue
if ("$($fw.Enabled)" -eq 'False') { Say 'Note: Windows Firewall is off for Private networks on this PC, so nothing is being kept out now. The rule counts once it is on.' }
if ("$($fw.AllowInboundRules)" -eq 'False') { Say 'Note: Windows is set to block ALL incoming connections, so the rule will not help until that is switched off.' }
$block = @(Get-NetFirewallApplicationFilter -Program $Program -ErrorAction SilentlyContinue | ForEach-Object { Get-NetFirewallRule -AssociatedNetFirewallApplicationFilter $_ } |
  Where-Object { "$($_.Action)" -eq 'Block' -and "$($_.Enabled)" -eq 'True' -and "$($_.Direction)" -eq 'Inbound' })
if ($block.Count) {
  Say "Note: Windows also has $($block.Count) rule(s) that BLOCK this program ($((@($block | ForEach-Object { $_.DisplayName } | Select-Object -Unique)) -join ', ')), and blocking wins."
  Say '      Windows makes these when its "allow access?" question was cancelled. Remove them in Windows Defender Firewall > Inbound Rules.'
}
Say

if ($rules.Count -eq 1 -and $same.Count -eq 1) {
  if ($DryRun) { Stop-Here 'Dry run: nothing to do.' 0 }
  if (Confirm-Typed 'Nothing to do. Press Enter to close, or type R to remove the rule' '^\s*r\s*$') { Remove-OurRule }
  exit 0
}
if ($DryRun) { Stop-Here 'Dry run: nothing was added.' 0 }
if (-not (Confirm-Typed 'Type Y and press Enter to go on' '^\s*y(es)?\s*$')) { Stop-Here 'Nothing was changed.' 3 }
$code = Invoke-WithPermission 'add'

# Read back what Windows has now, whatever the other part said
$now = @(Get-OurRules)
if ($now.Count -eq 1 -and -not @(Get-Differences $now[0]).Count) {
  Say; Say 'It worked. Windows has the rule, exactly as shown above.'
  if ($block.Count) { Say 'But the blocking rule(s) named above still win. Remove those too.' }
  Say 'To take it away again: start this once more and type R.'
  exit 0
}
if ($code -eq 3) { Stop-Here 'Windows did not get permission, so nothing changed.' 3 }
if (-not $now.Count) { Stop-Here 'It did NOT work: Windows has no such rule.' 1 }
Say; Say 'It did NOT work as it should. What Windows has now:'
foreach ($r in $now) { foreach ($d in @(Get-Differences $r)) { Say "  $d" } }
if ($now.Count -gt 1) { Say "  $($now.Count) rules of this name" }
exit 1
