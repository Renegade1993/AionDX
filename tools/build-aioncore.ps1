<#
AionDX: build AionCore from its source, on the development PC only. Users never need Rust: the installer and
AionDX Apply Update ship the aioncore.exe this produces.

A request of 2026-09-26: MCP per chat needs to be a permanent one-time fix, and Rust may be installed on the development PC but
users must not have to install other software.

  - Rust: rustup, per user (%USERPROFILE%\.cargo, %USERPROFILE%\.rustup), with PATH left alone; this script calls
    cargo by its full path. The toolchain is the one AionCore pins in rust-toolchain.toml.
  - Source: a git worktree of upstream-aioncore at -Tag, on branch aiondx/<tag>, in vendor\aioncore-src. The
    reference clone's own files are never touched (the tree rule: never edit upstream-aioncore).
  - -Patched applies every patches\core-*\*.patch with `git apply` onto a clean checkout of the tag, in the order of
    patches\core-order.txt. A patch that isn't in that list stops the build.
  - The Aion CLI engine (aionrs) is built into AionCore. With patches\engine-*, -Patched also puts a clean clone of the pinned
    engine into vendor\aionrs-src and applies them there; a core patch points AionCore's Cargo.toml at that folder. The build
    stops if any part of the engine would still come from the unpatched source.
    Everything else in vendor\aionrs-src is deleted at each such build, ignored files too: don't work in there.
  - The packages are those of Cargo.lock. If cargo would take others, the build stops and names them.
  - The build is AionCore's own release build (.github\workflows\release.yml):
      cargo build --release --target x86_64-pc-windows-msvc -p aionui-app   RUSTFLAGS=-C target-feature=+crt-static
    It needs the Visual Studio C++ build tools, which this PC has (2019 and 2022 Build Tools).

Bounded: -DeadlineMinutes (default 120) and the stop file %TEMP%\aiondx-aioncore-build.STOP end it, killing the
tree it started. Windowless when started hidden. Log: %TEMP%\aiondx-aioncore-build.log; the last line is
"DONE <exit code>". Result: <TargetDir>\x86_64-pc-windows-msvc\release\aioncore.exe (see -TargetDir).
#>
param(
  [string]$Tag = 'v0.2.2',
  [switch]$Patched,
  # Delete the build folder first: C code built earlier (SQLite and others) keeps the paths it was built with.
  [switch]$Clean,
  [int]$DeadlineMinutes = 120,
  # Where cargo builds. Default: vendor\aioncore-src\target, unless that path is long enough to push build outputs past
  # Windows' 260-character limit (link.exe is not long-path aware, so a deep checkout fails with LNK1104); then a short
  # folder under %LOCALAPPDATA%\aiondx-build is used. The finished exe is copied to vendor\aioncore as before.
  [string]$TargetDir = '',
  # Parallel compile/link jobs. A full parallel build (one per core) once took 25 GB of RAM and froze the PC it ran
  # on, so the default is 6; raise it on a machine with memory to spare.
  [int]$Jobs = 6
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'core-patches.ps1')
$ref = Join-Path $root 'upstream-aioncore'
$wt = Join-Path $root 'vendor\aioncore-src'
# The engine AionCore names in its Cargo.toml (tag v0.2.11), by its commit: a tag can be moved.
$engine = Join-Path $root 'vendor\aionrs-src'
$engineUrl = 'https://github.com/iOfficeAI/aionrs.git'
$engineCommit = '8e61a90329fa9f67c4fdf7e97fe02c24dba33f75'
$log = Join-Path $env:TEMP 'aiondx-aioncore-build.log'
$stop = Join-Path $env:TEMP 'aiondx-aioncore-build.STOP'
$deadline = (Get-Date).AddMinutes($DeadlineMinutes)
$cargoHome = Join-Path $env:USERPROFILE '.cargo'
$rustup = Join-Path $cargoHome 'bin\rustup.exe'
$cargo = Join-Path $cargoHome 'bin\cargo.exe'
$target = 'x86_64-pc-windows-msvc'
if (-not $TargetDir) {
  $TargetDir = Join-Path $wt 'target'
  if ($TargetDir.Length -gt 80) { $TargetDir = Join-Path $env:LOCALAPPDATA 'aiondx-build\target' }
}

Set-Content -LiteralPath $log -Value ('{0}  AionCore build: tag {1}, patched {2}, deadline {3:HH:mm}' -f (Get-Date -Format 'HH:mm:ss'), $Tag, [bool]$Patched, $deadline) -Encoding utf8
if (Test-Path $stop) { Remove-Item -LiteralPath $stop -Force }
function Say([string]$m) { Add-Content -LiteralPath $log -Value ('{0}  {1}' -f (Get-Date -Format 'HH:mm:ss'), $m) -Encoding utf8 }

