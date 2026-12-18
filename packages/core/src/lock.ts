import { mkdir, rm, writeFile } from 'node:fs/promises'
import { PigeonMDError } from './errors.ts'
import { stateDir } from './env.ts'

const STALE_MS = 120_000
const LOCK_NAME = '.lock'

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Advisory lock around all mutating PigeonMD operations, so the web UI and
 * the CLI can never interleave a promote/sync halfway through each other.
 */
export async function withLock<T>(home: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(stateDir(home), { recursive: true })
  const lockPath = `${stateDir(home)}/${LOCK_NAME}`

  const acquire = async (): Promise<boolean> => {
    try {
      await writeFile(lockPath, `${process.pid} ${new Date().toISOString()}\n`, { flag: 'wx' })
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      return false
    }
  }

  if (!(await acquire())) {
    // stale holder? (dead pid or older than STALE_MS)
    let stale = true
    try {
      const { readFile } = await import('node:fs/promises')
      const [pidRaw, tsRaw] = (await readFile(lockPath, 'utf8')).trim().split(' ')
      const age = Date.now() - Date.parse(tsRaw ?? '')
      if (pidAlive(Number(pidRaw)) && age < STALE_MS) stale = false
    } catch {
      // unreadable lock -> treat as stale
    }
    if (!stale) {
      throw new PigeonMDError(
        'another PigeonMD operation is in progress — try again in a moment',
        409,
      )
    }
    await rm(lockPath, { force: true })
    if (!(await acquire())) {
      throw new PigeonMDError('could not acquire the PigeonMD lock', 409)
    }
  }

  try {
    return await fn()
  } finally {
    await rm(lockPath, { force: true })
  }
}
