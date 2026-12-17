import { installApp, launchApp, uninstallApp, upgradeRuntime } from './storeOps'
import { listInstalled, loadTap, type BackendEnv } from './tapOps'

export type { BackendEnv, InstalledApp, Inventory, TapData } from './tapOps'
export type { InstallResult } from './storeOps'

export async function handle(method: string, payload: unknown, env: BackendEnv): Promise<unknown> {
  const args = (payload ?? {}) as { source?: unknown; id?: unknown }
  switch (method) {
    case 'tap:load':
      return loadTap(args.source, env)
    case 'inventory:list':
      return listInstalled(env)
    case 'app:install':
      return installApp(args.source, args.id, env)
    case 'app:uninstall':
      return uninstallApp(args.id, env)
    case 'app:launch':
      return launchApp(args.id, env)
    case 'runtime:upgrade':
      return upgradeRuntime(args.source, env)
    default:
      throw new Error(`unknown backend method: ${method}`)
  }
}
