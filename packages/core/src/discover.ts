import { withLock } from './lock.ts'
import { cp, mkdir, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { canonicalSlug, loadManifest, loadProjectsFile, saveManifest, saveProjectsFile } from './manifest.ts'
import { expandTilde, skillsDir, stateDir } from './env.ts'
import { readSkillMeta } from './skillfs.ts'
import { PigeonMDError, notFound } from './errors.ts'
import { gitCommit, gitInDir } from './git.ts'
import { exists, realPath } from './util.ts'
import { writeFile } from 'node:fs/promises'

export const PROJECT_MARKERS = ['.zcode', '.claude', '.agents', '.cursor', '.codex', '.gemini']
const SKIP_DIRS = new Set(['node_modules', '.git', 'Library', 'DerivedData', '.Trash'])
const MAX_DEPTH = 3

/** Parallelism cap for per-project activity probes (spawns git otherwise). */
const ACTIVITY_CONCURRENCY = 8

export interface DiscoveredProject {
  path: string
  name: string
  markers: string[]
  source: 'dev-roots' | 'harness-state'
  /** ISO timestamp of the most recent activity, or null when undeterminable. */
  lastActivity: string | null
}

/** A project row in the unified list: registered (auto:false) or auto-detected via skills (auto:true). */
export interface ProjectSummary {
  name: string
  path: string
  /** false = registered in projects.yaml; true = auto-detected via project-level skills. */
  auto: boolean
  /** Number of skills across all of the project's <marker>/skills dirs. */
  skillCount: number
  markers: string[]
  /** ISO timestamp of the most recent activity, or null when undeterminable. */
  lastActivity: string | null
  /** When the project was registered; null for auto-detected projects. */
  addedAt: string | null
}

/** Sort by lastActivity descending, nulls last (stable sort keeps insertion order on ties). */
function byLastActivityDesc(a: { lastActivity: string | null }, b: { lastActivity: string | null }): number {
  if (a.lastActivity === null && b.lastActivity === null) return 0
  if (a.lastActivity === null) return 1
  if (b.lastActivity === null) return -1
  return Date.parse(b.lastActivity) - Date.parse(a.lastActivity)
}

/** Which harness marker dirs (<marker>/) exist under a project. */
async function markersOf(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const m of PROJECT_MARKERS) {
    if (await exists(path.join(dir, m))) out.push(m)
  }
  return out
}

/** Cheapest-that-works probe: git HEAD committer date > newest harness SKILL.md mtime > dir mtime. */
export async function projectLastActivity(projectPath: string): Promise<string | null> {
  // 1. git repo: ISO committer date of HEAD (fails on non-repos / unborn branches -> fall through)
  const gitDate = await gitInDir(projectPath, 'log', '-1', '--format=%cI')
  if (gitDate !== null) {
    const t = Date.parse(gitDate.trim())
    if (!Number.isNaN(t)) return new Date(t).toISOString()
  }

  // 2. newest mtime among the project's harness skill files (single-level glob, no deep walk)
  let newest = 0
  for (const marker of PROJECT_MARKERS) {
    const skillsDirPath = path.join(projectPath, marker, 'skills')
    let names: string[]
    try {
      names = await readdir(skillsDirPath)
    } catch {
      continue // marker has no skills dir
    }
    for (const name of names) {
      // stat (not lstat): managed skills are symlinks into the SSOT — follow them
      const st = await stat(path.join(skillsDirPath, name, 'SKILL.md')).catch(() => null)
      if (st !== null && st.isFile() && st.mtimeMs > newest) newest = st.mtimeMs
    }
  }
  if (newest > 0) return new Date(newest).toISOString()

  // 3. mtime of the project dir itself
  try {
    return (await stat(projectPath)).mtime.toISOString()
  } catch {
    return null
  }
}

