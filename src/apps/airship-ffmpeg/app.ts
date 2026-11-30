import type { AppMeta } from '@airship/contract'

export const app: AppMeta = {
  name: 'FFmpeg',
  description: 'FFmpeg orchestration console: pick streams, build the chain, review the command, run the queue',
  // The console controls its own whitespace; no runtime-supplied content padding wanted
  flush: true,
}
