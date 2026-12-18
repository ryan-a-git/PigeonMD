import { copyFile, lstat, mkdir, readFile, readlink, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { loadManifest, saveManifest, canonicalSlug } from './manifest.ts'
import { expandTilde, skillsDir } from './env.ts'
import { scanTarget } from './scanner.ts'
import { bakify } from './promote.ts'
import { withLock } from './lock.ts'
import { gitCommit } from './git.ts'
import { exists } from './util.ts'
import type { Manifest } from './schemas.ts'

export type SyncAction =
  | { kind: 'link'; target: string; dirName: string; slug: string }
  | { kind: 'cutover'; target: string; dirName: string; slug: string }
  | { kind: 'unlink'; target: string; dirName: string; slug: string; reason: 'unrouted' | 'orphan' }

export interface SyncPlan {
  actions: SyncAction[]
  clean: boolean
}

/**
 * Reconcile every target with manifest routing. Removal only ever touches
 * symlinks that resolve into the SSOT (or copies pigeonmd wrote) — real dirs
 * and files are only ever .bak'd, never deleted. Replaces nothing outside skills
 * the SSOT owns.
 */
export async function syncPlan(home: string): Promise<SyncPlan> {
  const manifest = await loadManifest(home)
  const actions: SyncAction[] = []

  for (const [key, def] of Object.entries(manifest.targets)) {
    if (!def.enabled) continue
    const scan = await scanTarget(key, def, home)
    const targetPath = path.resolve(expandTilde(def.path))

    // existing links
    for (const link of scan.managed) {
      const routed = (manifest.routing[link.slug] ?? []).includes(key)
      if (!routed) {
        actions.push({
          kind: 'unlink',
          target: key,
          dirName: link.dirName,
          slug: link.slug,
          reason: 'unrouted',
        })
      }
    }
    for (const orphan of scan.orphans) {
      const dest = await readlink(path.join(scan.path, orphan))
      const slug = path.basename(path.resolve(scan.path, dest))
      actions.push({ kind: 'unlink', target: key, dirName: orphan, slug, reason: 'orphan' })
    }

    // routed skills not yet linked
    const linkedSlugs = new Set(scan.managed.map((m) => m.slug))
    for (const [slug, targets] of Object.entries(manifest.routing)) {
      if (!targets.includes(key)) continue
      const skillDir = path.join(skillsDir(home), slug)
      if (!(await exists(skillDir))) continue // routing points at a deleted skill — deleteSkill cleans this up

      if (def.mode === 'copy') {
        // a copy counts as linked only while it still matches the SSOT; a stale one is
        // rewritten in place, a foreign file in the slot is .bak'd first
        const existing = scan.managed.find((m) => m.slug === slug)
        const dirName = existing?.dirName ?? `${slug}.md`
        const file = path.join(targetPath, dirName)
        if (await sameContent(file, path.join(skillDir, 'SKILL.md'))) continue
        const st = await lstat(file).catch(() => null)
        actions.push(st !== null && !existing ? { kind: 'cutover', target: key, dirName, slug } : { kind: 'link', target: key, dirName, slug })
        continue
      }
      if (linkedSlugs.has(slug)) continue

      const { findReplaceCandidates } = await import('./scanner.ts')
      const first = (await findReplaceCandidates(scan, manifest, slug))[0]
      if (!first) {
        actions.push({ kind: 'link', target: key, dirName: slug, slug })
      } else if (first.kind === 'real') {
        actions.push({ kind: 'cutover', target: key, dirName: first.name, slug })
      } else {
        actions.push({ kind: 'link', target: key, dirName: first.name, slug }) // replaces the existing symlink
      }
    }
  }
  return { actions, clean: actions.length === 0 }
}

export interface SyncResult {
  applied: SyncAction[]
  commit: string
}

export async function syncApply(home: string): Promise<SyncResult> {
  return withLock(home, async () => {
    const plan = await syncPlan(home)
    const manifest = await loadManifest(home)
    await applyActions(home, plan.actions, manifest)

    let commit = 'no changes'
    if (plan.actions.length > 0) {
      const res = await gitCommit(home, `pigeonmd: sync (${plan.actions.length} change${plan.actions.length === 1 ? '' : 's'})`)
      commit = res.committed ? 'committed' : res.message
    }
    return { applied: plan.actions, commit }
  })
}

/**
 * Apply plan actions to the filesystem. Caller must already hold the lock and
 * pass the manifest the plan was computed against (target paths are resolved
 * from it). Shared by full `syncApply`, per-skill routing updates, and promote.
 * Returns the `.bak` cutovers it made.
 */
export async function applyActions(
  home: string,
  actions: SyncAction[],
  manifest: Manifest,
): Promise<{ target: string; bakName: string }[]> {
  const backups: { target: string; bakName: string }[] = []
  for (const action of actions) {
    const def = manifest.targets[action.target]
    if (!def) continue
    const tp = path.resolve(expandTilde(def.path))
    const p = path.join(tp, action.dirName)

    if (action.kind === 'unlink') {
      const st = await lstat(p).catch(() => null)
      if (st?.isSymbolicLink()) await rm(p)
      else if (def.mode === 'copy' && st?.isFile()) await rm(p)
    } else if (def.mode === 'copy') {
      await mkdir(tp, { recursive: true })
      const st = await lstat(p).catch(() => null)
      if (st?.isSymbolicLink()) await rm(p)
      else if (st?.isDirectory() || (action.kind === 'cutover' && st !== null)) {
        backups.push({ target: action.target, bakName: await bakify(tp, action.dirName) })
      }
      await copyFile(path.join(skillsDir(home), action.slug, 'SKILL.md'), p)
    } else {
      await mkdir(tp, { recursive: true })
      const st = await lstat(p).catch(() => null)
      if (st?.isSymbolicLink()) await rm(p)
      else if (st?.isDirectory()) backups.push({ target: action.target, bakName: await bakify(tp, action.dirName) })
      await symlink(path.join(skillsDir(home), action.slug), p)
    }
  }
  return backups
}

/** Byte-equal file contents; false when either is missing or unreadable. */
async function sameContent(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([readFile(a).catch(() => null), readFile(b).catch(() => null)])
  return x !== null && y !== null && x.equals(y)
}
