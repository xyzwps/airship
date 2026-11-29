import { resolve } from 'node:path'
import { PACKAGE_SUFFIX } from '@airship/contract'

/**
 * Pick package paths out of the command line (pure function; contract in
 * `src/runtime/specs/runtime.md` SH-030/031).
 *
 * Only arguments ending in `.airship` count; everything else (electron's own
 * flags, `--shot` and the like) is skipped. Relative paths resolve against
 * **the cwd of whichever side handed this command line over**: on first launch
 * that is our own cwd; on a second-instance forward Electron passes the other
 * side's cwd along and we use that — shortcuts give absolute paths, so none of
 * this touches them.
 */
export function archivesFromArgv(argv: readonly string[], cwd: string): string[] {
  return argv.filter((a) => a.endsWith(PACKAGE_SUFFIX)).map((a) => resolve(cwd, a))
}