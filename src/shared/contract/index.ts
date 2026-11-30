/**
 * The single entry point of @airship/contract.
 *
 * The contract layer is a leaf of the dependency graph: types, constants and
 * human-readable wording only, importing nothing else. Outside callers go through
 * this entry only and may not reach into files inside the package — the same rule
 * as for shared packages (I-6), blocked by tests/architecture.test.ts scanning the import graph.
 */
export * from './protocol.ts'
export * from './app.ts'
export * from './bridge.ts'
export * from './registryRules.ts'
export * from './packageRules.ts'
