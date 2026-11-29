import { basename } from 'node:path'
import { packageRejected } from '@airship/contract'
import { log } from './logging'
import { packageFor, registerPackageAt, type InstalledPackage } from './packageRegistry'
import type { AppMeta } from '@airship/contract'

/**
 * Main-process facade over the app registry.
 *
 * The table itself lives in packageRegistry.ts (packages running in this
 * process); this facade adds exactly one thing: **registration fails loudly** —
 * a package handed in by the command line that fails the check throws its
 * reason for the entry point to read to the user. There is no "silently one app
 * short" path.
 *
 * Boundaries are still decided by "who is calling" (event.sender reverse-
 * lookup + the identity preload injects); all reads forward straight to
 * packageRegistry: the table is process-level, so there is no "has it been
 * scanned yet" ordering question.
 */

/** Register one archive handed in by the command line; throws a human-readable reason when it fails the check or its id collides with another archive */
export function registerPackage(archive: string): InstalledPackage {
  const { pkg, problems } = registerPackageAt(archive)
  if (!pkg) throw new Error(packageRejected(basename(archive), problems))
  log.info('runtime', 'package handed in by the command line', { id: pkg.meta.id, archive })
  return pkg
}

/** id → app manifest (window size and title are set from it); null when not registered */
export function metaOf(id: string): AppMeta | null {
  return packageFor(id)?.meta ?? null
}

export {
  appIds,
  appsAvailableOn,
  appsInOrder,
  availableOn,
  isKnownApp,
  packageFor,
  registeredPackages,
  resetRegistry,
  unavailableReason
} from './packageRegistry'
export type { InstalledPackage } from './packageRegistry'