/** Promise.all with a concurrency cap — keeps parallel git spawns bounded. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i] as T)
    }
  })
  await Promise.all(workers)
  return results
}

/** Read-only discovery: dev-roots walk + Claude Code project history. Never writes anywhere but its own cache. */
export async function discoverProjects(
  home: string,
  opts: { roots?: string[]; maxDepth?: number } = {},
): Promise<DiscoveredProject[]> {
  const manifest = await loadManifest(home)
  const roots = (opts.roots ?? manifest.defaults.dev_roots).map((r) => path.resolve(expandTilde(r)))
  const maxDepth = opts.maxDepth ?? MAX_DEPTH
  const found = new Map<string, DiscoveredProject>()

  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue
      const sub = path.join(dir, e.name)
      const markers = await markersOf(sub)
      if (markers.length > 0) {
        const rp = await realPath(sub).catch(() => sub)
        if (!found.has(rp)) {
          found.set(rp, { path: rp, name: e.name, markers, source: 'dev-roots', lastActivity: null })
        }
      }
      if (depth < maxDepth) await walk(sub, depth + 1)
    }
  }

  for (const root of roots) {
    if (await exists(root)) await walk(root, 1)
  }

  // Claude Code records project paths as encoded directory names under ~/.claude/projects
  const claudeProjects = path.join(homedir(), '.claude', 'projects')
  try {
    for (const e of await readdir(claudeProjects, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const decoded = e.name.replace(/^-/, '/').replaceAll('-', '/')
      // the home dir carries every marker by definition — it's not a project
      if (decoded === homedir()) continue
      if (!(await exists(decoded))) continue
      const markers = await markersOf(decoded)
      if (markers.length === 0) continue
      const rp = await realPath(decoded).catch(() => decoded)
      if (!found.has(rp)) {
        found.set(rp, { path: rp, name: path.basename(rp), markers, source: 'harness-state', lastActivity: null })
      }
    }
  } catch {
    // no claude state — fine
  }

  const discovered = [...found.values()]
    .filter((p) => p.path !== homedir() && p.path !== '/')
    .sort((a, b) => a.name.localeCompare(b.name))
  const activities = await mapLimit(discovered, ACTIVITY_CONCURRENCY, (d) => projectLastActivity(d.path))
  discovered.forEach((d, i) => {
    d.lastActivity = activities[i] ?? null
  })
  await mkdir(stateDir(home), { recursive: true })
  await writeFile(
    path.join(stateDir(home), 'discovery.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), projects: discovered }, null, 2),
  )
  return discovered
}

export interface ProjectSkill {
  dirName: string
  name: string | null
  description: string | null
  fileCount: number
  hash: string
}

export interface ProjectDirInfo {
  dir: string // e.g. ".claude/skills"
  skills: ProjectSkill[]
}

export interface ProjectDetail {
  path: string
  name: string
  dirs: ProjectDirInfo[]
  inRegistry: boolean
}

/**
 * Count skills across all of a project's <marker>/skills dirs. Same detection
 * rule as projectDetail: subdirs (dot-prefixed excluded) containing SKILL.md.
 * stat (not lstat): managed skills are symlinks into the SSOT — follow them.
 */
export async function countProjectSkills(projectPath: string): Promise<number> {
  let count = 0
  for (const marker of PROJECT_MARKERS) {
    const skillsPath = path.join(projectPath, marker, 'skills')
    let entries
    try {
      entries = await readdir(skillsPath, { withFileTypes: true })
    } catch {
      continue // marker has no skills dir
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const st = await stat(path.join(skillsPath, e.name, 'SKILL.md')).catch(() => null)
      if (st !== null && st.isFile()) count++
    }
  }
  return count
}

export async function listProjects(home: string): Promise<{
  projects: ProjectSummary[]
  discovered: DiscoveredProject[]
}> {
  const { projects: registered, ignored } = await loadProjectsFile(home)
  const discoveredRaw = await discoverProjects(home)

  // ignored holds realpaths; normalize both sides so the compare survives moved dirs
  const ignoredReal = new Set<string>()
  for (const p of ignored) ignoredReal.add(await realPath(p).catch(() => p))

  const registeredKeys = new Set<string>()
  for (const p of registered) registeredKeys.add(await realPath(p.path).catch(() => p.path))

  // registered rows always show (a registered entry wins over auto-detection),
  // decorated with computed skillCount/markers/lastActivity
  const activities = await mapLimit(
    registered.map((p) => p.path),
    ACTIVITY_CONCURRENCY,
    projectLastActivity,
  )
  const projects: ProjectSummary[] = await Promise.all(
    registered.map(async (p, i) => ({
      name: p.name,
      path: p.path,
      auto: false,
      skillCount: await countProjectSkills(p.path),
      markers: await markersOf(p.path),
      lastActivity: activities[i] ?? null,
      addedAt: p.addedAt,
    })),
  )

  // discoveries with project-level skills are first-class automatically;
  // skill-less ones stay suggestions
  const discovered: DiscoveredProject[] = []
  for (const d of discoveredRaw) {
    if (ignoredReal.has(d.path) || registeredKeys.has(d.path)) continue
    const skillCount = await countProjectSkills(d.path)
    if (skillCount > 0) {
      projects.push({
        name: d.name,
        path: d.path,
        auto: true,
        skillCount,
        markers: d.markers,
        lastActivity: d.lastActivity,
        addedAt: null,
      })
    } else {
      discovered.push(d)
    }
  }

  projects.sort(byLastActivityDesc)
  discovered.sort(byLastActivityDesc)
  return { projects, discovered }
}

export async function addProject(home: string, input: string, name?: string): Promise<{ name: string; path: string; addedAt: string }> {
  return withLock(home, async () => {
    const resolved = path.resolve(expandTilde(input))
    if (!(await exists(resolved)) || !(await stat(resolved)).isDirectory()) {
      throw new PigeonMDError(`not a directory: ${resolved}`)
    }
    const rp = await realPath(resolved)
    const { projects, ignored } = await loadProjectsFile(home)
    if (projects.some((p) => p.path === rp)) throw new PigeonMDError('project already registered', 409)
    const entry = { name: name ?? path.basename(rp), path: rp, addedAt: new Date().toISOString() }
    // registering un-ignores (re-adding a removed project must stick)
    await saveProjectsFile(home, { projects: [...projects, entry], ignored: ignored.filter((p) => p !== rp) })
    return entry
  })
}

export async function removeProject(home: string, projectPath: string): Promise<void> {
  return withLock(home, async () => {
    const resolved = path.resolve(expandTilde(projectPath))
    const rp = await realPath(resolved).catch(() => resolved)
    const { projects, ignored } = await loadProjectsFile(home)
    const next = projects.filter((p) => p.path !== projectPath && p.path !== rp && p.path !== resolved)
    // unregistering an unknown path is fine when the project exists (auto-detected);
    // only a path that is neither registered nor on disk is a 404
    if (next.length === projects.length && !(await exists(rp))) {
      throw notFound(`project ${projectPath}`)
    }
    // also ignore: an auto-detected project the user removes must stay removed
    await saveProjectsFile(home, {
      projects: next,
      ignored: ignored.includes(rp) ? ignored : [...ignored, rp],
    })
  })
}

export async function projectDetail(home: string, projectPath: string): Promise<ProjectDetail> {
  const resolved = path.resolve(expandTilde(projectPath))
  if (!(await exists(resolved))) throw notFound(`project ${resolved}`)
  const registered = (await loadProjectsFile(home)).projects.some((p) => p.path === resolved)

  const dirs: ProjectDirInfo[] = []
  for (const marker of PROJECT_MARKERS) {
    const skillsPath = path.join(resolved, marker, 'skills')
    if (!(await exists(skillsPath))) continue
    const skills: ProjectSkill[] = []
    for (const e of await readdir(skillsPath, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      const meta = await readSkillMeta(path.join(skillsPath, e.name))
      if (!meta.hasSkillMd) continue
      skills.push({
        dirName: e.name,
        name: meta.frontmatter?.name ?? null,
        description: meta.frontmatter?.description ?? null,
        fileCount: meta.files.length,
        hash: meta.hash,
      })
    }
    dirs.push({ dir: `${marker}/skills`, skills })
  }
  return { path: resolved, name: path.basename(resolved), dirs, inRegistry: registered }
}

/** Promote a project-level skill into the SSOT (copy in; project files stay real, no symlinks). */
export async function promoteFromProject(
  home: string,
  projectPath: string,
  dir: string,
  skillName: string,
): Promise<string> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const src = path.join(path.resolve(expandTilde(projectPath)), dir, skillName)
    if (!(await exists(path.join(src, 'SKILL.md')))) throw notFound(`project skill ${dir}/${skillName}`)
    const slug = canonicalSlug(manifest, skillName)
    const dest = path.join(skillsDir(home), slug)
    if (await exists(dest)) {
      throw new PigeonMDError(
        `SSOT already contains "${slug}" — edit it there instead, or rename this project skill`,
        409,
      )
    }
    await mkdir(dest, { recursive: true })
    await cp(src, dest, { recursive: true })
    if (manifest.defaults.new_skills === 'all') {
      manifest.routing[slug] = Object.entries(manifest.targets)
        .filter(([, t]) => t.enabled)
        .map(([k]) => k)
    } else {
      manifest.routing[slug] = []
    }
    await saveManifest(home, manifest)
    await gitCommit(home, `skill: promote ${slug} from project ${path.basename(path.resolve(expandTilde(projectPath)))}`)
    return slug
  })
}
