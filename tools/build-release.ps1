# build-release.ps1 - builds the all-in-one AionDX installer: the whole app, for a PC with no AionUi.
#
#   powershell -ExecutionPolicy Bypass -File "C:\AI Projects\AionDX\tools\build-release.ps1" -Version 0.1.0
#
# a request of September 26th, 2026.
#
# The app is AionUi 2.2.2's own release files (vendor\aionui-base, unpacked from AionUi's installer by
# tools\fetch-aionui-base.js; or an installed AionUi, if the PC has one) (Electron, locales,
# the bundled AionCore v0.2.2, the unpacked native modules), with:
#   resources\app.asar      built from the STOCK asar (checked by SHA-256): patches 0001, 0003, 0006, 0009 and
#                           0010 applied, packed with the stock header's unpack rules (tools\pack-asar.js)
#   resources\aiondx\       the per-user payload: bin (Loop tool, Antigravity sign-in wrapper, Claude
#                           launcher, all built from source here), skills, icons, release.json
#   AionDX.exe              Electron's own program file, renamed, with the AionDX icon and version strings (brand-exe.mjs). Electron and
#                           better-sqlite3 come from their publishers, in the versions tools\window-runtime.json names
#   LICENSE.AionUi.txt, LICENSE.AionCore.txt, NOTICE.AionDX.txt   Apache-2.0: the licences, and what changed
# AionUi's updater file (resources\app-update.yml) and uninstaller are left out: AionDX is not updated by
# AionUi's feed (the app also sets AionUi's own AIONUI_DISABLE_AUTO_UPDATE, patch 0009).
#
# Output, in dist\<version>\: AionDX-<version>-setup.exe (installer\aiondx.iss, Inno Setup 6, per-user),
# SHA256SUMS.txt, README.txt, release.json, build.log. The staged app stays in vendor\release\stage\AionDX
# until the next build, for tools\smoke-standalone.js. Research: ! LLM Files\Research\
# 2026-09-26_installer-and-breadcrumbs.md.
param(
  [string]$Version = '0.28.25',
  [string]$AionUiDir = 'C:\Program Files\AionUi',
  # Ship AionDX's own AionCore build (vendor\aioncore) in place of the stock binary. Off unless given: a patched
  # AionCore goes to another PC only after it has passed its tests here (September 26th).
  [switch]$AionDxCore,
  # A core built from other patches than this checkout's is refused, because the page counts on them. -OtherCore allows it, for tests only.
  [switch]$OtherCore,
  # Stop after the staged app and its privacy checks, before the installer is compiled (for tests on the staged app).
  [switch]$StageOnly,
  # The words asking for this installer. An installer is cut only when the owner asks for one (November 16th, 2026: "please do not
  # cut a new installer until I ask you to"); a stage-only build for tests needs none.
  [string]$AskedFor = '',
  # An installer whose renderer BUILD stamp is the same as the last released one is refused (0.28.3 shipped 0.28.2's stamp, November
  # 16th, 2026: agents read it to know which AionDX they run). -SameBuild allows it when the renderer did not change.
  [switch]$SameBuild
)
$ErrorActionPreference = 'Stop'
if (-not $StageOnly -and $AskedFor.Trim().Length -lt 3) {
  throw 'An installer is cut only when the owner asks for one. Pass -AskedFor "<their words asking for it>", or -StageOnly to stage the app for tests.'
}
if ($OtherCore -and -not $StageOnly) { throw '-OtherCore is for tests on a staged app only; an installer takes the core of this checkout' }
if ($Version -notmatch '^\d+(\.\d+){1,3}(-[0-9A-Za-z.]+)?$') { throw "-Version must look like 0.1.0 (got '$Version')" }
$root = Split-Path -Parent $PSScriptRoot   # the repo root (this script lives in tools\); was a hardcoded 'C:\AI Projects\AionDX' junction, which an untrusted-mount-point restriction now blocks for child processes
# The base: an installed AionUi, else the copy unpacked from its official installer (tools\fetch-aionui-base.js).
if (-not (Test-Path (Join-Path $AionUiDir 'AionUi.exe'))) { $AionUiDir = Join-Path $root 'vendor\aionui-base' }
$STOCK_SHA = '95b6352bca6400e2990781398a0644f185e5b1b9f42706125ddeee21e72c7d73'   # AionUi 2.2.2's app.asar
$EXE_SHA = '16360a60802c14b1842289362704b4c4731fe4db57fda3aad4346945c1dec6dc'     # AionUi 2.2.2's AionUi.exe, x64
$AIONUI_VER = '2.2.2'
$windowRuntime = Get-Content (Join-Path $PSScriptRoot 'window-runtime.json') -Raw | ConvertFrom-Json   # the only place that names Electron's version
$ELECTRON_VER = [string]$windowRuntime.electron.version
$CORE_SHA = '67eb02774bab3855b759ec9756c2e540cd17b64b850407fa4b8bad07fd8a0892'   # its bundled aioncore.exe v0.2.2
$ISCC = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
$Stock = Join-Path $AionUiDir 'resources\app.asar.stock'
if (-not (Test-Path $Stock)) { $Stock = Join-Path $AionUiDir 'resources\app.asar' }   # a fresh unpack has only the stock one
$Unpacked = Join-Path $AionUiDir 'resources\app.asar.unpacked'

$dist = Join-Path $root "dist\$Version"
$work = Join-Path $root 'vendor\release'
$stage = Join-Path $work 'stage\AionDX'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Force $dist | Out-Null
$logFile = Join-Path $dist 'build.log'
function Say([string]$m) {
  $line = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') + ' ' + $m
  Add-Content -Path $logFile -Value $line -Encoding utf8
  Write-Host $m
}
function Sha([string]$f) { (Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLowerInvariant() }
# Windows PowerShell 5.1 turns a native program's stderr lines into errors, which 'Stop' would end the
# script on (node's warnings, say); the exit code decides instead.
function Run([string]$exe, [string[]]$argv, [string]$what) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $exe @argv 2>&1 | ForEach-Object { Say "  $_" } } finally { $ErrorActionPreference = $old }
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
}
$utf8 = New-Object Text.UTF8Encoding $false

