# Version numbering

The project currently has three groups of versions:

1. Runtime: the root `package.json` and `src/runtime/package.json` stay in lockstep — they are the same
   release artifact and must read the same number.
2. Base packages on the npm line: `@airship/contract` and `@airship/cli`. They evolve together with a shared
   version number.
3. App packages: each directory under `src/apps` keeps its own version and evolves independently; shipping one
   app must not bump the runtime or the base packages.

When we say "bump the version" without further specification, we mean bumping the patch number, never the
major or minor.

The `0.5.0-snapshot` line is the development line for the 0.5 model (standard Electron apps + builder + shared
runtime; no SDK).