# What a program answers. With 'Stop', PowerShell 5.1 takes any line on its error output for a failure, such as cargo's "waiting for file lock".
function Ask([scriptblock]$ask) {
  $ErrorActionPreference = 'Continue'
  $answer = (& $ask 2>$null) -join "`n"
  if ($LASTEXITCODE -ne 0) { throw "exit $LASTEXITCODE from:$ask" }
  $answer.Trim()
}

# The first line a program answers to --version. Notes such as rustup's "info: ..." come on its error output and aren't part of it.
function Get-VersionLine([string]$program) { ((Ask { & $program --version }) -split "`n")[0].Trim() }

# The packages of a Cargo.lock. Their order doesn't count: the renaming changes it, which is also why --locked can't be used.
function Get-LockedPackages([string]$file) {
  $blocks = @(((Get-Content -LiteralPath $file -Raw) -split '(?m)^\[\[package\]\]') | Select-Object -Skip 1)
  if (-not $blocks) { throw "no packages in $file" }
  $blocks | ForEach-Object {
    $block = $_
    (@('name', 'version', 'source', 'checksum') | ForEach-Object { [regex]::Match($block, "(?m)^$_ = `"([^`"]*)`"").Groups[1].Value }) -join ' '
  } | Sort-Object
}

function Assert-SameLock([string[]]$before, [string]$file, [string]$step) {
  $changes = @(Compare-Object $before @(Get-LockedPackages $file) | Sort-Object InputObject, SideIndicator)
  if (-not $changes) { return }
  Say "$step changed the packages in Cargo.lock:"
  foreach ($change in $changes) { Say ('  {0} {1}' -f $(if ($change.SideIndicator -eq '=>') { 'now   ' } else { 'before' }), $change.InputObject.Trim()) }
  throw "Cargo.lock doesn't fit: $step changed $($changes.Count) entries by itself"
}

# Runs a program hidden, its output appended to the log, until it exits, the deadline passes or the stop file appears. With -keep, what it
# answers goes to that file and not into the log.
function Run([string]$exe, [string[]]$argList, [string]$cwd, [hashtable]$envVars, [string]$keep) {
  $step = Join-Path $env:TEMP ('aiondx-aioncore-step-{0}.out' -f ([guid]::NewGuid().ToString('N').Substring(0, 8)))
  $out = if ($keep) { $keep } else { $step }
  $err = "$step.err"
  $saved = @{}
  if ($envVars) { foreach ($k in $envVars.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $envVars[$k]) } }
  try {
    $p = Start-Process -FilePath $exe -ArgumentList $argList -WorkingDirectory $cwd -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $out -RedirectStandardError $err
    $null = $p.Handle   # without this, ExitCode can read as null once the process has ended
  } finally {
    if ($envVars) { foreach ($k in $envVars.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) } }
  }
  $lastLen = 0
  while (-not $p.HasExited) {
    if ((Get-Date) -gt $deadline -or (Test-Path $stop)) {
      & taskkill.exe /PID $p.Id /T /F | Out-Null
      Say ('stopped: ' + $(if (Test-Path $stop) { 'stop file' } else { 'deadline' }))
      throw 'stopped'
    }
    Start-Sleep -Seconds 5
    # Progress into the log (cargo writes it to stderr), a little at a time.
    if (Test-Path $err) {
      $len = (Get-Item $err).Length
      if ($len -gt $lastLen) {
        $fs = [IO.File]::Open($err, 'Open', 'Read', 'ReadWrite')
        try { $fs.Seek($lastLen, 'Begin') | Out-Null; $buf = New-Object byte[] ($len - $lastLen); [void]$fs.Read($buf, 0, $buf.Length) } finally { $fs.Close() }
        $lastLen = $len
        ([Text.Encoding]::UTF8.GetString($buf) -split "`r?`n") | Where-Object { $_ -match '\S' } | Select-Object -Last 3 | ForEach-Object { Say ('  ' + $_.Trim()) }
      }
    }
  }
  $p.WaitForExit()
  foreach ($f in @($(if (-not $keep) { $out }), $err) | Where-Object { $_ }) { if (Test-Path $f) { Get-Content -LiteralPath $f -Tail 25 | Where-Object { $_ -match '\S' } | ForEach-Object { Say ('  | ' + $_) }; Remove-Item -LiteralPath $f -Force } }
  return $p.ExitCode
}

