import { cp, mkdir, readFile, readlink, rm, unlink, writeFile } from 'node:fs/promises'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { loadManifest, saveManifest } from './manifest.ts'
import { skillsDir } from './env.ts'
import { lintDescription, normalizeTag, type SkillFrontmatter, type SkillSource } from './schemas.ts'
import { parseSkillDoc, serializeSkillDoc, slugify, listFiles, mtimeIso } from './skillfs.ts'
import { PigeonMDError, notFound } from './errors.ts'
import { withLock } from './lock.ts'
import { gitCommit } from './git.ts'
import { scanTarget } from './scanner.ts'
import { exists, safeRelPath } from './util.ts'
import { applyActions, syncPlan, type SyncResult } from './sync.ts'

/** Frontmatter provenance string -> null when absent or blank (whitespace-only). */
function provenanceOrNone(v: string | undefined): string | null {
  return v !== undefined && v.trim().length > 0 ? v : null
}

export interface SsotSkillSummary {
  slug: string
  name: string
  description: string
  author: string | null
  source: SkillSource | null
  link: string | null
  tags: string[]
  /** Library slugs this skill's body references — non-empty makes it a workflow. */
  uses: string[]
  /** Library slugs whose body references this skill. */
  usedBy: string[]
  routing: string[]
  fileCount: number
  updatedAt: string | null
  descriptionLint: { ok: boolean; message: string }
  /** `uses` entries not routed everywhere this skill is routed: target -> missing slugs. */
  routingLint: { target: string; missing: string[] }[]
}

/** Frontmatter tags, normalized and deduped (hand-written casing/spaces tolerated). */
export function tagsOf(fm: SkillFrontmatter | null): string[] {
  const out = new Set<string>()
  for (const raw of fm?.tags ?? []) {
    const t = normalizeTag(raw)
    if (t !== null) out.add(t)
  }
  return [...out].sort()
}

// ---------------------------------------------------------------- workflows

/**
 * Library slugs a body references. Matches `/slug` at a word boundary and
 * `Skill(slug)` / `Skill("slug")` / `Skill('slug')`; only slugs that exist in
 * the library count — prose like "/tmp" never matches.
 */
export function referencedSlugs(body: string, known: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  const slash = /(?:^|[^\w/.\-])\/([a-z0-9][a-z0-9-]*)(?![\w/.\-])/g
  for (const m of body.matchAll(slash)) {
    const slug = m[1]!
    if (known.has(slug)) out.add(slug)
  }
  const call = /\bSkill\(\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*\)/g
  for (const m of body.matchAll(call)) {
    const slug = m[1]!
    if (known.has(slug)) out.add(slug)
  }
  return [...out].sort()
}

/** `/foo` references in a body that match no library skill — surfaced as a lint, never written. */
export function unknownReferences(body: string, known: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  const call = /\bSkill\(\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*\)/g
  for (const m of body.matchAll(call)) {
    if (!known.has(m[1]!)) out.add(m[1]!)
  }
  return [...out].sort()
}

/**
 * Rewrite a SKILL.md so its `uses` frontmatter equals the slugs its body
 * references (self excluded). Returns the text unchanged when it is
 * unparsable or already correct. The key is removed when nothing is referenced.
 */
export function withDerivedUses(text: string, slug: string, known: ReadonlySet<string>): string {
  const doc = parseSkillDoc(text)
  if (doc === null) return text
  const uses = referencedSlugs(doc.body, known).filter((s) => s !== slug)
  const current = doc.frontmatter.uses ?? []
  const same = current.length === uses.length && current.every((v, i) => v === uses[i])
  if (same) return text
  const fm: Record<string, unknown> = { ...doc.frontmatter }
  if (uses.length > 0) fm.uses = uses
  else delete fm.uses
  return serializeSkillDoc({ frontmatter: fm as SkillFrontmatter, body: doc.body })
}

