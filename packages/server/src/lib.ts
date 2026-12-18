/**
 * Library entry for embedding pigeonmd (Electron desktop app, tests).
 * The CLI entry (cli.ts) self-runs; this module has no import side effects.
 */
import type { Server } from 'node:http'
import { createApp } from './app.ts'
import { ensureHome, ssotHome } from '@pigeonmd/core'

export { createApp } from './app.ts'
export { ensureHome, ssotHome } from '@pigeonmd/core'

export interface RunningServer {
  port: number
  url: string
  close: () => Promise<void>
}

/** Ensure the SSOT home exists, then serve the app on localhost. */
export async function startServer(opts: { port?: number } = {}): Promise<RunningServer> {
  const home = ssotHome()
  await ensureHome(home)
  const app = createApp()
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(opts.port ?? 0, '127.0.0.1', () => resolve(s))
  })
  const addr = server.address()
  if (addr === null || typeof addr !== 'object') throw new Error('pigeonmd server failed to bind')
  const port = addr.port
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  }
}