$code = 1
try {
  # 1. Rust, per user, PATH untouched.
  if (-not (Test-Path $rustup)) {
    # rustup-init reads its own file name to decide what to be, so it must keep that name.
    $dir = Join-Path $env:TEMP 'aiondx-rust'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $init = Join-Path $dir 'rustup-init.exe'
    $url = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe'
    Say 'downloading rustup-init from static.rust-lang.org'
    Invoke-WebRequest -Uri $url -OutFile $init -UseBasicParsing -TimeoutSec 300
    # It carries no Authenticode signature; rust-lang.org publishes its SHA-256 beside it.
    # Served as application/octet-stream, so it is read from a file as text, not from the response object (bytes).
    Invoke-WebRequest -Uri "$url.sha256" -OutFile "$init.sha256" -UseBasicParsing -TimeoutSec 60
    $want = ((Get-Content -LiteralPath "$init.sha256" -Raw) -split '\s+')[0].Trim().ToLowerInvariant()
    $got = (Get-FileHash -LiteralPath $init -Algorithm SHA256).Hash.ToLowerInvariant()
    Say "rustup-init sha256 $got, published $want"
    if (-not $want -or $got -ne $want) { throw 'rustup-init does not match its published SHA-256' }
    $c = Run $init @('-y', '--no-modify-path', '--default-toolchain', 'none', '--profile', 'minimal') $env:TEMP $null
    if ($c -ne 0) { throw "rustup-init exit $c" }
  }
  Say ('rustup: ' + (Get-VersionLine $rustup))

  # 2. The source, in its own worktree.
  if (-not (Test-Path (Join-Path $wt '.git'))) {
    Say "creating the worktree $wt at $Tag"
    $c = Run 'git' @('-C', "`"$ref`"", 'worktree', 'add', '--force', '-B', "aiondx/$Tag", "`"$wt`"", $Tag) $root $null
    if ($c -ne 0) { throw "git worktree add exit $c" }
  } else {
    $c = Run 'git' @('-C', "`"$wt`"", 'checkout', '--force', '-B', "aiondx/$Tag", $Tag) $root $null
    if ($c -ne 0) { throw "git checkout exit $c" }
    $c = Run 'git' @('-C', "`"$wt`"", 'clean', '-fdq', '-e', 'target') $root $null
  }

  # 3. The toolchain AionCore pins (rust-toolchain.toml), with its components.
  $pin = Get-Content -LiteralPath (Join-Path $wt 'rust-toolchain.toml') -Raw
  $channel = [regex]::Match($pin, 'channel\s*=\s*"([^"]+)"').Groups[1].Value
  $comps = [regex]::Matches([regex]::Match($pin, 'components\s*=\s*\[([^\]]*)\]').Groups[1].Value, '"([^"]+)"') | ForEach-Object { $_.Groups[1].Value }
  Say "toolchain $channel, components $($comps -join ', ')"
  $args3 = @('toolchain', 'install', $channel, '--profile', 'minimal', '--target', $target, '--no-self-update')
  foreach ($cp in $comps) { $args3 += @('--component', $cp) }
  $c = Run $rustup $args3 $wt $null
  if ($c -ne 0) { throw "rustup toolchain install exit $c" }

  # 3b. What AionDX may not hand on is left out of the program (Anthropic's pdf skill; tools\core-strip-unlicensed.js).
  $c = Run (Get-Command node -ErrorAction Stop).Source @("`"$root\tools\core-strip-unlicensed.js`"", "`"$wt`"") $root $null
  if ($c -ne 0) { throw "core-strip-unlicensed exit $c" }

  # 4. AionDX's AionCore patches.
  if ($Patched) {
    $list = @(Get-CorePatches (Join-Path $root 'patches'))
    foreach ($pf in $list) {
      Say "applying $($pf.Directory.Name)/$($pf.Name)"
      $c = Run 'git' @('-C', "`"$wt`"", 'apply', '--whitespace=nowarn', "`"$($pf.FullName)`"") $root $null
      if ($c -ne 0) { throw "git apply $($pf.Name) exit $c" }
    }
    if (-not $list) { Say 'no core patches found' }
    # 4a. The engine, with AionDX's patches for it.
    $engineList = Get-ChildItem -Path (Join-Path $root 'patches') -Directory -Filter 'engine-*' | Sort-Object Name | ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -Filter '*.patch' | Sort-Object Name }
    if ($engineList) {
      if (-not (Test-Path (Join-Path $engine '.git'))) {
        Say "cloning the engine into $engine"
        $c = Run 'git' @('clone', '--quiet', '--no-checkout', '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', $engineUrl, "`"$engine`"") $root $null
        if ($c -ne 0) { throw "git clone of the engine exit $c" }
      }
      # Inside another repository `git apply` skips every file and still says 0, so the folder has to be a repository of its own.
      $top = Ask { git -C $engine rev-parse --show-toplevel }
      if (-not $top -or [IO.Path]::GetFullPath($top) -ne [IO.Path]::GetFullPath($engine)) { throw "$engine is no repository of its own (git says '$top')" }
      $c = Run 'git' @('-C', "`"$engine`"", 'checkout', '--quiet', '--force', '--detach', $engineCommit) $root $null
      if ($c -ne 0) { throw "git checkout of the engine exit $c" }
      # Also what it ignores, and repositories inside it. Only after the check above: elsewhere this would delete someone's files.
      $c = Run 'git' @('-C', "`"$engine`"", 'clean', '-ffdxq') $root $null
      if ($c -ne 0) { throw "git clean of the engine exit $c" }
      $head = Ask { git -C $engine rev-parse HEAD }
      if ($head -ne $engineCommit) { throw "the engine is at $head, not at $engineCommit" }
      $wanted = @()
      foreach ($pf in $engineList) {
        Say "applying $($pf.Name) to the engine"
        $c = Run 'git' @('-C', "`"$engine`"", 'apply', '--index', '--whitespace=nowarn', "`"$($pf.FullName)`"") $root $null
        if ($c -ne 0) { throw "git apply $($pf.Name) exit $c" }
        $wanted += @(& git -C $engine apply --numstat $pf.FullName | ForEach-Object { ($_ -split "`t")[2] })
      }
      $wanted = @($wanted | Sort-Object -Unique)
      $changed = @(& git -C $engine diff --cached --name-only $engineCommit | Sort-Object -Unique)
      if (-not $wanted -or (Compare-Object $wanted $changed)) { throw "the engine's changed files are not those of its patches: $($changed -join ', ')" }
      Say "engine $($engineCommit.Substring(0, 8)) with $($changed.Count) changed files"
    }
    # 4b. The AionDX names: AionUi is renamed to AionDX across the checkout, except what must stay (tools\brand-names.js lists it).
    $nodeExe = (Get-Command node -ErrorAction Stop).Source
    # The previous run's renamed crate folders: git clean keeps ignored files, and one left behind (crates\aiondx-app\data, November 9th)
    # made the rename below fail (the folder it renames to was still there).
    Get-ChildItem -LiteralPath (Join-Path $wt 'crates') -Directory -Filter 'aiondx-*' -ErrorAction SilentlyContinue | ForEach-Object {
      Say "removing the earlier run's $($_.Name)"
      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
    Say 'renaming AionUi to AionDX in the checkout (tools\brand-names.js, core mode)'
    $c = Run $nodeExe @("`"$root\tools\brand-names.js`"", "`"$wt`"", '--mode', 'core', '--report', "`"$env:TEMP\brand-core-report.json`"") $root $null
    if ($c -ne 0) { throw "brand-names exit $c" }
  }
  $lockFile = Join-Path $wt 'Cargo.lock'
  $locked = @(Get-LockedPackages $lockFile)
  # Cargo only warns about a [patch] that fits nothing, and then takes the unpatched engine.
  if ($Patched) {
    $lock = Get-Content -LiteralPath $lockFile -Raw
    $pointed = (Get-Content -LiteralPath (Join-Path $wt 'Cargo.toml') -Raw) -match '(?m)^aion-agent\s*=\s*\{\s*path\s*='
    if ($engineList -and -not $pointed) { throw 'there are patches for the engine, but the core does not use them' }
    if ($pointed -and -not $engineList) { throw 'the core wants the patched engine, and there are no patches for it' }
    if ($engineList) {
      if ($lock -match 'git\+https://github\.com/iOfficeAI/aionrs') { throw 'Cargo.lock still takes a part of the engine from its unpatched source' }
      $metaFile = Join-Path $env:TEMP 'aiondx-aioncore-metadata.json'
      try {
        $c = Run $cargo @("+$channel", 'metadata', '--format-version', '1') $wt @{ CARGO_TERM_COLOR = 'never' } $metaFile
        if ($c -ne 0) { throw "cargo metadata exit $c" }
        $meta = Get-Content -LiteralPath $metaFile -Raw -Encoding UTF8 | ConvertFrom-Json
      } finally { if (Test-Path $metaFile) { Remove-Item -LiteralPath $metaFile -Force } }
      Assert-SameLock $locked $lockFile 'cargo metadata'
      $parts = @($meta.packages | Where-Object { $_.name -like 'aion-*' })
      $folder = [IO.Path]::GetFullPath($engine) + '\'
      $foreign = @($parts | Where-Object { $_.source -or -not [IO.Path]::GetFullPath($_.manifest_path).StartsWith($folder, 'OrdinalIgnoreCase') })
      if ($foreign -or -not ($parts.name -contains 'aion-agent')) { throw "these parts of the engine are not the patched ones: $($foreign.name -join ', ')" }
      Say "all $($parts.Count) parts of the engine come from $engine"
    }
  }
  $pkg = if ($Patched) { 'aiondx-app' } else { 'aionui-app' }

  # 5. The release build, the way AionCore's own release does it.
  Say "cargo build --release --target $target -p $pkg -j $Jobs (+crt-static, build paths remapped)"
  # Nothing about this PC goes into the binary: the panic and debug paths Rust writes into it name the build folder, the cargo registry
  # and the toolchain, and those hold the Windows user name (found on October 2nd, 2026, in the first build meant for a public release).
  # CARGO_ENCODED_RUSTFLAGS separates flags with 0x1f, so a path with a space in it is one flag.
  $rustupHome = Join-Path $env:USERPROFILE '.rustup'
  $flags = @('-C', 'target-feature=+crt-static',
    "--remap-path-prefix=$cargoHome=C:\cargo", "--remap-path-prefix=$rustupHome=C:\rustup", "--remap-path-prefix=$wt=C:\aioncore",
    "--remap-path-prefix=$env:USERPROFILE=C:\user", "--remap-path-prefix=$engine=C:\aionrs", '-C', 'link-arg=/PDBALTPATH:%_PDB%')
  # The C code the crates compile (cl.exe) writes its source paths into the binary through __FILE__: /d1trimfile drops the user folder from them.
  if ($Clean -and (Test-Path $TargetDir)) { Say "clean build: removing $TargetDir"; Remove-Item -LiteralPath $TargetDir -Recurse -Force }
  Say "cargo target dir: $TargetDir"
  $trim = "/d1trimfile:$($env:USERPROFILE)\"
  $c = Run $cargo @('build', '--release', '--target', $target, '-p', $pkg, '-j', "$Jobs") $wt @{ CARGO_ENCODED_RUSTFLAGS = ($flags -join [string][char]0x1f); RUSTFLAGS = $null; CL = $trim; CARGO_TERM_COLOR = 'never'; CARGO_TARGET_DIR = $TargetDir }
  if ($c -ne 0) { throw "cargo build exit $c" }
  Assert-SameLock $locked $lockFile 'cargo build'
  $exe = Join-Path $TargetDir "$target\release\aioncore.exe"
  $h = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
  Say ('built {0}, {1} bytes, sha256 {2}' -f $exe, (Get-Item $exe).Length, $h)
  $ver = Get-VersionLine $exe
  Say ('version: ' + $ver)
  # A patched build goes where the installer build and AionDX Apply Update look for it, with a record of what
  # it is: the tag, the patches, and the hash of the stock binary it replaces (AionUi's own, pinned below).
  if ($Patched) {
    $out = Join-Path $root 'vendor\aioncore'
    New-Item -ItemType Directory -Force $out | Out-Null
    Copy-Item -LiteralPath $exe -Destination (Join-Path $out 'aioncore.exe') -Force
    $rec = [ordered]@{
      schema = 'aiondx.aioncore/1'; tag = $Tag; version = $ver; sha256 = $h; bytes = (Get-Item $exe).Length
      stockSha256 = $(if ($Tag -eq 'v0.2.2') { '67eb02774bab3855b759ec9756c2e540cd17b64b850407fa4b8bad07fd8a0892' } else { '' })
      patches = @($list | ForEach-Object { $_.Directory.Name } | Select-Object -Unique); builtAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
      toolchain = $channel
      engine = $(if ($engineList) { [ordered]@{ commit = $engineCommit; patches = @($engineList | ForEach-Object { $_.Directory.Name } | Select-Object -Unique) } } else { $null })
    }
    [IO.File]::WriteAllText((Join-Path $out 'aioncore.json'), ($rec | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
    Say "copied to $out with aioncore.json"
  }
  $code = 0
} catch {
  Say ('FAILED: ' + $_.Exception.Message)
} finally {
  Say "DONE $code"
}
exit $code
