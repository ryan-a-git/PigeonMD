import { lstat, readdir, readFile, readlink, stat } from 'node:fs/promises'
import path from 'node:path'
import { canonicalSlug, loadManifest } from './manifest.ts'
import { expandTilde, skillsDir } from './env.ts'
import { parseSkillDoc, readSkillMeta, slugify, type SkillMeta } from './skillfs.ts'
import type { Manifest, TargetMode } from './schemas.ts'

export interface UnmanagedSkill extends SkillMeta {
  dirName: string
}

export interface ManagedLink {
  /** On-disk entry name: `<slug>` for a symlink target, `<slug>.md` for a copy target. */
  dirName: string
  slug: string
  ok: boolean // the linked SSOT skill still exists
}

export interface BackupEntry {
  dirName: string
  originalName: string
  backedUpAt: string
}

export interface ExternalLink {
  dirName: string
  dest: string
}

export interface TargetScan {
  key: string
  path: string
  enabled: boolean
  exists: boolean
  managed: ManagedLink[]
  unmanaged: UnmanagedSkill[]
  backups: BackupEntry[]
  orphans: string[] // broken links resolving into the SSOT
  external: ExternalLink[] // symlinks pointing outside the SSOT (e.g. hand-made dedup links)
  inert: string[] // real dirs without SKILL.md (ignored by harnesses)
}

export interface DuplicateMember {
  target: string
  dirName: string
  hash: string
  fileCount: number
}

export interface DuplicateGroup {
  slug: string
  members: DuplicateMember[]
  diverged: boolean
  ssotHas: boolean
}

export interface ScanResult {
  home: string
  targets: TargetScan[]
  duplicates: DuplicateGroup[]
}

const BAK_RE = /^(.*)\.bak(\.\d+)?$/

export function isBackupName(name: string): boolean {
  return BAK_RE.test(name)
}

/** True when an unmanaged skill belongs to a slug — via folder name, alias, or frontmatter name. */
export function unmanagedMatchesSlug(
  u: UnmanagedSkill,
  manifest: Manifest,
  slug: string,
): boolean {
  if (canonicalSlug(manifest, u.dirName) === slug) return true
  if (u.frontmatter) {
    const fmSlug = slugify(u.frontmatter.name)
    if (fmSlug === slug || canonicalSlug(manifest, u.frontmatter.name) === slug) return true
  }
  return false
}

/** True when an external symlink effectively serves a slug (link name or the skill it points at). */
export async function externalMatchesSlug(
  e: ExternalLink,
  manifest: Manifest,
  slug: string,
): Promise<boolean> {
  if (canonicalSlug(manifest, e.dirName) === slug) return true
  const meta = await readSkillMeta(e.dest) // missing dest -> empty meta, frontmatter null
  if (meta.frontmatter) {
    const fmSlug = slugify(meta.frontmatter.name)
    if (fmSlug === slug || canonicalSlug(manifest, meta.frontmatter.name) === slug) return true
  } else if (meta.files.length > 0) {
    return canonicalSlug(manifest, path.basename(e.dest)) === slug
  }
  return false
}

export interface ReplaceCandidate {
  name: string
  kind: 'real' | 'link'
}

/**
 * Ordered dir names at a target that should give way for a slug: real skills
 * matched by folder/alias/frontmatter name first (they get .bak'd), then
 * symlinked names (replaced in place — a link is not data).
 */
export async function findReplaceCandidates(
  scan: TargetScan,
  manifest: Manifest,
  slug: string,
): Promise<ReplaceCandidate[]> {
  const out: ReplaceCandidate[] = []
  const seen = new Set<string>()
  for (const u of scan.unmanaged) {
    if (!seen.has(u.dirName) && unmanagedMatchesSlug(u, manifest, slug)) {
      out.push({ name: u.dirName, kind: 'real' })
      seen.add(u.dirName)
    }
  }
  const aliasNames = Object.entries(manifest.aliases)
    .filter(([, canonical]) => canonical === slug)
    .map(([alias]) => alias)
  for (const name of [slug, ...aliasNames]) {
    if (!seen.has(name) && scan.orphans.includes(name)) {
      out.push({ name, kind: 'link' })
      seen.add(name)
    }
  }
  for (const e of scan.external) {
    if (!seen.has(e.dirName) && (await externalMatchesSlug(e, manifest, slug))) {
      out.push({ name: e.dirName, kind: 'link' })
      seen.add(e.dirName)
    }
  }
  return out
}

export function backupOriginalName(name: string): string {
  return BAK_RE.exec(name)![1]!
}

