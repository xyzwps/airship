import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Linux desktop integration for shop-managed installs: freedesktop `.desktop` launchers in
 * `~/.local/share/applications` and the user's desktop directory, plus detached bash helpers
 * for self-update and system runtime (.deb) upgrades. Launchers target the system runtime
 * at `/usr/bin/fluyt-runtime` (override with `FLUYT_RUNTIME` for isolated tests).
 */

export interface LinuxEnv {
  home: string
  cacheDir: string
}

function userHome(): string {
  return process.env.HOME || homedir()
}

function desktopDirectory(home: string): string {
  const fromEnv = process.env.XDG_DESKTOP_DIR
  if (fromEnv) return fromEnv
  try {
    const text = readFileSync(join(home, '.config', 'user-dirs.dirs'), 'utf8')
    for (const line of text.split(/\r?\n/)) {
      const m = /^XDG_DESKTOP_DIR="(.*)"$/.exec(line.trim())
      if (m && m[1]) return m[1].replace(/^\$HOME/, home)
    }
  } catch {
    // no user-dirs config: fall through to ~/Desktop
  }
  return join(home, 'Desktop')
}

export function desktopDirs(): string[] {
  const home = userHome()
  const dataHome = process.env.XDG_DATA_HOME || join(home, '.local', 'share')
  return [join(dataHome, 'applications'), desktopDirectory(home)]
}

export function desktopFileName(id: string): string {
  return `fluyt-${id}.desktop`
}

function systemRuntimeBinary(): string {
  return process.env.FLUYT_RUNTIME || '/usr/bin/fluyt-runtime'
}

function desktopExecArg(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`')
  return `"${escaped}"`
}

export function desktopEntry(app: {
  id: string
  name: string
  appDir: string
  runtimeBin: string
}): string {
  const name = app.name.replace(/[\r\n]+/g, ' ').trim() || app.id
  const icon = join(app.appDir, 'icon.png')
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Exec=${desktopExecArg(app.runtimeBin)} ${desktopExecArg(app.appDir)}`,
    `Path=${app.appDir}`,
    'Terminal=false',
    'Categories=Utility;'
  ]
  if (existsSync(icon)) lines.push(`Icon=${icon}`)
  return `${lines.join('\n')}\n`
}

export async function installShellIntegration(
  env: LinuxEnv,
  app: { id: string; name: string; version: string; appDir: string }
): Promise<void> {
  const runtimeBin = systemRuntimeBinary()
  const content = desktopEntry({ id: app.id, name: app.name, appDir: app.appDir, runtimeBin })
  const fileName = desktopFileName(app.id)
  try {
    for (const dir of desktopDirs()) {
      mkdirSync(dir, { recursive: true })
      const file = join(dir, fileName)
      writeFileSync(file, content, 'utf8')
      chmodSync(file, 0o755)
    }
  } catch (e) {
    throw new Error(
      `installed the app, but could not create its .desktop launcher: ${e instanceof Error ? e.message : String(e)}`
    )
  }
}

export async function removeShellIntegration(env: LinuxEnv, app: { id: string; name: string }): Promise<void> {
  const fileName = desktopFileName(app.id)
  try {
    for (const dir of desktopDirs()) {
      rmSync(join(dir, fileName), { force: true })
    }
  } catch (e) {
    throw new Error(
      `the app was removed, but its .desktop launcher could not be cleaned up: ${e instanceof Error ? e.message : String(e)}`
    )
  }
}

type HelperEnv = LinuxEnv & { spawnDetached: (scriptFile: string, specFile: string) => Promise<void> }

function waitPids(): number[] {
  const ids = new Set<number>()
  if (typeof process.pid === 'number' && process.pid > 0) ids.add(process.pid)
  if (typeof process.ppid === 'number' && process.ppid > 0) ids.add(process.ppid)
  return [...ids]
}

const SWAP_SCRIPT = `#!/usr/bin/env bash
set -u
SPEC_FILE="$1"
TARGET=""
STAGED=""
RUNTIME_EXE=""
RESTART_DIR=""
LOG_FILE=""
WAIT_PIDS=""
while IFS= read -r line || [ -n "$line" ]; do
  key="\${line%%=*}"
  value="\${line#*=}"
  case "$key" in
    target) TARGET="$value" ;;
    staged) STAGED="$value" ;;
    runtimeExe) RUNTIME_EXE="$value" ;;
    restartDir) RESTART_DIR="$value" ;;
    logFile) LOG_FILE="$value" ;;
    waitPids) WAIT_PIDS="$value" ;;
  esac
done < "$SPEC_FILE"

log() {
  if [ -n "$LOG_FILE" ]; then
    printf '%s %s\\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" >> "$LOG_FILE" 2>/dev/null || true
  fi
}

log "waiting for process(es) to exit: $WAIT_PIDS"
deadline=$(( $(date +%s) + 120 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  alive=0
  for pid in $WAIT_PIDS; do
    if kill -0 "$pid" 2>/dev/null; then alive=1; fi
  done
  if [ "$alive" -eq 0 ]; then break; fi
  sleep 0.3
done

old="\${TARGET}.old-$(date +%s%N 2>/dev/null || date +%s)"
log "swapping: $STAGED -> $TARGET"
if [ -e "$TARGET" ]; then
  if ! mv -- "$TARGET" "$old"; then
    log "ERROR cannot move $TARGET aside"
    exit 1
  fi
fi
if ! mv -- "$STAGED" "$TARGET"; then
  if [ -e "$old" ] && [ ! -e "$TARGET" ]; then
    mv -- "$old" "$TARGET" || true
  fi
  log "ERROR swap failed"
  exit 1
fi
if [ -e "$old" ]; then
  rm -rf -- "$old" || true
fi
if [ -n "$RESTART_DIR" ] && [ -x "$RUNTIME_EXE" ] && [ -e "$RESTART_DIR" ]; then
  log "starting runtime: $RESTART_DIR"
  nohup "$RUNTIME_EXE" "$RESTART_DIR" >/dev/null 2>&1 &
  disown 2>/dev/null || true
fi
log "done"
`