$built = (Get-Date).ToUniversalTime()
$rendererBuild = ([regex]::Match((Get-Content "$root\patches\0001-renderer-dx\aiondx-ui.js" -Raw), "var BUILD = '([^']+)'")).Groups[1].Value
if (-not $StageOnly -and -not $SameBuild) {
  $lastTag = (& git -C $root tag --list 'v*' --sort=-creatordate | Select-Object -First 1)
  if ($lastTag) {
    $before = ([regex]::Match(((& git -C $root show "${lastTag}:patches/0001-renderer-dx/aiondx-ui.js") -join "`n"), "var BUILD = '([^']+)'")).Groups[1].Value
    if ($before -and $before -eq $rendererBuild) {
      throw "The renderer's BUILD stamp ($rendererBuild) is the same as in $lastTag. Give this release its own (var BUILD in aiondx-ui.js, the date and a number), or pass -SameBuild when the renderer did not change."
    }
  }
}
$buildId = $built.ToString('yyyyMMdd.HHmm') + '-r' + $rendererBuild
$coreManifest = Get-Content (Join-Path $AionUiDir 'resources\bundled-aioncore\win32-x64\manifest.json') -Raw | ConvertFrom-Json
$aioncoreVer = [string]$coreManifest.version
if (-not $aioncoreVer) { $aioncoreVer = 'unknown' }
Say "AionDX $Version (standalone), build $buildId, renderer $rendererBuild, on AionUi $AIONUI_VER and AionCore $aioncoreVer"
Say "machine $env:COMPUTERNAME, user $env:USERNAME, node $(& $node --version), Inno $ISCC"

# 1. The base: AionUi 2.2.2's files as its installer put them here, checked where a hash is known.
if ((Sha (Join-Path $AionUiDir 'AionUi.exe')) -ne $EXE_SHA) { throw "$AionUiDir\AionUi.exe is not AionUi $AIONUI_VER's (sha256 mismatch)" }
if ((Sha $Stock) -ne $STOCK_SHA) { throw "$Stock is not AionUi $AIONUI_VER's stock app.asar (sha256 mismatch)" }
# Once AionDX Apply Update has put AionDX's own AionCore build on this PC, the stock binary is its .stock backup.
$coreLive = Join-Path $AionUiDir 'resources\bundled-aioncore\win32-x64\aioncore.exe'
$coreStockFile = if ((Sha $coreLive) -eq $CORE_SHA) { $coreLive } elseif ((Test-Path "$coreLive.stock") -and ((Sha "$coreLive.stock") -eq $CORE_SHA)) { "$coreLive.stock" } else { $null }
if (-not $coreStockFile) { throw "neither the bundled aioncore.exe nor its .stock backup is AionUi $AIONUI_VER's (sha256 mismatch)" }
Say "base ok: AionUi.exe $EXE_SHA, stock app.asar $STOCK_SHA, aioncore.exe $CORE_SHA"
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force "$work\stock", "$work\packed", $stage | Out-Null
Copy-Item $Stock "$work\stock\app.asar"
Copy-Item $Unpacked "$work\stock\app.asar.unpacked" -Recurse
$runtime = "$work\window-runtime"
Run $node @("$root\tools\fetch-window-runtime.js", $runtime) 'window runtime'

