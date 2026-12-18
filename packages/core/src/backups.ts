import { lstat, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { canonicalSlug, loadManifest, saveManifest } from './manifest.ts'
import { expandTilde } from './env.ts'
import { backupOriginalName, isBackupName } from './scanner.ts'
import { PigeonMDError, notFound } from './errors.ts'
import { withLock } from './lock.ts'
import { gitCommit } from './git.ts'

export async function restoreBackup(
  home: string,
  targetKey: string,
  bakName: string,
): Promise<{ restored: string }> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const def = manifest.targets[targetKey]
    if (!def) throw notFound(`target ${targetKey}`)
    const targetPath = path.resolve(expandTilde(def.path))
    const bakDir = path.join(targetPath, bakName)
    if (!isBackupName(bakName) || !(await lstat(bakDir).catch(() => null))) {
      throw notFound(`backup ${targetKey}/${bakName}`)
    }

    const originalName = backupOriginalName(bakName)
    const slug = canonicalSlug(manifest, originalName)
    const dest = path.join(targetPath, originalName)

    const st = await lstat(dest).catch(() => null)
    if (st?.isSymbolicLink() || (def.mode === 'copy' && st?.isFile())) {
      await rm(dest) // a link, or a copy pigeonmd wrote, is not data
    } else if (st !== null) {
      throw new PigeonMDError(
        `refusing to restore over an existing real directory: ${originalName}`,
        409,
      )
    }

    await rename(bakDir, dest)
    const fmBak = path.join(dest, 'SKILL.md.bak')
    if ((await existsFile(fmBak)) && !(await existsFile(path.join(dest, 'SKILL.md')))) {
      await rename(fmBak, path.join(dest, 'SKILL.md'))
    }

    if ((manifest.routing[slug] ?? []).includes(targetKey)) {
      manifest.routing[slug] = manifest.routing[slug]!.filter((t) => t !== targetKey)
      await saveManifest(home, manifest)
    }
    await gitCommit(home, `skill: restore ${originalName} on ${targetKey}`)
    return { restored: originalName }
  })
}

export async function deleteBackup(
  home: string,
  targetKey: string,
  bakName: string,
): Promise<void> {
  await withLock(home, async () => {
    const manifest = await loadManifest(home)
    const def = manifest.targets[targetKey]
    if (!def) throw notFound(`target ${targetKey}`)
    const targetPath = path.resolve(expandTilde(def.path))
    const bakDir = path.join(targetPath, bakName)
    if (!isBackupName(bakName) || !(await lstat(bakDir).catch(() => null))) {
      throw notFound(`backup ${targetKey}/${bakName}`)
    }
    await rm(bakDir, { recursive: true, force: true })
    await gitCommit(home, `skill: delete backup ${bakName} on ${targetKey}`)
  })
}

async function existsFile(p: string): Promise<boolean> {
  return (await lstat(p).catch(() => null)) !== null
}
