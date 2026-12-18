import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Windows shell integration for shop-managed installs: desktop + Start Menu shortcuts and
 * the per-user uninstall registry entry for installed apps (the runtime installer writes
 * only Fluyt Shop's own shortcuts). All PowerShell is fed a JSON spec file (no string
 * interpolation), so display names and paths survive quoting and non-ASCII text.
 */

const POWERSHELL = 'powershell.exe'

export interface WindowsEnv {
  home: string
  cacheDir: string
}

export function requireWindows(): void {
  if (process.platform !== 'win32') {
    throw new Error('this feature is only supported on Windows')
  }
}

export function shortcutDirs(): string[] {
  const profile = process.env.USERPROFILE || homedir()
  const appData = process.env.APPDATA || join(profile, 'AppData', 'Roaming')
  return [join(profile, 'Desktop'), join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')]
}

export function shortcutFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
  return cleaned !== '' ? cleaned : 'fluyt-app'
}

export function uninstallRegistryKey(id: string): string {
  return `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\fluyt-${id}`
}

interface ShellSpec {
  action: 'install' | 'uninstall'
  shortcutName: string
  shortcutDirs: string[]
  target?: string
  appDir?: string
  icon?: string
  registryKey: string
  registry?: Record<string, string>
}

const SHELL_SCRIPT = `
param([Parameter(Mandatory=$true)][string]$SpecFile)
$ErrorActionPreference = 'Stop'
$spec = Get-Content -LiteralPath $SpecFile -Raw -Encoding UTF8 | ConvertFrom-Json
if ($spec.action -eq 'install') {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($dir in @($spec.shortcutDirs)) {
    if (-not $dir) { continue }
    if (-not (Test-Path -Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $lnk = Join-Path $dir ($spec.shortcutName + '.lnk')
    $sc = $shell.CreateShortcut($lnk)
    $sc.TargetPath = $spec.target
    $sc.Arguments = '"' + $spec.appDir + '"'
    $sc.WorkingDirectory = $spec.appDir
    if ($spec.icon) { $sc.IconLocation = $spec.icon } else { $sc.IconLocation = $spec.target + ',0' }
    $sc.Save()
  }
  $key = $spec.registryKey
  if (-not (Test-Path -Path $key)) { New-Item -Path $key -Force | Out-Null }
  foreach ($prop in $spec.registry.PSObject.Properties) {
    Set-ItemProperty -Path $key -Name $prop.Name -Value ([string]$prop.Value)
  }
} else {
  foreach ($dir in @($spec.shortcutDirs)) {
    if (-not $dir) { continue }
    $lnk = Join-Path $dir ($spec.shortcutName + '.lnk')
    if (Test-Path -LiteralPath $lnk) { Remove-Item -LiteralPath $lnk -Force }
  }
  $key = $spec.registryKey
  if ($key -and (Test-Path -Path $key)) { Remove-Item -Path $key -Recurse -Force }
}
`

function runShellScript(spec: ShellSpec, env: WindowsEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    mkdirSync(env.cacheDir, { recursive: true })
    const stamp = `${process.pid}-${Date.now()}`
    const scriptFile = join(env.cacheDir, `shell-${stamp}.ps1`)
    const specFile = join(env.cacheDir, `shell-${stamp}.json`)
    writeFileSync(scriptFile, SHELL_SCRIPT, 'utf8')
    writeFileSync(specFile, JSON.stringify(spec, null, 2), 'utf8')
    const cleanup = (): void => {
      rmSync(scriptFile, { force: true })
      rmSync(specFile, { force: true })
    }
    execFile(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptFile, specFile],
      { timeout: 30_000, windowsHide: true },
      (err, _stdout, stderr) => {
        cleanup()
        if (!err) {
          resolve()
          return
        }
        const detail = `${stderr ?? ''}`.trim() || err.message
        reject(new Error(detail))
      }
    )
  })
}

