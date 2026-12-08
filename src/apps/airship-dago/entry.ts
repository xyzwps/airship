import type { AirshipAppOptions } from '@airship/sdk'
import { app } from './app'
import DagogoApp from './DagogoApp'

/**
 * What this window mounts, declared once.
 *
 * `main.tsx` hands it to `createAirshipApp` and the cases mount the same object through `AirshipRoot`,
 * so "Dago draws its own title bar" cannot drift apart between the product and its suite - and a suite
 * that reads the product's own shape is the only way DG-031 can say the host bar is absent.
 */
export const entry: AirshipAppOptions = {
  meta: app,
  component: DagogoApp,
  customTitlebar: true
}