function writeSpec(spec: Record<string, string>): string {
  return `${Object.entries(spec)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`
}

async function spawnDetachedScript(
  scriptName: string,
  script: string,
  specName: string,
  spec: Record<string, string>,
  env: HelperEnv
): Promise<void> {
  mkdirSync(env.cacheDir, { recursive: true })
  const scriptFile = join(env.cacheDir, scriptName)
  const specFile = join(env.cacheDir, specName)
  writeFileSync(scriptFile, script, 'utf8')
  writeFileSync(specFile, writeSpec(spec), 'utf8')
  await env.spawnDetached(scriptFile, specFile)
}

export function spawnSelfSwapHelper(
  env: HelperEnv,
  opts: { target: string; staged: string; runtimeExe: string; restartDir: string; logName?: string }
): Promise<void> {
  return spawnDetachedScript(
    'swap-helper.sh',
    SWAP_SCRIPT,
    'swap-helper.spec',
    {
      target: opts.target,
      staged: opts.staged,
      runtimeExe: opts.runtimeExe,
      restartDir: opts.restartDir ?? '',
      logFile: join(env.cacheDir, opts.logName ?? 'self-update.log'),
      waitPids: waitPids().join(' ')
    },
    env
  )
}

const RUNTIME_UPGRADE_SCRIPT = `#!/usr/bin/env bash
set -u
SPEC_FILE="$1"
DEB=""
RUNTIME_EXE=""
RESTART_DIR=""
LOG_FILE=""
WAIT_PIDS=""
while IFS= read -r line || [ -n "$line" ]; do
  key="\${line%%=*}"
  value="\${line#*=}"
  case "$key" in
    deb) DEB="$value" ;;
    runtimeExe) RUNTIME_EXE="$value" ;;
    restartDir) RESTART_DIR="$value" ;;
    logFile) LOG_FILE="$value" ;;
    waitPids) WAIT_PIDS="$value" ;;
  esac
done < "$SPEC_FILE"

log() {
  if [ -n "$LOG_FILE" ]; then
    printf '%s %s\\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" >> "$LOG_FILE" 2>/dev/null || true
  fi
}

log "waiting for process(es) to exit: $WAIT_PIDS"
deadline=$(( $(date +%s) + 120 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  alive=0
  for pid in $WAIT_PIDS; do
    if kill -0 "$pid" 2>/dev/null; then alive=1; fi
  done
  if [ "$alive" -eq 0 ]; then break; fi
  sleep 0.3
done

if ! command -v pkexec >/dev/null 2>&1; then
  log "ERROR pkexec is not installed; install polkit/pkexec to upgrade the runtime"
  exit 1
fi
log "installing runtime package: $DEB"
if ! pkexec env DEBIAN_FRONTEND=noninteractive dpkg -i "$DEB"; then
  log "ERROR runtime package installation failed"
  exit 1
fi
rm -f -- "$DEB" || true
if [ -n "$RESTART_DIR" ] && [ -x "$RUNTIME_EXE" ] && [ -e "$RESTART_DIR" ]; then
  log "starting runtime: $RESTART_DIR"
  nohup "$RUNTIME_EXE" "$RESTART_DIR" >/dev/null 2>&1 &
  disown 2>/dev/null || true
fi
log "done"
`

export function spawnRuntimeUpgradeHelper(
  env: HelperEnv,
  opts: { deb: string; runtimeExe: string; restartDir: string | null }
): Promise<void> {
  return spawnDetachedScript(
    'runtime-upgrade.sh',
    RUNTIME_UPGRADE_SCRIPT,
    'runtime-upgrade.spec',
    {
      deb: opts.deb,
      runtimeExe: opts.runtimeExe,
      restartDir: opts.restartDir ?? '',
      logFile: join(env.cacheDir, 'runtime-upgrade.log'),
      waitPids: waitPids().join(' ')
    },
    env
  )
}