async function librarySlugs(home: string): Promise<Set<string>> {
  try {
    const entries = await readdir(skillsDir(home), { withFileTypes: true })
    return new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name))
  } catch {
    return new Set()
  }
}

export async function listSsotSkills(home: string): Promise<SsotSkillSummary[]> {
  const manifest = await loadManifest(home)
  const root = skillsDir(home)
  let slugs: string[] = []
  try {
    slugs = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
  const known = new Set(slugs)
  const out: SsotSkillSummary[] = []
  for (const slug of slugs) {
    const skillMd = path.join(root, slug, 'SKILL.md')
    const raw = await readFile(skillMd, 'utf8').catch(() => null)
    const doc = raw !== null ? parseSkillDoc(raw) : null
    const fm: SkillFrontmatter | null = doc?.frontmatter ?? null
    // derive live from the body (the frontmatter copy is refreshed on save)
    const uses = doc ? referencedSlugs(doc.body, known).filter((s) => s !== slug) : []
    out.push({
      slug,
      name: fm?.name ?? slug,
      description: fm?.description ?? '',
      author: provenanceOrNone(fm?.author),
      source: fm?.source ?? null,
      link: provenanceOrNone(fm?.link),
      tags: tagsOf(fm),
      uses,
      usedBy: [],
      routing: manifest.routing[slug] ?? [],
      fileCount: (await listFiles(path.join(root, slug))).length,
      updatedAt: await mtimeIso(skillMd),
      descriptionLint: lintDescription(fm?.description ?? ''),
      routingLint: [],
    })
  }
  const bySlug = new Map(out.map((s) => [s.slug, s]))
  for (const s of out) {
    for (const dep of s.uses) bySlug.get(dep)?.usedBy.push(s.slug)
    // a workflow routed to a target needs every step there too
    for (const target of s.routing) {
      const missing = s.uses.filter((dep) => !(bySlug.get(dep)?.routing ?? []).includes(target))
      if (missing.length > 0) s.routingLint.push({ target, missing })
    }
  }
  for (const s of out) s.usedBy.sort()
  return out.sort((a, b) => a.slug.localeCompare(b.slug))
}

/** Every tag in the library with its skill count, most used first. */
export async function listTags(home: string): Promise<{ tag: string; count: number }[]> {
  const counts = new Map<string, number>()
  for (const s of await listSsotSkills(home)) {
    for (const t of s.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export interface SsotSkillDetail {
  slug: string
  raw: string
  frontmatter: SkillFrontmatter | null
  files: { path: string; size: number }[]
  routing: string[]
  uses: string[]
  usedBy: string[]
  /** `Skill(x)` calls naming a slug that is not in the library. */
  unknownRefs: string[]
}

export async function getSsotSkill(home: string, slug: string): Promise<SsotSkillDetail> {
  const manifest = await loadManifest(home)
  const dir = path.join(skillsDir(home), slug)
  if (!(await exists(path.join(dir, 'SKILL.md')))) throw notFound(`skill ${slug}`)
  const raw = await readFile(path.join(dir, 'SKILL.md'), 'utf8')
  const files: { path: string; size: number }[] = []
  for (const rel of await listFiles(dir)) {
    files.push({ path: rel, size: (await readFile(path.join(dir, rel))).length })
  }
  const doc = parseSkillDoc(raw)
  const known = await librarySlugs(home)
  const summaries = await listSsotSkills(home)
  return {
    slug,
    raw,
    frontmatter: doc?.frontmatter ?? null,
    files,
    routing: manifest.routing[slug] ?? [],
    uses: doc ? referencedSlugs(doc.body, known).filter((s) => s !== slug) : [],
    usedBy: summaries.find((s) => s.slug === slug)?.usedBy ?? [],
    unknownRefs: doc ? unknownReferences(doc.body, known) : [],
  }
}

export async function saveSkillDoc(home: string, slug: string, text: string): Promise<void> {
  await withLock(home, async () => {
    const dir = path.join(skillsDir(home), slug)
    if (!(await exists(path.join(dir, 'SKILL.md')))) throw notFound(`skill ${slug}`)
    if (parseSkillDoc(text) === null) {
      throw new PigeonMDError(
        'SKILL.md must start with a `---` frontmatter block containing at least `name`',
      )
    }
    // `uses` is derived, never authored: refresh it from the body on every save
    const final = withDerivedUses(text, slug, await librarySlugs(home))
    await writeFile(path.join(dir, 'SKILL.md'), final, 'utf8')
    await gitCommit(home, `skill: update ${slug}`)
  })
}

/** Replace a skill's tags (normalized, deduped) without touching the rest of the doc. */
export async function setSkillTags(home: string, slug: string, tags: string[]): Promise<string[]> {
  return withLock(home, async () => {
    const file = path.join(skillsDir(home), slug, 'SKILL.md')
    if (!(await exists(file))) throw notFound(`skill ${slug}`)
    const raw = await readFile(file, 'utf8')
    const doc = parseSkillDoc(raw)
    if (doc === null) throw new PigeonMDError('SKILL.md frontmatter is unparsable — fix it in the editor first')
    const next = tagsOf({ name: doc.frontmatter.name, description: '', tags })
    const fm: Record<string, unknown> = { ...doc.frontmatter }
    if (next.length > 0) fm.tags = next
    else delete fm.tags
    await writeFile(file, serializeSkillDoc({ frontmatter: fm as SkillFrontmatter, body: doc.body }), 'utf8')
    await gitCommit(home, `skill: retag ${slug}`)
    return next
  })
}

export async function createSsotSkill(
  home: string,
  req: {
    name: string
    description: string
    body?: string
    slug?: string
    author?: string
    source?: SkillSource
    link?: string
    tags?: string[]
  },
): Promise<string> {
  const slug = req.slug ?? slugify(req.name)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new PigeonMDError(`invalid slug: ${slug} (lowercase letters, digits, dashes)`)
  }
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const dir = path.join(skillsDir(home), slug)
    if (await exists(dir)) throw new PigeonMDError(`skill already exists: ${slug}`, 409)

    await mkdir(dir, { recursive: true })
    // Provenance keys are written only when set: trimmed, empty string counts as unset.
    const frontmatter: SkillFrontmatter = { name: req.name, description: req.description }
    const author = req.author?.trim()
    if (author) frontmatter.author = author
    if (req.source) frontmatter.source = req.source
    const link = req.link?.trim()
    if (link) frontmatter.link = link
    const tags = tagsOf({ name: req.name, description: '', tags: req.tags ?? [] })
    if (tags.length > 0) frontmatter.tags = tags
    const doc = serializeSkillDoc({
      frontmatter,
      body: req.body?.trim().length ? `\n${req.body}\n` : `\n# ${req.name}\n\nTODO: write the skill.\n`,
    })
    await writeFile(path.join(dir, 'SKILL.md'), doc, 'utf8')

    if (manifest.defaults.new_skills === 'all') {
      manifest.routing[slug] = Object.entries(manifest.targets)
        .filter(([, t]) => t.enabled)
        .map(([k]) => k)
    } else {
      manifest.routing[slug] = []
    }
    await saveManifest(home, manifest)

    // defaults may route the new skill everywhere — materialize its links
    // now, exactly like a routing toggle does (updateRouting).
    const plan = await syncPlan(home)
    await applyActions(home, plan.actions.filter((a) => a.slug === slug), manifest)

    await gitCommit(home, `skill: add ${slug}`)
    return slug
  })
}

export async function deleteSsotSkill(home: string, slug: string): Promise<{ removed: string[] }> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const dir = path.join(skillsDir(home), slug)
    if (!(await exists(dir))) throw notFound(`skill ${slug}`)

    await rm(dir, { recursive: true, force: true })
    const removed: string[] = []
    for (const [key, def] of Object.entries(manifest.targets)) {
      if (!def.enabled) continue
      const scan = await scanTarget(key, def, home)
      // managed links to this slug (dest may linger until now)
      for (const link of scan.managed) {
        if (link.slug === slug) {
          await unlink(path.join(scan.path, link.dirName)).catch(() => {})
          removed.push(`${key}/${link.dirName}`)
        }
      }
      // dangling links whose destination was this skill
      for (const orphan of scan.orphans) {
        const dest = await readlink(path.join(scan.path, orphan)).catch(() => null)
        if (dest !== null && path.basename(path.resolve(scan.path, dest)) === slug) {
          await unlink(path.join(scan.path, orphan)).catch(() => {})
          removed.push(`${key}/${orphan}`)
        }
      }
    }
    delete manifest.routing[slug]
    await saveManifest(home, manifest)
    await gitCommit(home, `skill: remove ${slug}`)
    return { removed }
  })
}