export async function scanTarget(
  key: string,
  def: { path: string; enabled: boolean; mode?: TargetMode },
  home: string,
): Promise<TargetScan> {
  const targetPath = path.resolve(expandTilde(def.path))
  const result: TargetScan = {
    key,
    path: targetPath,
    enabled: def.enabled,
    exists: false,
    managed: [],
    unmanaged: [],
    backups: [],
    orphans: [],
    external: [],
    inert: [],
  }
  const ssotSkills = skillsDir(home)
  // copy targets hold plain `<slug>.md` files; a file is ours when its frontmatter names an SSOT skill
  let copyManifest: Manifest | null = null
  if (def.mode === 'copy') copyManifest = await loadManifest(home)

  let entries
  try {
    entries = await readdir(targetPath, { withFileTypes: true })
    result.exists = true
  } catch {
    return result
  }

  for (const entry of entries) {
    const entryPath = path.join(targetPath, entry.name)
    let st
    try {
      st = await lstat(entryPath)
    } catch {
      continue
    }

    if (copyManifest !== null && st.isFile()) {
      if (isBackupName(entry.name)) {
        result.backups.push({
          dirName: entry.name,
          originalName: backupOriginalName(entry.name),
          backedUpAt: st.mtime.toISOString(),
        })
        continue
      }
      if (entry.name.endsWith('.md')) {
        const raw = await readFile(entryPath, 'utf8').catch(() => null)
        const name = raw === null ? null : parseSkillDoc(raw)?.frontmatter.name
        if (name) {
          const slug = canonicalSlug(copyManifest, slugify(name))
          if (await exists(path.join(ssotSkills, slug))) {
            result.managed.push({ dirName: entry.name, slug, ok: true })
          }
        }
      }
      continue
    }

    if (st.isSymbolicLink()) {
      const dest = path.resolve(targetPath, await readlink(entryPath))
      if (dest.startsWith(ssotSkills + path.sep) || dest === ssotSkills) {
        const slug = path.basename(dest)
        const ok = await exists(dest)
        if (ok) result.managed.push({ dirName: entry.name, slug, ok: true })
        else result.orphans.push(entry.name)
      } else {
        result.external.push({ dirName: entry.name, dest })
      }
      continue
    }

    if (!st.isDirectory()) continue

    if (isBackupName(entry.name)) {
      const files = await readSkillMeta(entryPath)
      if (files.files.includes('SKILL.md.bak') || files.files.includes('SKILL.md')) {
        result.backups.push({
          dirName: entry.name,
          originalName: backupOriginalName(entry.name),
          backedUpAt: st.mtime.toISOString(),
        })
      }
      continue
    }

    const meta = await readSkillMeta(entryPath)
    if (meta.hasSkillMd) {
      result.unmanaged.push({ ...meta, dirName: entry.name })
    } else {
      result.inert.push(entry.name) // real dir without SKILL.md — harnesses ignore it
    }
  }
  return result
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

/** Full read-only inventory: targets, ownership classes, backups, duplicate groups. */
export async function scanAll(home: string): Promise<ScanResult> {
  const manifest = await loadManifest(home)
  const targets: TargetScan[] = []
  for (const [key, def] of Object.entries(manifest.targets)) {
    targets.push(await scanTarget(key, def, home))
  }

  // duplicate groups over enabled, existing targets — unmanaged skills only.
  // A skill matches a slug via its folder name OR its frontmatter name (the
  // real-world case: ~/.zcode/skills/frontend contains name: front-end-design).
  const bySlug = new Map<string, DuplicateMember[]>()
  const canonKey = (dirName: string): string => canonicalSlug(manifest, dirName)
  for (const t of targets) {
    if (!t.enabled || !t.exists) continue
    for (const s of t.unmanaged) {
      const key = canonKey(s.dirName)
      const list = bySlug.get(key) ?? []
      list.push({ target: t.key, dirName: s.dirName, hash: s.hash, fileCount: s.files.length })
      bySlug.set(key, list)

      const fmKey = s.frontmatter ? slugify(s.frontmatter.name) : null
      if (fmKey && fmKey !== key) {
        const fmList = bySlug.get(fmKey) ?? []
        if (!fmList.some((m) => m.target === t.key && m.dirName === s.dirName)) {
          fmList.push({ target: t.key, dirName: s.dirName, hash: s.hash, fileCount: s.files.length })
          bySlug.set(fmKey, fmList)
        }
      }
    }
  }

  const ssotSkills = skillsDir(home)
  const duplicates: DuplicateGroup[] = []
  for (const [slug, members] of bySlug) {
    duplicates.push({
      slug,
      members,
      diverged: new Set(members.map((m) => m.hash)).size > 1,
      ssotHas: await exists(path.join(ssotSkills, slug)),
    })
  }
  duplicates.sort((a, b) => b.members.length - a.members.length || a.slug.localeCompare(b.slug))
  return { home, targets, duplicates }
}

/** Well-known harness skill dirs not yet present in the manifest. */
export const WELL_KNOWN_TARGETS: Record<string, { path: string; mode?: TargetMode }> = {
  zcode: { path: '~/.zcode/skills' },
  claude: { path: '~/.claude/skills' },
  codex: { path: '~/.codex/skills' },
  cursor: { path: '~/.cursor/skills' },
  gemini: { path: '~/.gemini/skills' },
  opencode: { path: '~/.config/opencode/skills' },
  agents: { path: '~/.agents/skills' },
  // T3 Code's GLM agent reads ~/.claude/commands/*.md and skips symlinks, so its skills go there as copies
  t3code: { path: '~/.claude/commands', mode: 'copy' },
}

export async function discoverTargets(
  manifest: Manifest,
): Promise<{ key: string; path: string; mode?: TargetMode }[]> {
  const out: { key: string; path: string; mode?: TargetMode }[] = []
  for (const [key, t] of Object.entries(WELL_KNOWN_TARGETS)) {
    if (key in manifest.targets) continue
    if (await exists(path.resolve(expandTilde(t.path)))) out.push({ key, path: t.path, mode: t.mode })
  }
  return out
}
