import type { AppMeta } from './app.ts'
import { APP_ID_PATTERN, badAppId } from './app.ts'
import { ICON_NAME, RETIRED_ICON_PATTERN } from './packageRules.ts'
import { PLATFORM_IDS } from './protocol.ts'

/**
 * The rules of the app registry (one copy shared by the packer and the runtime
 * registration).
 *
 * The packer and the runtime registration validate the same manifest. If each
 * side wrote its own checks, you would get the split
 * "one side accepted it, the other blew up". There are only these few rules —
 * write them in one place, test them in one place.
 * The return value is a list of **human-readable reasons** — failing loudly at
 * registration time is far easier to explain than reporting "tool not found"
 * halfway through a run.
 */

/** The id was never registered; the runtime does not know it */
export const notRegistered = (id: string): string => `No such registered app: ${id}`

/** Rules for the manifest itself: the id matches the shape, ids are unique, fields are legal. The id is injected by the packer, so it is no longer reconciled against the directory name here */
export function manifestProblems(
  file: string,
  meta: { id: string } & AppMeta,
  seen: readonly string[]
): string[] {
  const out: string[] = []
  if (!APP_ID_PATTERN.test(meta.id)) out.push(`${file}: ${badAppId(meta.id)}`)
  if (seen.includes(meta.id)) out.push(`${file}: duplicate id "${meta.id}"`)
  for (const p of meta.platforms ?? []) {
    if (!(PLATFORM_IDS as readonly string[]).includes(p)) {
      out.push(`${file}: unrecognized platform "${p}" (manifest platforms only accepts ${PLATFORM_IDS.join(' / ')})`)
    }
  }
  for (const key of ['defaultWidth', 'defaultHeight'] as const) {
    const v = meta[key]
    if (v !== undefined && (!Number.isInteger(v) || v <= 0)) {
      out.push(`${file}: manifest ${key} must be a positive integer of pixels, got ${JSON.stringify(v)}`)
    }
  }
  return out
}

/**
 * The icon is a file convention: there is exactly one source image `icon.png`,
 * and it may not be missing.
 *
 * The component-entry check ("missing index.tsx") used to live here too and
 * retired along with the build-time glob: the entry document is now part of the
 * package, so its absence is called out once each by the packer and by runtime
 * registration (`layoutProblems` in `code/pack-app.mjs`,
 * `services/packageRegistry.ts`). The "more than one icon" check retired along
 * with the format narrowing (png only since 2026-11-26): with the name pinned,
 * a second image cannot exist.
 */
export function iconProblems(id: string, iconKeys: readonly string[]): string[] {
  if (iconKeys.length === 0) {
    return [`${id}: missing icon apps/${id}/${ICON_NAME} (the source image is png only)`]
  }
  const stale = iconKeys.filter((k) => RETIRED_ICON_PATTERN.test(k.split('/').pop()!))
  if (stale.length > 0) {
    return [`${id}: unrecognized source-image format: ${stale.join(', ')} — keep exactly one apps/${id}/${ICON_NAME}`]
  }
  return []
}