# 2. The app.asar: extract the stock one, patch it as tools\do_patch.ps1 does, pack with stock's unpack rules.
$ext = "$work\extracted"
Run "$root\vendor\node_modules\.bin\asar.cmd" @('extract', "$work\stock\app.asar", $ext) 'asar extract'
# better-sqlite3 (it opens an old AionUi database at start): the stock one runs only on AionUi's own Electron.
$sqliteRel = 'node_modules\better-sqlite3'
Remove-Item "$ext\$sqliteRel" -Recurse -Force
Copy-Item "$runtime\better-sqlite3" "$ext\$sqliteRel" -Recurse
$idx = Get-Content "$ext\out\renderer\index.html" -Raw
if ($idx -notmatch 'aiondx-ui\.js') {
  $idx = $idx -replace '(<script type="module" crossorigin src="\./assets/index-[^"]+\.js"></script>)', "`$1`r`n    <script src=`"./aiondx-ui.js`" defer></script>"
  Set-Content "$ext\out\renderer\index.html" $idx -NoNewline -Encoding utf8
}
# A name declared twice as a function silently replaces the first (2026-11-10: the Loop menu stopped opening): refused here.
Run $node @("$root\tools\check-page-script.js", "$root\patches\0001-renderer-dx\aiondx-ui.js", "$root\patches\0011-voice\aiondx-voice-ui.js", "$root\patches\0020-mobile-settings\aiondx-mobile-settings.js", "$root\patches\0022-federation-ui\aiondx-federation.js", "$root\patches\0022-federation-ui\aiondx-federation-team.js") 'page script check'
Copy-Item "$root\patches\0001-renderer-dx\aiondx-ui.js" "$ext\out\renderer\aiondx-ui.js" -Force
# the Changelog's pictures (Settings > About > Changelog; made by tools\dx-harness\changelog-shots.js), beside the page script
$clogSrc = "$root\patches\0001-renderer-dx\changelog"
if (Test-Path $clogSrc) {
  $clogDst = "$ext\out\renderer\aiondx-changelog"
  New-Item -ItemType Directory -Force $clogDst | Out-Null
  Copy-Item "$clogSrc\*.png" $clogDst -Force
  Say ("patch 0001: " + (Get-ChildItem $clogDst -Filter *.png).Count + " changelog pictures")
}
Say "patch 0001: aiondx-ui.js ($rendererBuild) and its script tag"
# Patch 0011: aiondx-voice.js (the provider-agnostic TTS/STT module, window.AionDxVoice) loads
# before aiondx-voice-ui.js (the composer's mic button, playback control and settings panel,
# window.__aionDxVoice built from it) - both deferred, so document order is execution order.
if ($idx -notmatch 'aiondx-voice\.js') {
  $idx = $idx -replace '(<script src="\./aiondx-ui\.js" defer></script>)', "`$1`r`n    <script src=`"./aiondx-voice.js`" defer></script>`r`n    <script src=`"./aiondx-voice-ui.js`" defer></script>"
  Set-Content "$ext\out\renderer\index.html" $idx -NoNewline -Encoding utf8
}
Copy-Item "$root\patches\0011-voice\aiondx-voice.js" "$ext\out\renderer\aiondx-voice.js" -Force
Copy-Item "$root\patches\0011-voice\aiondx-voice-ui.js" "$ext\out\renderer\aiondx-voice-ui.js" -Force
Say "patch 0011: aiondx-voice.js, aiondx-voice-ui.js and their script tags"
# Patch 0020: Settings > Mobile (pairing, paired phones, the bridge's switches). qrcodegen.js (window.AionDxQrcodegen, vendored
# from the qrcode.react the app already ships) loads before aiondx-mobile-settings.js, which draws the pairing QR with it.
if ($idx -notmatch 'aiondx-mobile-settings\.js') {
  $idx = $idx -replace '(<script src="\./aiondx-ui\.js" defer></script>)', "`$1`r`n    <script src=`"./aiondx-qrcodegen.js`" defer></script>`r`n    <script src=`"./aiondx-mobile-settings.js`" defer></script>"
  if ($idx -notmatch 'aiondx-mobile-settings\.js') { throw 'patch 0020: the aiondx-ui.js script tag to insert after was not found' }
  Set-Content "$ext\out\renderer\index.html" $idx -NoNewline -Encoding utf8
}
Copy-Item "$root\patches\0020-mobile-settings\qrcodegen.js" "$ext\out\renderer\aiondx-qrcodegen.js" -Force
Copy-Item "$root\patches\0020-mobile-settings\aiondx-mobile-settings.js" "$ext\out\renderer\aiondx-mobile-settings.js" -Force
Say "patch 0020: aiondx-qrcodegen.js, aiondx-mobile-settings.js and their script tags"
# Patch 0022: Settings > Federation, People and the team page's part. After 0020's tags: it draws its pairing QR with 0020's qrcodegen.
if ($idx -notmatch 'aiondx-federation\.js') {
  $idx = $idx -replace '(<script src="\./aiondx-mobile-settings\.js" defer></script>)', "`$1`r`n    <script src=`"./aiondx-federation.js`" defer></script>`r`n    <script src=`"./aiondx-federation-team.js`" defer></script>"
  if ($idx -notmatch 'aiondx-federation-team\.js') { throw 'patch 0022: the aiondx-mobile-settings.js script tag to insert after was not found' }
  Set-Content "$ext\out\renderer\index.html" $idx -NoNewline -Encoding utf8
}
foreach ($n in @('aiondx-federation.js', 'aiondx-federation-team.js')) { Copy-Item "$root\patches\0022-federation-ui\$n" "$ext\out\renderer\$n" -Force }
Say "patch 0022: aiondx-federation.js, aiondx-federation-team.js and their script tags"
# 0027-fast-streams and 0028-upstream-fixes share their numbers with two others. 0027-live-connection goes after 0027-fast-streams: it edits what that one wrote.
# After each patch its marks are written down, and at the end all of them must still be there: a patch that puts a whole file in place can't undo an earlier one unseen.
Remove-Item "$work\patch-marks.json" -ErrorAction SilentlyContinue
foreach ($p in @('0003-local-account', '0006-butler-to-antigravity', '0009-identity', '0012-no-builtin-browser', '0013-chat-anchors', '0014-mcp-oauth-ui-state', '0017-dollar-text', '0018-reply-lane', '0019-question-notice', '0021-send-files-only', '0027-fast-streams', '0028-upstream-fixes', '0027-live-connection', '0028-restored-card', '0031-busy-team-page', '0029-start-gate', '0032-outside-content', '0033-web-access-guards', '0036-no-tool-at-start', '0038-office-question', '0039-diagrams', '0040-pdf-tabs', '0041-graphics-chip', '0042-window-comes-back', '0044-web-reload')) {
  Run $node @("$root\patches\$p\apply.js", $ext) "patch $p"
  Run $node @("$root\tools\patch-marks.js", $ext, "$work\patch-marks.json", '--note') "patch marks after $p"
  Say "patch $p applied"
}
Run $node @("$root\patches\0010-official-identity\apply.js", $ext, $Version, '--report', "$work\0010-report.txt") 'patch 0010'
Say "patch 0010 applied (report: $work\0010-report.txt)"
# Patch 0020's main-process side: one narrow IPC handler for the Windows Firewall rule (built in main, run through
# resources\elevate.exe on the user's click) and window.aiondxMobile in the preload. After 0010, which edits the same preload line.
Run $node @("$root\patches\0020-mobile-settings\apply.js", $ext) 'patch 0020 (main, preload)'
Run $node @("$root\patches\0024-codex-usage\apply.js", $ext) 'patch 0024 (main, preload)'
# After 0010, whose line for the crash reporter it changes.
Run $node @("$root\patches\0037-quiet-start\apply.js", $ext) 'patch 0037'
Say "patch 0037 applied (quiet start)"
# The AionDX names (a request of 2026-11-01): AionUi is renamed to AionDX across the app, except the licence notices, web addresses and the stored values
# tools\brand-names.js lists. Patch 0015 goes after it: it holds the old data folder's name, which must stay as written.
# The two unpacked scripts stay stock here (the pack step refuses changes to unpacked files); they are renamed in the stage below.
Run $node @("$root\tools\brand-names.js", $ext, '--mode', 'asar', '--skip', 'out/main/builtin-mcp-browser.js,out/main/builtin-mcp-image-gen.js', '--report', "$work\brand-asar-report.json") 'brand names'
Say "names: AionUi renamed to AionDX (report: $work\brand-asar-report.json)"
Run $node @("$root\patches\0015-data-folder\apply.js", $ext) 'patch 0015'
Say "patch 0015 applied (data folder)"
# The page's script rule holds a hash of every script in index.html itself, and the names step changed one of them: written again, as the last change.
Run $node @("$root\patches\0009-identity\script-rule.js", $ext) 'script rule'
Run $node @("$root\patches\0009-identity\script-rule.js", $ext, '--check') 'script rule check'
# Content from the internet waits for a click. Its rule is in the main process (patch 0009), its boxes and buttons in the page (patch 0032): never one without the other.
foreach ($f in @('assets\index-S6lvnzMQ.js', 'assets\index-CnpoPnoM.js', 'assets\MessageList-CZ_dOsHL.js', 'aiondx-mermaid.min.js')) {   # the last one draws the diagrams (patch 0039)
  if (-not [IO.File]::ReadAllText("$ext\out\renderer\$f").Contains('AIONDX-0032')) { throw "patch 0032-outside-content is missing in $f" }
}
Say 'patch 0032: found in all three files of the page and in the diagrams'' file'
Run $node @("$root\tools\patch-marks.js", $ext, "$work\patch-marks.json", '--check') 'patch marks'
# The crash reporter has no address anywhere in the main process: looked at last, on what is packed.
Run $node @("$root\tools\check-crash-address.js", $ext) 'crash reporter check'
Run $node @("$root\tools\pack-asar.js", $ext, "$work\stock\app.asar", "$work\packed\app.asar", '--replaced', "node_modules/better-sqlite3=$runtime\better-sqlite3") 'pack'

# 3. Stage the app: Electron's files, and from AionUi's installer everything in resources except its updater feed file and the asar
#    copies (stock, previous, patched), which AionDX's own asar replaces.
Copy-Item "$runtime\electron\*" $stage -Recurse
New-Item -ItemType Directory -Force "$stage\resources" | Out-Null
foreach ($d in @('app.asar.unpacked', 'bundled-aioncore', 'hub', 'pet-states', 'pwa')) {
  $src = Join-Path $AionUiDir "resources\$d"
  if (Test-Path $src) { Copy-Item $src (Join-Path $stage "resources\$d") -Recurse }
}
foreach ($f in @('app.png', 'elevate.exe', 'manifest.webmanifest', 'sw.js')) {
  $src = Join-Path $AionUiDir "resources\$f"
  if (Test-Path $src) { Copy-Item $src (Join-Path $stage "resources\$f") }
}
Remove-Item "$stage\resources\app.asar.unpacked\$sqliteRel" -Recurse -Force
New-Item -ItemType Directory -Force "$stage\resources\app.asar.unpacked\$sqliteRel\prebuilds" | Out-Null
Copy-Item "$runtime\better-sqlite3\prebuilds\*.node" "$stage\resources\app.asar.unpacked\$sqliteRel\prebuilds"
# The unpacked scripts, the hub index and the other files AionUi's installer put beside the asar get the AionDX names too.
foreach ($d in @('resources\app.asar.unpacked\out', 'resources\hub', 'resources\pet-states', 'resources\pwa', 'resources\sw.js', 'resources\manifest.webmanifest')) {
  $t = Join-Path $stage $d
  if (Test-Path $t) { Run $node @("$root\tools\brand-names.js", $t, '--mode', 'asar') "brand names ($d)" }
}
# AionCore: the stock binary, or with -AionDxCore AionDX's own build of that same version, made by
# tools\build-aioncore.ps1 -Patched (vendor\aioncore, with aioncore.json naming the stock binary it replaces).
# Apply Update's backups (.stock, .prev, .new) stay out.
$stageCoreDir = Join-Path $stage 'resources\bundled-aioncore\win32-x64'
Get-ChildItem -LiteralPath $stageCoreDir -Filter 'aioncore.exe.*' | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
Copy-Item -LiteralPath $coreStockFile -Destination (Join-Path $stageCoreDir 'aioncore.exe') -Force
$coreRec = $null
$coreRecFile = Join-Path $root 'vendor\aioncore\aioncore.json'
if ($AionDxCore) {
  if (-not (Test-Path $coreRecFile)) { throw '-AionDxCore: there is no AionDX AionCore build (vendor\aioncore\aioncore.json); run tools\build-aioncore.ps1 -Patched' }
  $coreRec = Get-Content $coreRecFile -Raw | ConvertFrom-Json
  $coreBuilt = Join-Path $root 'vendor\aioncore\aioncore.exe'
  if (-not ($coreRec.stockSha256 -eq $CORE_SHA -and (Test-Path $coreBuilt) -and ((Sha $coreBuilt) -eq $coreRec.sha256))) {
    throw '-AionDxCore: the recorded AionDX build is for another AionCore, or its file changed since it was built'
  }
  . (Join-Path $PSScriptRoot 'core-patches.ps1')
  $mismatch = @(Get-CoreMismatch $coreRec (Join-Path $root 'patches'))
  if ($mismatch -and -not $OtherCore) { throw "-AionDxCore: $($mismatch -join '; '). Build it again with tools\build-aioncore.ps1 -Patched" }
  if ($mismatch) { Say "AionCore, for tests only: $($mismatch -join '; ')" }
  Copy-Item -LiteralPath $coreBuilt -Destination (Join-Path $stageCoreDir 'aioncore.exe') -Force
  Say "AionCore: AionDX's build of $($coreRec.tag) with $((@($coreRec.patches)) -join ', '), sha256 $($coreRec.sha256)"
  if ($coreRec.engine) { Say "Aion CLI engine: $($coreRec.engine.commit) with $((@($coreRec.engine.patches)) -join ', ')" }
} elseif (Test-Path $coreRecFile) {
  Say 'AionCore: an AionDX build is in vendor\aioncore, left out (pass -AionDxCore to ship it)'
}
if (-not $coreRec) { Say 'AionCore: the stock binary' }
# The app and the AionCore it ships with must agree on the session and CSRF cookie names, or no session is ever made and
# every write is refused with no error at start-up (0.26.0's rename pass shipped exactly that).
Run $node @("$root\tools\check-core-contract.js", $ext, (Join-Path $stageCoreDir 'aioncore.exe')) 'core contract'
# AionCore must not carry what AionDX has no right to distribute (the stock binary does: build with -AionDxCore).
Run $node @("$root\tools\core-strip-unlicensed.js", '--check', (Join-Path $stageCoreDir 'aioncore.exe')) 'core licences'
# Node.js for a PC without it (2026-09-26, a tester's install: AionUi's browser tool runs npx by name, and that PC had
# no Node on PATH). AionUi 2.2.2's own installer already puts Node's Windows build where AionCore's managed runtime
# takes it (managed-resources\node\<dir>, MANAGED_NODE_VERSION in aionui-runtime managed.rs), but not on PATH. Here the
# official zip, checked against nodejs.org's published SHA-256, takes the place of that folder, so the files shipped are
# known and only one version is there, and the start hook (patch 0009) puts the folder on PATH when the PC has no Node of its own. The zip is
# downloaded once into vendor\node.
$NODE_VER = '24.24.0'   # the same as AionCore's MANAGED_NODE_VERSION, and as NodeDir in installer\aiondx.iss; tools\check-node-runtime.js looks
$nodeDirName = "node-v$NODE_VER-win-x64"
$nodeCache = Join-Path $root 'vendor\node'
$nodeZip = Join-Path $nodeCache "$nodeDirName.zip"
$nodeSums = Join-Path $nodeCache "SHASUMS256-v$NODE_VER.txt"
New-Item -ItemType Directory -Force $nodeCache | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
if (-not (Test-Path $nodeSums)) { Invoke-WebRequest "https://nodejs.org/dist/v$NODE_VER/SHASUMS256.txt" -OutFile "$nodeSums.part" -UseBasicParsing; Move-Item "$nodeSums.part" $nodeSums -Force }
if (-not (Test-Path $nodeZip)) { Invoke-WebRequest "https://nodejs.org/dist/v$NODE_VER/$nodeDirName.zip" -OutFile "$nodeZip.part" -UseBasicParsing; Move-Item "$nodeZip.part" $nodeZip -Force }
$wantNode = ((Get-Content $nodeSums) | Where-Object { $_ -match "\s$([regex]::Escape($nodeDirName)).zip$" } | Select-Object -First 1) -replace '\s.*$', ''
if (-not $wantNode -or (Sha $nodeZip) -ne $wantNode.ToLowerInvariant()) { Remove-Item $nodeZip -Force; throw "$nodeDirName.zip does not match nodejs.org's SHA-256; deleted, run again to fetch it anew" }
$nodeHome = Join-Path $stageCoreDir 'managed-resources\node'
if (Test-Path $nodeHome) { Remove-Item $nodeHome -Recurse -Force }   # AionUi's own copy, which may be another version
New-Item -ItemType Directory -Force $nodeHome | Out-Null
Run "$env:WINDIR\System32\tar.exe" @('-xf', $nodeZip, '-C', $nodeHome) 'unpack Node.js'
if (-not (Test-Path (Join-Path $nodeHome "$nodeDirName\node.exe"))) { throw "Node.js did not unpack to $nodeHome\$nodeDirName" }
$nodeManifest = Join-Path $stageCoreDir 'managed-resources\manifest.json'
$nm = Get-Content $nodeManifest -Raw | ConvertFrom-Json
$nm.node.version = $NODE_VER; $nm.node.root = "node/$nodeDirName"
[IO.File]::WriteAllText($nodeManifest, ($nm | ConvertTo-Json -Depth 8), (New-Object Text.UTF8Encoding $false))
Say "Node.js $NODE_VER bundled (sha256 $wantNode) in resources\bundled-aioncore\win32-x64\managed-resources\node\$nodeDirName"
Copy-Item "$work\packed\app.asar" "$stage\resources\app.asar"
# AionUi's logo files beside the app (its own tray fallback, the WebUI's web-app icons and manifest) become AionDX's.
Copy-Item "$root\patches\0009-identity\icon\png\aiondx-256.png" "$stage\resources\app.png" -Force
foreach ($i in @('icon-180.png', 'icon-192.png', 'icon-512.png')) { if (Test-Path "$stage\resources\pwa\$i") { Copy-Item "$ext\out\renderer\pwa\$i" "$stage\resources\pwa\$i" -Force } }
if (Test-Path "$stage\resources\manifest.webmanifest") { Copy-Item "$ext\out\renderer\manifest.webmanifest" "$stage\resources\manifest.webmanifest" -Force }
Rename-Item (Join-Path $stage 'electron.exe') 'AionDX.exe'
Run $node @("$root\tools\brand-exe.mjs", (Join-Path $stage 'AionDX.exe'), "$root\patches\0009-identity\icon\aiondx.ico", $Version) 'brand AionDX.exe'
Say "staged the app in $stage"

# 4. The per-user payload, built fresh from source, inside the app.
$payload = Join-Path $stage 'resources\aiondx'
$bin = Join-Path $payload 'bin'
New-Item -ItemType Directory -Force $bin, "$payload\skills", "$payload\icons" | Out-Null
Run $csc @('/nologo', '/optimize+', '/target:exe', '/platform:x64', '/r:System.Web.Extensions.dll', "/out:$bin\aiondx.exe", "$root\patches\0007-loop-tool\aiondx-loop.cs") 'build aiondx.exe'
Run $csc @('/nologo', '/optimize+', '/target:winexe', '/platform:x64', '/r:System.Web.Extensions.dll', "/out:$bin\aiondx-loop.exe", "$root\patches\0007-loop-tool\aiondx-loop.cs") 'build aiondx-loop.exe'
Run $csc @('/nologo', '/optimize+', '/target:exe', '/platform:x64', "/out:$bin\aiondx-guard.exe", "$root\patches\0002-claude-model-currency\aiondx-guard.cs") 'csc aiondx-guard'   # the guard for chats that ask before acting
Run $csc @('/nologo', '/optimize+', '/target:exe', '/platform:x64', "/out:$bin\agy.exe", "$root\patches\0008-agy-signin\agy-shim.cs") 'build agy.exe'
Run $csc @('/nologo', '/optimize+', '/target:exe', '/platform:x64', "/out:$bin\claude.exe", "$root\patches\0005-claude-exe-shim\claude-shim.cs") 'build claude.exe'
# The Codex launcher (patch 0025): a chat's ChatGPT account and no cmd.exe between AionCore and Codex. aiondx activate puts it in bin only where Codex is installed.
Run $csc @('/nologo', '/optimize+', '/target:exe', '/platform:x64', '/r:System.Web.Extensions.dll', "/out:$bin\codex.exe", "$root\patches\0025-chatgpt\aiondx-codex.cs") 'build codex.exe (the Codex launcher)'
Copy-Item "$root\patches\0002-claude-model-currency\claude-account-router.js" $bin
Copy-Item "$root\patches\0009-identity\aiondx-plan-hooks.js" $bin   # R-127: the planning hooks the launcher passes to Claude chats
Copy-Item "$root\patches\0002-claude-model-currency\claude-stream-proxy.js" $bin
Copy-Item "$root\patches\0009-identity\dxdocs.js" $bin   # DX Docs engine, run by the aiondx tool's doc commands (R-121)
Copy-Item "$root\patches\0009-identity\dxcharts.js" $bin   # its chart checks (R-125), required beside it
Copy-Item "$root\patches\0009-identity\dxdocs-md.js" $bin   # its tabs and Markdown (DX Docs mirror), required beside it
Copy-Item "$root\patches\0002-claude-model-currency\claude-model-catalog.js" $bin
Copy-Item "$root\patches\0002-claude-model-currency\aiondx-model-refresh.js" $bin
Copy-Item "$root\patches\0016-data-move\aiondx-data-move.js" $bin
Copy-Item "$root\patches\0016-data-move\aiondx-portable-move.js" $bin   # R-102: moves the data folder to a drive while AionDX is closed
Copy-Item "$root\patches\0016-data-move\aiondx-place-move.js" $bin      # R-130: a chat, a team or a group kept where the user chooses
Copy-Item "$root\patches\0002-claude-model-currency\aiondx-refresh-launcher.js" $bin
Set-Content -Path (Join-Path $bin "aiondx-data-move.cmd") -Encoding Ascii -Value @("@echo off", "rem Undo or repeat the move of AionUi's data folder (installer step): aiondx-data-move.cmd rollback | plan | run", "set NODE=%~dp0..\..\bundled-aioncore\win32-x64\managed-resources\node\$nodeDirName\node.exe", "if not exist ""%NODE%"" set NODE=node", """%NODE%"" ""%~dp0aiondx-data-move.js"" %*")
Copy-Item "$root\patches\0009-identity\icon\aiondx.ico" "$payload\icons\aiondx.ico"
Copy-Item "$root\patches\0007-loop-tool\skill\aiondx-loop" "$payload\skills\aiondx-loop" -Recurse
Copy-Item "$root\patches\0004-setup-butler\skill\aiondx-setup" "$payload\skills\aiondx-setup" -Recurse
# the browser connector's extension, loaded by the user into their browser (patch 0026)
Copy-Item "$root\patches\0026-browser-connector\extension" "$payload\browser-extension" -Recurse
Copy-Item "$root\patches\0024-codex-usage\codex-usage.js" $bin
Say "payload: $((Get-ChildItem $bin | ForEach-Object Name) -join ', '); skills aiondx-loop, aiondx-setup"

# 5. Licences and the notice of changes (Apache-2.0, section 4).
Copy-Item "$root\upstream\LICENSE" "$stage\LICENSE.AionUi.txt"
if (Test-Path "$root\upstream-aioncore\LICENSE") { Copy-Item "$root\upstream-aioncore\LICENSE" "$stage\LICENSE.AionCore.txt" }
$notice = @"
AionDX $Version (build $buildId)

AionDX is AionUi $AIONUI_VER (https://github.com/iOfficeAI/AionUi, Apache-2.0, by iOfficeAI) with AionCore
$aioncoreVer, changed by AionDX. The licences are in LICENSE.AionUi.txt and LICENSE.AionCore.txt.

Files AionDX changed or added:
- AionDX.exe and the files beside it: Electron $ELECTRON_VER from its GitHub release (MIT, LICENSE.electron.txt; Chromium's licences in
  LICENSES.chromium.html). electron.exe is renamed and has the AionDX icon and version strings; program code unchanged.
- node_modules\better-sqlite3 (in resources\app.asar and app.asar.unpacked): version $($windowRuntime.'better-sqlite3'.version) (MIT).
- resources\app.asar: AionUi's app with these changes:
  0001 the Loop, Respond now, drafts, background colours, the agent control, Welcome to AionDX, the /plugin panel
       (out/renderer/aiondx-ui.js and one script tag in out/renderer/index.html)
  0003 no aionui.com sign-in: a local account (out/main/index.js)
  0006 Antigravity in place of the Butler (renderer chunks)
  0009 the AionDX mark, name and themes; at start, AionDX's programs first on PATH, Node.js on PATH when the PC has
       none, and AionUi's updater off; the one-click setup's and /plugin's main-process halves and their preload bridge
       (out/main/index.js, out/preload/index.js, out/renderer/index.html, icons, out/renderer/aiondx-*.js)
  0010 AionDX as its own product: every display string that said AionUi says AionDX; the About page, the update check
       and self-update read AionDX's own GitHub releases; no crash reports or usage analytics are sent to AionUi's
       services; feedback opens AionDX's GitHub issues; pictures attached to a message box are kept across a restart
       (out/main/index.js, out/preload/index.js, out/renderer/assets/*.js, the web-app manifests, static/images)
  0011 voice: a microphone button in the composer (speech to text), a speaker button on an agent's
       reply (text to speech), and a Settings > Appearance section to pick the provider, API key and
       voice, backed by ElevenLabs (out/renderer/aiondx-voice.js, out/renderer/aiondx-voice-ui.js and
       two script tags in out/renderer/index.html)
  0012 AionUi's built-in browser removed; web links open in the system browser (renderer and main bundle)
  0013 a long chat no longer slows down the longer it stays open (renderer chunks)
  0014 an MCP server that needs a sign-in is not also shown as signed in (renderer chunks)
  0015 AionDX's own data folder, including on a portable drive (out/main/index.js)
  0017 a dollar sign in a message stays a dollar sign (renderer chunks)
  0018 Reply quotes into one message box (renderer chunks)
  0019 every question an agent asks raises a notice (renderer chunks)
  0021 Send works with files attached and no words (renderer chunks)
  0027 many agents replying at once no longer freeze the window (renderer chunks)
  0028 AionUi's own fixes made after 2.2.2: Enter while typing with an input method or on a touch screen, copying when the
       clipboard refuses, slash commands for a running chat (renderer chunks)
  0020 mobile settings: Settings > Mobile, the PC side of the AionDX phone app - turning phone access on,
       pairing a phone (a QR code, then a code to compare), paired phones, the bridge's options
       (out/renderer/aiondx-qrcodegen.js, out/renderer/aiondx-mobile-settings.js and two script tags)
  0022 federation: Settings > Federation and People - pairing AionDX on two PCs by comparing six words, and what each
       person may do (out/renderer/aiondx-federation.js, out/renderer/aiondx-federation-team.js and two script tags)
  0024 Codex plan usage and context fill (main process, preload)
  0025 ChatGPT accounts and the Add an agent window (parts of 0001, 0007 and AionCore)
  0026 agents can use the user's own browser, where allowed (main process, preload, resources\aiondx\browser-extension)
  0039 diagrams are drawn by Mermaid 11.17.2 with DOMPurify 3.5.2 and KaTeX 0.18.2 (out/renderer/aiondx-mermaid.min.js; the licences are
       beside it, in aiondx-mermaid.LICENSES.txt)
- resources\aiondx\: AionDX's own programs, skills and icon.
- resources\bundled-aioncore\win32-x64\managed-resources\node\node-v$NODE_VER-win-x64\: Node.js $NODE_VER from
  nodejs.org, unchanged (MIT; its LICENSE is in that folder), for a PC without Node.
- resources\app-update.yml and AionUi's uninstaller are not included.
- resources\app.png, resources\pwa and resources\manifest.webmanifest: AionUi's logo files replaced by AionDX's.
- resources\bundled-aioncore\win32-x64\aioncore.exe (with -AionDxCore): AionCore built from source with AionDX's patches,
  published in the source repository under patches\core-* (teams, chats, message delivery, sign-ins, the phone bridge and
  more; the built-in assistants say AionDX where they said AionUi). Anthropic's "pdf" skill, which AionUi builds in, is left
  out: its terms do not allow it to be redistributed.
"@
[IO.File]::WriteAllText("$stage\NOTICE.AionDX.txt", $notice.Replace("`n", "`r`n"), $utf8)

# 6. release.json, in the payload (the per-user setup reads it) and beside the installer.
$exeSha = Sha (Join-Path $stage 'AionDX.exe')
$asarSha = Sha (Join-Path $stage 'resources\app.asar')
$coreSha = Sha (Join-Path $stage 'resources\bundled-aioncore\win32-x64\aioncore.exe')
$userFiles = Get-ChildItem $payload -Recurse -File | ForEach-Object {
  [ordered]@{ path = $_.FullName.Substring($payload.Length + 1).Replace('\', '/'); sha256 = (Sha $_.FullName); size = $_.Length }
}
$stageBytes = (Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum
$release = [ordered]@{
  schema = 'aiondx.release/2'; name = 'AionDX'; kind = 'standalone'; version = $Version; build = $buildId; rendererBuild = $rendererBuild
  builtAtUtc = $built.ToString('yyyy-MM-ddTHH:mm:ssZ')
  electron = $ELECTRON_VER; aionui = $AIONUI_VER; aioncore = $aioncoreVer; baseExeSha256 = $EXE_SHA; stockAsarSha256 = $STOCK_SHA; stockAioncoreSha256 = $CORE_SHA
  aioncoreBuild = $(if ($coreRec) { [ordered]@{ by = 'AionDX'; tag = $coreRec.tag; patches = @($coreRec.patches); toolchain = $coreRec.toolchain; builtAt = $coreRec.builtAt } } else { 'stock' })
  files = [ordered]@{ 'AionDX.exe' = $exeSha; 'resources/app.asar' = $asarSha; 'resources/bundled-aioncore/win32-x64/aioncore.exe' = $coreSha }
  appBytes = $stageBytes
  patches = @('0001-renderer-dx', '0002-claude-model-currency', '0003-local-account', '0004-setup-butler', '0005-claude-exe-shim',
    '0006-butler-to-antigravity', '0007-loop-tool', '0008-agy-signin', '0009-identity', '0010-official-identity', '0011-voice', '0020-mobile-settings', '0022-federation-ui', '0023-fed-cli', '0024-codex-usage', '0025-chatgpt', '0026-browser-connector', '0027-fast-streams', '0027-live-connection', '0028-restored-card', '0028-upstream-fixes', '0029-start-gate', '0031-busy-team-page', '0032-outside-content', '0033-web-access-guards', '0036-no-tool-at-start', '0037-quiet-start', '0038-office-question', '0039-diagrams', '0040-pdf-tabs', '0041-graphics-chip', '0042-window-comes-back', '0044-web-reload') + @($(if ($coreRec) { @($coreRec.patches) } else { @() }))
  userFiles = @($userFiles)
}
[IO.File]::WriteAllText("$payload\release.json", ($release | ConvertTo-Json -Depth 6), $utf8)
Copy-Item "$payload\release.json" "$dist\release.json"
Run $node @("$root\tools\check-node-runtime.js", $stage, '--zip', $nodeZip) 'the bundled Node.js'
Say "app: $([math]::Round($stageBytes / 1MB)) MB; AionDX.exe $exeSha; app.asar $asarSha; aioncore.exe $coreSha"

# 7. The README for the person installing it.
$readme = @"
AionDX $Version
Build $buildId

AionDX is one app for Claude Code, Codex, Gemini, Antigravity and every other agent AionUi supports,
with the Loop, Respond now, drafts that survive a restart, and a first screen that brings your settings
over from the other AI apps you use. It is AionUi $AIONUI_VER with AionDX's changes; nothing else is needed.

INSTALL
1. Run AionDX-$Version-setup.exe.
2. Windows may say "Windows protected your PC". Click "More info", then "Run anyway". The installer is
   not signed with a paid certificate, so Windows does not know it yet.
   If Windows says Smart App Control blocked it, there is no "Run anyway": with Smart App Control on,
   Windows runs only signed programs, and AionDX is not signed. It can run only with Smart App Control
   off (Windows Security > App & browser control > Smart App Control settings).
3. It installs for you only, in %LOCALAPPDATA%\Programs\AionDX, with no administrator prompt.
   If AionUi is on the PC, Setup first asks whether to move to AionDX (the default) or keep both:
   - Move: your chats and settings stay where they are (AionDX uses the same folder, %APPDATA%\AionUi).
     Setup copies the chats database, settings and custom assistants to %LOCALAPPDATA%\AionDX\migration
     (a box you can untick), removes AionUi with its own uninstaller (Windows asks for permission once if
     AionUi was installed for all users), and checks the chats database is exactly as it was.
   - Keep both: AionDX installs next to AionUi. They share one set of chats and settings, so use one at a time.
   An AionUi newer than the one AionDX is built on may have a chats database AionDX cannot open: Setup warns
   and defaults to keeping both. For an unattended install, /MIGRATE=yes moves (/AIONUIBACKUP=no skips the copy).
   The same step runs from a shell: "%LOCALAPPDATA%\AionDX\bin\aiondx.exe" migrate detect | run.
4. Updates: AionDX looks for a newer release on GitHub (github.com/Renegade1993/AionDX/releases) about half a minute after it
   starts and every six hours. When there is one, a card says so; "Download" and then "Install now" check the installer
   against the release's published SHA-256, install it quietly, and AionDX comes back. About > Check for updates does the same on
   request. AionDX itself sends no crash reports or usage figures.
5. Start AionDX. It opens on "Welcome to AionDX": sign in to Antigravity (free, with a Google account)
   and it sets up your agents, or pick "Use another agent instead".

CHECK THE DOWNLOAD
SHA256SUMS.txt, sent with the installer, has its SHA-256. In PowerShell:
  Get-FileHash .\AionDX-$Version-setup.exe

UNINSTALL
Settings > Apps > Installed apps > AionDX > Uninstall. Your chats and settings stay in %APPDATA%\AionUi.

WHERE THINGS ARE
  %LOCALAPPDATA%\Programs\AionDX           the app
  %LOCALAPPDATA%\AionDX                    AionDX's programs (bin), logs, install.json, manifest.user.json
  %APPDATA%\AionUi                         your chats, settings and agents
  HKCU\Software\AionDX\AionDX              version, build and paths
If something goes wrong, send the newest files from %LOCALAPPDATA%\AionDX\logs.
"@
[IO.File]::WriteAllText("$dist\README.txt", $readme.Replace("`n", "`r`n"), $utf8)
Copy-Item "$dist\README.txt" "$stage\README.txt"

# 7b. Nothing about this PC, its user, their accounts, people or other projects ships (a request of 2026-09-27, after team
# names, a tester's name and this PC's name were found in the shipped comments and release.json). Every file AionDX
# adds to the app: its renderer scripts, its block of the main process, the payload, the README. Any hit stops the build.
Run $node @("$root\tools\privacy-check.js", '--files', "$ext\out\renderer\aiondx-ui.js", "$ext\out\renderer\aiondx-themes.js", "$ext\out\renderer\aiondx-voice.js", "$ext\out\renderer\aiondx-voice-ui.js", "$ext\out\renderer\aiondx-qrcodegen.js", "$ext\out\renderer\aiondx-mobile-settings.js", "$ext\out\renderer\aiondx-federation.js", "$ext\out\renderer\aiondx-federation-team.js", "$stage\README.txt") 'privacy check: renderer and README'
Run $node @("$root\tools\privacy-check.js", '--block', "$ext\out\main\index.js") 'privacy check: main process block'
Run $node @("$root\tools\privacy-check.js", '--dir', $payload) 'privacy check: payload'

# 7c. Nothing in what ships gives anyone access to the owner's GitHub or any other account (K, October 10th: a friend said an
# installer sent to him gave him access). The whole staged app, the tracked files and the git history are read for tokens, sign-in
# addresses, private keys and key files; the GitHub side (collaborators and so on) is checked by hand with --github before an upload.
Run $node @("$root\tools\security-sweep.js", '--payload', $stage) 'security sweep: staged app, files, history'

if ($StageOnly) { Say "stage only: the staged app is in $stage; no installer compiled"; exit 0 }

# 8. The installer.
$numeric = ($Version -replace '[^0-9.]', '')
while (($numeric.Split('.')).Count -lt 4) { $numeric += '.0' }
$gen = @"
; Written by tools\build-release.ps1 on $($built.ToString('yyyy-MM-ddTHH:mm:ssZ')). Do not edit.
#define AppVer "$Version"
#define AppVerNumeric "$numeric"
#define BuildId "$buildId"
#define RendererBuild "$rendererBuild"
#define AionUiVer "$AIONUI_VER"
#define AionCoreVer "$aioncoreVer"
#define StockSha "$STOCK_SHA"
#define BaseExeSha "$EXE_SHA"
#define ExeSha "$exeSha"
#define AsarSha "$asarSha"
#define CoreSha "$coreSha"
#define StageDir "$stage"
#define OutputDir "$dist"
#define IconFile "$root\patches\0009-identity\icon\aiondx.ico"
"@
[IO.File]::WriteAllText("$root\installer\generated.iss", $gen, $utf8)
Say "compiling the installer (lzma2/ultra64; several minutes for an app this size)"
Run $ISCC @('/Q', "$root\installer\aiondx.iss") 'ISCC'
$setup = Get-Item "$dist\AionDX-$Version-setup.exe"
$setupSha = Sha $setup.FullName
[IO.File]::WriteAllText("$dist\SHA256SUMS.txt", "$setupSha  $($setup.Name)`r`n", $utf8)
Say "installer: $($setup.FullName) ($([math]::Round($setup.Length / 1MB, 1)) MB), sha256 $setupSha"
# The working copies go (stock asar, its extraction, the packed asar); the staged app stays for the smoke test.
foreach ($d in @("$work\stock", "$work\extracted", "$work\packed", $runtime)) { Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue }
Say "done; staged app kept in $stage"
