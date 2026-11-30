#!/usr/bin/env node
/**
 * The airship packager (in-repo adapter) — turns an already-built output directory into `<id>.airship`.
 *
 * The pipeline itself lives in @airship/cli (src/cli/lib/pack.mjs); external authors and this entry run
 * the same judgment, including the same `icon.ico`: it is stored in the app directory, carried into the
 * build output by the build step, and never format-converted at pack time.
 *
 * The judgment lives only in @airship/contract: the old state of "Node cannot resolve this repo's TS, so
 * each side wrote its own copy and tests pinned them equal" retired together with contract's dist. The
 * old-name exports below only keep an interface alive for the test cases and build-apps.mjs.
 *
 * Usage:
 *   node code/pack-app.mjs --src <build output dir> --manifest <manifest.json> --out <package root dir>
 */

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { packPackage } from '@airship/cli/pack'
import {
  APP_ID_PATTERN,
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  SCHEMA_VERSION,
  WINDOWS_ICON_NAME,
  idShapeProblem,
  isInsidePackagePath,
  packageLayoutProblems,
  packageManifestProblems,
  referenceProblems
} from '@airship/contract'

// Old export names kept for the test cases and build-apps.mjs — the judgment is the contract's copy, there is no longer a pair to pin equal.
export {
  APP_ID_PATTERN,
  MANIFEST_NAME,
  PACKAGE_SUFFIX,
  SCHEMA_VERSION,
  WINDOWS_ICON_NAME,
  idShapeProblem,
  isInsidePackagePath,
  referenceProblems
}
export const manifestProblems = (manifest) => packageManifestProblems(manifest)
export const layoutProblems = ({ fileNames, manifest }) => packageLayoutProblems(manifest, fileNames)

/** Produce one package: the pipeline lives in @airship/cli, this repo-level layer is only its entry — the icon arrives already prepared with the app directory */
export function pack(options) {
  return packPackage(options)
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--src') out.srcDir = argv[++i]
    else if (arg === '--out') out.outRoot = argv[++i]
    else if (arg === '--manifest') out.manifestPath = argv[++i]
    else throw new Error(`Unrecognized argument: ${arg} (the packager only takes --src / --manifest / --out)`)
  }
  return out
}

function cli() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.srcDir || !args.outRoot) {
    throw new Error('usage: node code/pack-app.mjs --src <build output dir> --manifest <manifest.json> --out <package root dir>')
  }
  const manifestText = args.manifestPath ? readFileSync(resolve(args.manifestPath), 'utf8') : undefined
  const { file } = pack({ srcDir: resolve(args.srcDir), outRoot: resolve(args.outRoot), manifestText })
  console.log(`packed: ${file}`)
}

// Run directly and it enters the CLI; imported by a test case and it does nothing (same arrangement as make-app-installer.mjs).
// Recognize our own file path, not cwd — judging by a cwd-joined path would make a run from another directory silently do nothing.
const selfPath = fileURLToPath(import.meta.url)
const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(selfPath)
if (invokedDirectly) {
  try {
    cli()
  } catch (e) {
    // report the human-readable lines only, never mix in the call stack — this output must stay readable in just's logs
    console.error(String(e instanceof Error ? e.message : e))
    process.exitCode = 1
  }
}