export async function installShellIntegration(
  env: WindowsEnv,
  app: { id: string; name: string; version: string; appDir: string }
): Promise<void> {
  const runtimeExe = join(env.home, 'runtime', 'Fluyt Runtime.exe')
  const icon = join(app.appDir, 'icon.ico')
  const hasIcon = existsSync(icon)
  const registry: Record<string, string> = {
    DisplayName: app.name,
    DisplayVersion: app.version,
    Publisher: 'xyzwp',
    InstallLocation: app.appDir
  }
  if (hasIcon) registry.DisplayIcon = icon
  const spec: ShellSpec = {
    action: 'install',
    shortcutName: shortcutFileName(app.name),
    shortcutDirs: shortcutDirs(),
    target: runtimeExe,
    appDir: app.appDir,
    icon: hasIcon ? icon : '',
    registryKey: uninstallRegistryKey(app.id),
    registry
  }
  try {
    await runShellScript(spec, env)
  } catch (e) {
    throw new Error(`installed the app, but could not create its shortcut/uninstall entry: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export async function removeShellIntegration(
  env: WindowsEnv,
  app: { id: string; name: string }
): Promise<void> {
  const spec: ShellSpec = {
    action: 'uninstall',
    shortcutName: shortcutFileName(app.name),
    shortcutDirs: shortcutDirs(),
    registryKey: uninstallRegistryKey(app.id)
  }
  try {
    await runShellScript(spec, env)
  } catch (e) {
    throw new Error(`the app was removed, but its shortcut/uninstall entry could not be cleaned up: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Write a helper script + spec into the cache dir and have the main process launch PowerShell detached */
type HelperEnv = WindowsEnv & { spawnDetached: (scriptFile: string, specFile: string) => Promise<void> }

async function spawnDetachedScript(
  scriptName: string,
  script: string,
  specName: string,
  spec: unknown,
  env: HelperEnv
): Promise<void> {
  mkdirSync(env.cacheDir, { recursive: true })
  const scriptFile = join(env.cacheDir, scriptName)
  const specFile = join(env.cacheDir, specName)
  writeFileSync(scriptFile, script, 'utf8')
  writeFileSync(specFile, JSON.stringify(spec, null, 2), 'utf8')
  await env.spawnDetached(scriptFile, specFile)
}

function waitPids(): number[] {
  const ids = new Set<number>()
  if (typeof process.pid === 'number' && process.pid > 0) ids.add(process.pid)
  if (typeof process.ppid === 'number' && process.ppid > 0) ids.add(process.ppid)
  return [...ids]
}

const RUNTIME_UPGRADE_SCRIPT = `
param([Parameter(Mandatory=$true)][string]$SpecFile)
$ErrorActionPreference = 'Stop'
$spec = Get-Content -LiteralPath $SpecFile -Raw -Encoding UTF8 | ConvertFrom-Json
function Write-Log([string]$line) {
  try { Add-Content -LiteralPath $spec.logFile -Value ((Get-Date).ToString('s') + ' ' + $line) -Encoding UTF8 } catch { }
}
try {
  Write-Log ("waiting for process(es) to exit: " + ($spec.waitPids -join ', '))
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    $alive = $false
    foreach ($procId in @($spec.waitPids)) {
      if (Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue) { $alive = $true }
    }
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 300
  }
  Write-Log ("running installer: " + $spec.installer)
  $p = Start-Process -FilePath $spec.installer -ArgumentList '/S' -Wait -PassThru
  Write-Log ("installer exit code: " + $p.ExitCode)
  if ($p.ExitCode -ne 0) { throw ("installer failed with exit code " + $p.ExitCode) }
  Remove-Item -LiteralPath $spec.installer -Force -ErrorAction SilentlyContinue
  if ($spec.restartDir -and (Test-Path -LiteralPath $spec.restartDir) -and (Test-Path -LiteralPath $spec.runtimeExe)) {
    Write-Log ("starting runtime: " + $spec.restartDir)
    Start-Process -FilePath $spec.runtimeExe -ArgumentList ('"' + $spec.restartDir + '"')
  }
  Write-Log 'done'
} catch {
  Write-Log ("ERROR " + $_.Exception.Message)
}
`

const SELF_SWAP_SCRIPT = `
param([Parameter(Mandatory=$true)][string]$SpecFile)
$ErrorActionPreference = 'Stop'
$spec = Get-Content -LiteralPath $SpecFile -Raw -Encoding UTF8 | ConvertFrom-Json
function Write-Log([string]$line) {
  try { Add-Content -LiteralPath $spec.logFile -Value ((Get-Date).ToString('s') + ' ' + $line) -Encoding UTF8 } catch { }
}
try {
  Write-Log ("waiting for process(es) to exit: " + ($spec.waitPids -join ', '))
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    $alive = $false
    foreach ($procId in @($spec.waitPids)) {
      if (Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue) { $alive = $true }
    }
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 300
  }
  $old = $spec.target + '.old-' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Write-Log ("swapping: " + $spec.staged + " -> " + $spec.target)
  if (Test-Path -LiteralPath $spec.target) { Move-Item -LiteralPath $spec.target -Destination $old }
  try {
    Move-Item -LiteralPath $spec.staged -Destination $spec.target
  } catch {
    if ((Test-Path -LiteralPath $old) -and (-not (Test-Path -LiteralPath $spec.target))) {
      Move-Item -LiteralPath $old -Destination $spec.target
    }
    throw
  }
  if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
  if ($spec.restartDir -and (Test-Path -LiteralPath $spec.restartDir) -and (Test-Path -LiteralPath $spec.runtimeExe)) {
    Write-Log ("starting runtime: " + $spec.restartDir)
    Start-Process -FilePath $spec.runtimeExe -ArgumentList ('"' + $spec.restartDir + '"')
  }
  Write-Log 'done'
} catch {
  Write-Log ("ERROR " + $_.Exception.Message)
}
`

export function spawnRuntimeUpgradeHelper(
  env: HelperEnv,
  opts: { installer: string; runtimeExe: string; restartDir: string | null }
): Promise<void> {
  return spawnDetachedScript(
    'runtime-upgrade.ps1',
    RUNTIME_UPGRADE_SCRIPT,
    'runtime-upgrade.json',
    {
      waitPids: waitPids(),
      installer: opts.installer,
      runtimeExe: opts.runtimeExe,
      restartDir: opts.restartDir ?? '',
      logFile: join(env.cacheDir, 'runtime-upgrade.log')
    },
    env
  )
}

export function spawnSelfSwapHelper(
  env: HelperEnv,
  opts: { target: string; staged: string; runtimeExe: string; restartDir: string }
): Promise<void> {
  return spawnDetachedScript(
    'self-swap.ps1',
    SELF_SWAP_SCRIPT,
    'self-swap.json',
    {
      waitPids: waitPids(),
      target: opts.target,
      staged: opts.staged,
      runtimeExe: opts.runtimeExe,
      restartDir: opts.restartDir,
      logFile: join(env.cacheDir, 'self-update.log')
    },
    env
  )
}
