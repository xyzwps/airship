#!/usr/bin/env node
/**
 * create-airship-app — the scaffold for airship app projects.
 *
 *   npx create-airship-app my-todo --template todo
 *
 * It does exactly one thing: copy a template into a plain project **outside this repo**,
 * replacing the __APP_ID__ / __APP_NAME__ placeholders with the real names. Installing
 * dependencies and opening a window come later — it prints the next steps.
 *
 * Two templates:
 *   minimal  frontend only: one window, one component, touches nothing;
 *   todo     frontend + a bundled backend process: the backend writes data into
 *            todos.json under AIRSHIP_DATA_DIR.
 *
 * The id shape is checked here once only to **fail early** — the rule is APP_ID_PATTERN from
 * @airship/contract, which the scaffold imports directly (npx installs this small dependency
 * too; the contract layer imports nothing, so it is a few KB).
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_ID_PATTERN } from '@airship/contract'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const TEMPLATES = join(HERE, 'templates')

const USAGE = `Usage: npx create-airship-app <dir> [--template minimal|todo]

  The directory name becomes the app id: starts with a lowercase letter, 1-32 characters of lowercase letters, digits and hyphens.
  --template minimal  smallest start: one window + an in-memory counter backend (default)
  --template todo     frontend + backend: a to-do list persisted to a JSON file on disk
  The display name lives in src/app.ts (name) — edit it after scaffolding; any language works.`

/** Placeholder replacement runs on text files only: binaries like icon.ico are copied byte-for-byte */
const TEXT_EXT = new Set(['.json', '.md', '.ts', '.tsx', '.js', '.mjs', '.css', '.html', '.txt'])
function isTextFile(name) {
  if (name === 'gitignore') return true
  const dot = name.lastIndexOf('.')
  return dot >= 0 && TEXT_EXT.has(name.slice(dot))
}

function render(text, { id, name }) {
  return text.replaceAll('__APP_ID__', id).replaceAll('__APP_NAME__', name)
}

/** Recursively copy the template: text files get placeholders replaced, binaries (icon.ico) byte-for-byte */
function copyTree(src, dest, vars) {
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src)) {
    const from = join(src, entry)
    // In the template it is named gitignore: npm pack never ships a .gitignore in the tarball;
    // the dot prefix is restored when the project lands
    const toName = entry === 'gitignore' ? '.gitignore' : entry.replaceAll('__APP_ID__', vars.id)
    const to = join(dest, toName)
    if (statSync(from).isDirectory()) {
      copyTree(from, to, vars)
    } else if (isTextFile(entry)) {
      writeFileSync(to, render(readFileSync(from, 'utf8'), vars), 'utf8')
    } else {
      cpSync(from, to)
    }
  }
}

function cli(argv) {
  const dir = argv[0]
  if (!dir || dir === '--help' || dir === '-h') {
    console.log(USAGE)
    return dir === undefined ? 1 : 0
  }
  const rest = argv.slice(1)
  let template = 'minimal'
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (arg === '--template') template = rest[++i]
    else throw new Error(`Unrecognized argument: ${arg}\n${USAGE}`)
  }
  if (!['minimal', 'todo'].includes(template)) {
    throw new Error(`No such template: ${template} (only minimal and todo exist today)\n${USAGE}`)
  }

  const target = resolve(process.cwd(), dir)
  const id = basename(target)
  if (!APP_ID_PATTERN.test(id)) {
    throw new Error(
      `Directory name "${id}" cannot be the app id: 1 to 32 characters, starting with a lowercase letter, ` +
        `then lowercase letters, digits and hyphens only. The display name accepts any characters — ` +
        `pick a compliant directory name and change name in src/app.ts.`
    )
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new Error(`${target} already exists and is not an empty directory; the scaffold will not write into it`)
  }

  const displayName = template === 'todo' ? 'Todo List' : id
  copyTree(join(TEMPLATES, template), target, { id, name: displayName })

  console.log(`Created ${template} project at ${target}`)
  console.log(`
Next steps (all run inside ${basename(target)}):
  npm install       install @airship/sdk, @airship/cli and react/vite
  npm run dev       open a window in dev mode — edit sources under src, refresh to see changes
  npm run start     run the built artifact directly, the same path as double-clicking the installed shortcut
  npm run pack      produce dist-apps/${id}.airship
  npm run installer produce the per-user installer (this machine needs NSIS first: winget install nsis.nsis)`)
  return 0
}

const selfPath = fileURLToPath(import.meta.url)
const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === selfPath
if (invokedDirectly) {
  try {
    process.exitCode = cli(process.argv.slice(2))
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e))
    process.exitCode = 1
  }
}
