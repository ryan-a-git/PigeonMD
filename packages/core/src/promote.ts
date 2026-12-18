import { cp, lstat, mkdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { canonicalSlug, loadManifest, saveManifest } from './manifest.ts'
import { expandTilde, skillsDir } from './env.ts'
import { dirHash } from './skillfs.ts'
import { PigeonMDError } from './errors.ts'
import { withLock } from './lock.ts'
import { gitCommit } from './git.ts'
import { exists } from './util.ts'
import type { Manifest, TargetMode } from './schemas.ts'
import type { SyncAction } from './sync.ts'

/**
 * Cutover: preserve an existing real skill dir in place as an inert backup,
 * then let the caller place the symlink. Both the folder AND the inner
 * SKILL.md are renamed — with no SKILL.md inside, harnesses ignore it
 * (they discover skills by looking for a SKILL.md in each folder), so the
 * backup can't collide with or shadow the canonical skill.
 */
export async function bakify(targetPath: string, name: string): Promise<string> {
  let bakName = `${name}.bak`
  let n = 2
  while (await exists(path.join(targetPath, bakName))) bakName = `${name}.bak.${n++}`
  await rename(path.join(targetPath, name), path.join(targetPath, bakName))

  const skillMd = path.join(targetPath, bakName, 'SKILL.md')
  if (await exists(skillMd)) {
    let fmBak = 'SKILL.md.bak'
    let m = 2
    while (await exists(path.join(targetPath, bakName, fmBak))) fmBak = `SKILL.md.bak.${m++}`
    await rename(skillMd, path.join(targetPath, bakName, fmBak))
  }
  return bakName
}

async function realDir(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isDirectory()
  } catch {
    return false
  }
}

/** Which existing dir name at this target should give way for a slug — real dirs get .bak'd, symlinks get replaced. */
async function findReplaceName(
  home: string,
  key: string,
  def: { path: string; enabled: boolean; mode?: TargetMode },
  slug: string,
  manifest: Manifest,
): Promise<{ name: string; real: boolean }> {
  const { scanTarget, findReplaceCandidates } = await import('./scanner.ts')
  if (def.mode === 'copy') {
    // a copy target holds <slug>.md; a file there that isn't ours gives way (kept as .bak)
    const scan = await scanTarget(key, def, home)
    const ours = scan.managed.some((m) => m.slug === slug)
    return { name: `${slug}.md`, real: !ours && (await exists(path.join(path.resolve(expandTilde(def.path)), `${slug}.md`))) }
  }
  const scan = await scanTarget(key, def, home)
  const first = (await findReplaceCandidates(scan, manifest, slug))[0]
  if (first) return { name: first.name, real: first.kind === 'real' }
  return { name: slug, real: false }
}

export interface PromotePreview {
  source: string
  dirName: string
  slug: string
  existsInSsot: boolean
  ssotDiffers: boolean | null
  duplicates: { target: string; dirName: string; sameContent: boolean; external?: boolean }[]
  linkedTargets: string[]
  suggestedTargets: string[]
  enabledTargets: string[]
  warnings: string[]
}

