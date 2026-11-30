/**
 * The face of `@airship/cli`: library use (in-repo callers like `code/pack-app.mjs`) takes everything
 * from here; for the command line see bin/airship.mjs.
 */

export { packPackage, collectEntries, renameWithRetry } from './lib/pack.mjs'
export { installerScript, nsisText, buildInstaller, extractWindowsIcon, findMakensis, readArchiveManifest } from './lib/installer.mjs'
export { readAppManifest, findAppManifestFile, installedSdkVersion } from './lib/manifest.mjs'
export { findRuntime, RUNTIME_EXE } from './lib/runtime.mjs'
export { locateApp, buildAndPack, compileBackend, copyIcons, runDev, runStart } from './lib/app-pipeline.mjs'
