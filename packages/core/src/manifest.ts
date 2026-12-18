import { readFile, writeFile } from 'node:fs/promises'
import { parse, stringify } from 'yaml'
import { ManifestSchema, ProjectsFile } from './schemas.ts'
import type { Manifest, ProjectEntry } from './schemas.ts'
import { PigeonMDError } from './errors.ts'
import { manifestPath, projectsPath } from './env.ts'

function zodMessage(file: string, issues: { path: (string | number)[]; message: string }[]): string {
  const details = issues.map((i) => `  - ${file}: ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n')
  return `Invalid ${file}:\n${details}`
}

export async function loadManifest(home: string): Promise<Manifest> {
  let raw: string
  try {
    raw = await readFile(manifestPath(home), 'utf8')
  } catch {
    throw new PigeonMDError(
      `No manifest found at ${manifestPath(home)}. Check the PigeonMD library path.`,
      500,
    )
  }
  const parsed = ManifestSchema.safeParse(parse(raw))
  if (!parsed.success) {
    throw new PigeonMDError(zodMessage('manifest.yaml', parsed.error.issues), 500)
  }
  // validate routing references known targets
  const unknown = new Set<string>()
  for (const targets of Object.values(parsed.data.routing)) {
    for (const t of targets) if (!(t in parsed.data.targets)) unknown.add(t)
  }
  if (unknown.size > 0) {
    throw new PigeonMDError(
      `manifest.yaml: routing references unknown target(s): ${[...unknown].join(', ')}`,
      500,
    )
  }
  return parsed.data
}

export async function saveManifest(home: string, manifest: Manifest): Promise<void> {
  const parsed = ManifestSchema.safeParse(manifest)
  if (!parsed.success) {
    throw new PigeonMDError(zodMessage('manifest.yaml', parsed.error.issues))
  }
  const ordered = {
    targets: parsed.data.targets,
    aliases: parsed.data.aliases,
    routing: parsed.data.routing,
    defaults: parsed.data.defaults,
  }
  await writeFile(manifestPath(home), stringify(ordered), 'utf8')
}

/** Canonical slug for a directory name: aliases map historical names -> canonical. */
export function canonicalSlug(manifest: Manifest, dirName: string): string {
  return manifest.aliases[dirName] ?? dirName
}

/** Full projects.yaml contents: the registry plus the user's ignore list. */
export interface ProjectsFileData {
  projects: ProjectEntry[]
  ignored: string[]
}

export async function loadProjectsFile(home: string): Promise<ProjectsFileData> {
  try {
    const raw = await readFile(projectsPath(home), 'utf8')
    const parsed = ProjectsFile.safeParse(parse(raw))
    if (!parsed.success) {
      throw new PigeonMDError(zodMessage('projects.yaml', parsed.error.issues), 500)
    }
    return parsed.data
  } catch (e) {
    if (e instanceof PigeonMDError) throw e
    return { projects: [], ignored: [] } // missing file -> empty registry
  }
}

export async function saveProjectsFile(home: string, data: ProjectsFileData): Promise<void> {
  const parsed = ProjectsFile.safeParse(data)
  if (!parsed.success) {
    throw new PigeonMDError(zodMessage('projects.yaml', parsed.error.issues))
  }
  await writeFile(projectsPath(home), stringify(parsed.data), 'utf8')
}
