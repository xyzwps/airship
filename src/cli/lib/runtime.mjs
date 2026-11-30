/**
 * Find the installed runtime: the order matches the installer exactly (PK-031) —
 * the directory `AIRSHIP_PATH` points at comes first, then the fixed landing spot
 * `~\.airship\runtime` (the current user's home directory).
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const RUNTIME_EXE = 'airship.exe'

export function findRuntime() {
  const fromEnv = process.env.AIRSHIP_PATH
  if (fromEnv && existsSync(join(fromEnv, RUNTIME_EXE))) return join(fromEnv, RUNTIME_EXE)
  // fixed landing spot: `~/.airship/runtime`, the same place as customInit in build/installer.nsh
  const fixed = join(homedir(), '.airship', 'runtime')
  if (existsSync(join(fixed, RUNTIME_EXE))) return join(fixed, RUNTIME_EXE)
  throw new Error(
    `airship runtime not found: install the runtime first (it lives at ${fixed}), or point AIRSHIP_PATH at its directory.`
  )
}