export async function updateRouting(home: string, slug: string, targets: string[]): Promise<SyncResult> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    if (!(await exists(path.join(skillsDir(home), slug)))) throw notFound(`skill ${slug}`)
    const unknown = targets.filter((t) => !(t in manifest.targets))
    if (unknown.length > 0) throw new PigeonMDError(`unknown target(s): ${unknown.join(', ')}`)
    manifest.routing[slug] = [...new Set(targets)]
    await saveManifest(home, manifest)

    // A routing toggle must take effect on disk immediately — that IS the sync.
    // Only this skill's actions are applied; unrelated drift (orphans, other
    // skills) stays pending for the explicit reconcile (`syncApply`).
    const plan = await syncPlan(home)
    const applied = plan.actions.filter((a) => a.slug === slug)
    await applyActions(home, applied, manifest)

    const res = await gitCommit(home, `skill: reroute ${slug}`)
    return { applied, commit: res.committed ? 'committed' : res.message }
  })
}

export async function writeSkillFile(
  home: string,
  slug: string,
  rel: string,
  content: string,
): Promise<void> {
  await withLock(home, async () => {
    const safe = safeRelPath(rel)
    if (!safe || safe === 'SKILL.md') throw new PigeonMDError('invalid file path')
    const dir = path.join(skillsDir(home), slug)
    if (!(await exists(dir))) throw notFound(`skill ${slug}`)
    const dest = path.join(dir, safe)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, content, 'utf8')
    await gitCommit(home, `skill: update ${slug}/${safe}`)
  })
}

