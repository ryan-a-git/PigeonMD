import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { ensureHome, loadManifest, syncPlan, ssotHome } from '../src/index.ts'

async function freshDir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'pigeonmd-init-'))
}

describe('ensureHome', () => {
  it('creates the full SSOT skeleton on an empty directory', async () => {
    const home = await freshDir()
    const { created } = await ensureHome(home)
    expect(created).toBe(true)
    expect(existsSync(path.join(home, 'skills'))).toBe(true)
    expect(existsSync(path.join(home, 'manifest.yaml'))).toBe(true)
    expect(existsSync(path.join(home, 'projects.yaml'))).toBe(true)
    expect(existsSync(path.join(home, '.gitignore'))).toBe(true)
    expect(existsSync(path.join(home, '.git'))).toBe(true)

    const manifest = await loadManifest(home)
    expect(Object.keys(manifest.targets)).toContain('claude')
    expect(Object.keys(manifest.targets)).toContain('zcode')

    const plan = await syncPlan(home)
    expect(plan.clean).toBe(true) // no routing -> nothing to do, no crash
  })

  it('is idempotent — never overwrites an existing manifest', async () => {
    const home = await freshDir()
    await ensureHome(home)
    const edited = "# hand-edited\n" + await readFile(path.join(home, 'manifest.yaml'), 'utf8')
    await writeFile(path.join(home, 'manifest.yaml'), edited)

    const { created } = await ensureHome(home)
    expect(created).toBe(false)
    expect(await readFile(path.join(home, 'manifest.yaml'), 'utf8')).toBe(edited)
  })

  it('uses the PigeonMD home unless explicitly overridden', async () => {
    const root = await freshDir()
    vi.stubEnv('PIGEONMD_HOME', undefined)
    try {
      expect(ssotHome()).toBe(path.join(os.homedir(), '.pigeonmd'))
      vi.stubEnv('PIGEONMD_HOME', root)
      expect(ssotHome()).toBe(root)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