export async function promotePreview(
  home: string,
  source: string,
  dirName: string,
): Promise<PromotePreview> {
  const manifest = await loadManifest(home)
  const def = manifest.targets[source]
  if (!def) throw new PigeonMDError(`unknown target: ${source}`, 404)
  const targetPath = path.resolve(expandTilde(def.path))
  const srcDir = path.join(targetPath, dirName)
  if (!(await realDir(srcDir))) throw new PigeonMDError(`skill not found: ${source}/${dirName}`, 404)

  const slug = canonicalSlug(manifest, dirName)
  const srcHash = await dirHash(srcDir)
  const ssotDir = path.join(skillsDir(home), slug)
  const existsInSsot = await realDir(ssotDir)
  const ssotDiffers = existsInSsot ? (await dirHash(ssotDir)) !== srcHash : null

  const duplicates: PromotePreview['duplicates'] = []
  const linkedTargets: string[] = []
  const enabledTargets: string[] = []

  for (const [key, t] of Object.entries(manifest.targets)) {
    if (!t.enabled) continue
    enabledTargets.push(key)
    if (key === source) continue
    const tp = path.resolve(expandTilde(t.path))
    if (!(await exists(tp))) continue

    // already managed link to this slug?
    const { scanTarget, unmanagedMatchesSlug, externalMatchesSlug } = await import('./scanner.ts')
    const scan = await scanTarget(key, t, home)
    if (scan.managed.some((m) => m.slug === slug)) {
      linkedTargets.push(key)
      continue
    }
    for (const u of scan.unmanaged) {
      if (unmanagedMatchesSlug(u, manifest, slug)) {
        duplicates.push({ target: key, dirName: u.dirName, sameContent: u.hash === srcHash })
      }
    }
    for (const e of scan.external) {
      if (await externalMatchesSlug(e, manifest, slug)) {
        const { dirHash } = await import('./skillfs.ts')
        const destHash = (await dirHash(e.dest).catch(() => '')) ?? ''
        duplicates.push({ target: key, dirName: e.dirName, sameContent: destHash === srcHash, external: true })
      }
    }
  }

  const warnings: string[] = []
  if (existsInSsot && ssotDiffers) {
    warnings.push(
      `The SSOT already contains "${slug}" with different content. The SSOT version wins — this source copy will only be preserved as .bak.`,
    )
  }
  if (duplicates.length > 0) {
    warnings.push(
      `"${slug}" also exists on: ${duplicates.map((d) => `${d.target}/${d.dirName}${d.sameContent ? '' : ' (diverged)'}`).join(', ')}. Each will be backed up as .bak and replaced with a symlink to the shared version.`,
    )
  }
  if (slug !== dirName) {
    warnings.push(`Canonicalized as "${slug}" — alias "${dirName}" will be recorded in the manifest.`)
  }

  return {
    source,
    dirName,
    slug,
    existsInSsot,
    ssotDiffers,
    duplicates,
    linkedTargets,
    suggestedTargets: [source, ...duplicates.map((d) => d.target)],
    enabledTargets,
    warnings,
  }
}

export interface PromoteResult {
  slug: string
  copiedToSsot: boolean
  links: { target: string; dirName: string }[]
  backups: { target: string; bakName: string }[]
  aliasesRecorded: string[]
  commit: string
}

export async function promoteExecute(
  home: string,
  source: string,
  dirName: string,
  requestedTargets?: string[],
): Promise<PromoteResult> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const def = manifest.targets[source]
    if (!def) throw new PigeonMDError(`unknown target: ${source}`, 404)
    const targetPath = path.resolve(expandTilde(def.path))
    const srcDir = path.join(targetPath, dirName)
    if (!(await realDir(srcDir))) throw new PigeonMDError(`skill not found: ${source}/${dirName}`, 404)

    const slug = canonicalSlug(manifest, dirName)
    const ssotDir = path.join(skillsDir(home), slug)

    const preview = await promotePreview(home, source, dirName)
    const targets = requestedTargets ?? preview.suggestedTargets
    const unknown = targets.filter((t) => !(t in manifest.targets))
    if (unknown.length > 0) throw new PigeonMDError(`unknown target(s): ${unknown.join(', ')}`)

    // 1. canonical copy
    const copiedToSsot = !(await realDir(ssotDir))
    if (copiedToSsot) {
      await mkdir(ssotDir, { recursive: true })
      await cp(srcDir, ssotDir, { recursive: true })
    }

    // 2. aliases
    const aliasesRecorded: string[] = []
    if (dirName !== slug && manifest.aliases[dirName] !== slug) {
      manifest.aliases[dirName] = slug
      aliasesRecorded.push(dirName)
    }

    // 3. cutover + link per target — applyActions knows symlink vs copy targets
    const links: PromoteResult['links'] = []
    const actions: SyncAction[] = []
    for (const key of targets) {
      const t = manifest.targets[key]!
      if (!t.enabled) continue
      const replace = await findReplaceName(home, key, t, slug, manifest)
      if (t.mode !== 'copy' && replace.name !== slug && manifest.aliases[replace.name] !== slug) {
        manifest.aliases[replace.name] = slug
        aliasesRecorded.push(replace.name)
      }
      actions.push({ kind: replace.real ? 'cutover' : 'link', target: key, dirName: replace.name, slug })
      links.push({ target: key, dirName: replace.name })
    }
    const { applyActions } = await import('./sync.ts')
    const backups = await applyActions(home, actions, manifest)

    // 4. routing (union — never silently drops existing targets)
    manifest.routing[slug] = [...new Set([...(manifest.routing[slug] ?? []), ...targets])]
    await saveManifest(home, manifest)

    // 5. commit
    const commit = await gitCommit(home, `skill: promote ${slug} from ${source}`)
    return {
      slug,
      copiedToSsot,
      links,
      backups,
      aliasesRecorded,
      commit: commit.committed ? 'committed' : commit.message,
    }
  })
}