export async function deleteSkillFile(home: string, slug: string, rel: string): Promise<void> {
  await withLock(home, async () => {
    const safe = safeRelPath(rel)
    if (!safe || safe === 'SKILL.md') throw new PigeonMDError('invalid file path')
    const dir = path.join(skillsDir(home), slug)
    if (!(await exists(dir))) throw notFound(`skill ${slug}`)
    await rm(path.join(dir, safe), { force: true, recursive: true })
    await gitCommit(home, `skill: remove file ${slug}/${safe}`)
  })
}

/** Copy an SSOT skill into a project's skill dir (one-shot copy — project files stay real). */
export async function publishToProject(
  home: string,
  slug: string,
  projectPath: string,
  dir: string,
): Promise<string> {
  const safe = safeRelPath(dir)
  if (!safe) throw new PigeonMDError('invalid dir')
  const src = path.join(skillsDir(home), slug)
  if (!(await exists(src))) throw notFound(`skill ${slug}`)
  const destDir = path.join(projectPath, safe)
  const dest = path.join(destDir, slug)
  if (await exists(dest)) throw new PigeonMDError(`${safe}/${slug} already exists in the project`, 409)
  await mkdir(destDir, { recursive: true })
  await cp(src, dest, { recursive: true })
  return `${safe}/${slug}`
}
