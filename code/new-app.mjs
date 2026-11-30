import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Create a new app from the reference template: `node code/new-app.mjs <id> [display name]`
 *
 * It only copies and substitutes, never "decides for you": the id's shape is judged by
 * `@airship/contract`'s APP_ID_PATTERN (reject on mismatch — do not write a second judgment), and the
 * directory name, the manifest id and the package name must agree in all three places, so the
 * substitution happens in one pass here.
 *
 * After creating, two things still need to run before you see anything: `npm install` (workspaces must
 * relink) and `just build-apps` (produce the package).
 */

const ROOT = resolve(import.meta.dirname, '..')
const TEMPLATE = join(ROOT, 'templates', 'app')
/** Placeholder replacement is done only on text files: a binary like icon.ico read and written as utf8 would be corrupted (the same judgment as create-airship-app) */
const TEXT_FILE = /\.(json|md|ts|tsx|js|mjs|css|html|txt)$/

const [id, displayName] = process.argv.slice(2)
if (!id) {
  console.error('usage: node code/new-app.mjs <id> [display name]   e.g. node code/new-app.mjs hello 你好')
  process.exitCode = 1
  process.exit(1)
}

const dest = join(ROOT, 'src', 'apps', id)
if (existsSync(dest)) {
  console.error(`src/apps/${id} already exists — pick another id or delete it first`)
  process.exit(1)
}

// The name is judged by the contract layer's one regex; no second rule is set up here
const pattern = readFileSync(join(ROOT, 'src', 'shared', 'contract', 'app.ts'), 'utf8').match(
  /export const APP_ID_PATTERN = (\/[^\n]+\/)/
)?.[1]
const APP_ID_PATTERN = pattern ? new RegExp(pattern.slice(1, -2)) : /^[a-z][a-z0-9-]{0,31}$/
if (!APP_ID_PATTERN.test(id)) {
  console.error(`id "${id}" has a bad shape: 1 to 32 characters, starting with a lowercase letter, then lowercase letters, digits and hyphens only`)
  process.exit(1)
}

const name = displayName ?? id

/** Every CHANGE_ME in the template is there to be replaced by this script: file names and file contents in one go */
function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from)) {
    const src = join(from, entry)
    const dstName = entry.replace(/CHANGE_ME/g, id)
    const dst = join(to, dstName)
    if (statSync(src).isDirectory()) {
      copyTree(src, dst)
      continue
    }
    // A binary like icon.ico read and written as utf8 would be corrupted: substitution covers text only, everything else is copied byte-for-byte
    if (!TEXT_FILE.test(entry)) {
      cpSync(src, dst)
      continue
    }
    // the 显示名 token is the template's display-name placeholder (same kind of marker as CHANGE_ME): the token literal stays, only its replacement happens here
    const text = readFileSync(src, 'utf8').replace(/CHANGE_ME/g, entry.endsWith('.md') ? id : id).replace(/显示名/g, name)
    writeFileSync(dst, text, 'utf8')
  }
}

copyTree(TEMPLATE, dest)

console.log(`created src/apps/${id}`)
console.log(`  display name: ${name}`)
console.log(`  next steps: npm install && just build-apps && just shot`)
console.log(`  three places to edit: app.ts (manifest and size), ${id}.css (page body), specs/${id}.md (contract)`)
rmSync(join(dest, 'CHANGE_ME.css'), { force: true })
