/**
 * `@airship/sdk/testing` - the ground under app suites: an in-memory fake runtime plus a mounter.
 *
 * It lives in the SDK rather than in the runtime's test directory for two reasons:
 *   1. apps must not import the runtime (AP-013), and neither may their suites - otherwise
 *      "the package owns itself" is false inside the tests;
 *   2. after an outside author copies the template out, installing `@airship/sdk` should hand over the
 *      same stand-in, so what he tests - "the Chinese sentence the user sees when settings was never
 *      declared" - is the same sentence this repository tests.
 *
 * The stand-in implements only methods that exist on the real API surface: something missing has to
 * shout, optional chaining must not swallow it into a no-op.
 */

export { TestAirship, type BackendCtl } from './testAirship.ts'
export { mountUi, type ClipboardRecorder, type Mount, type MountOptions } from './mount.tsx'
