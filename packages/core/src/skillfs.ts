import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { SkillFrontmatterSchema, type SkillFrontmatter } from './schemas.ts'

export interface SkillDoc {
  frontmatter: SkillFrontmatter
  body: string
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

/** Parse a SKILL.md into frontmatter + body. Returns null when unparsable. */
export function parseSkillDoc(raw: string): SkillDoc | null {
  const m = FRONTMATTER_RE.exec(raw)
  if (!m) return null
  let fm: unknown
  try {
    fm = parseYaml(m[1]!)
  } catch {
    return null
  }
  const parsed = SkillFrontmatterSchema.safeParse(fm)
  if (!parsed.success) return null
  return { frontmatter: parsed.data, body: m[2] ?? '' }
}

export function serializeSkillDoc(doc: SkillDoc): string {
  const fm = stringifyYaml(doc.frontmatter).trimEnd()
  return `---\n${fm}\n---\n${doc.body}`
}

export interface SkillMeta {
  files: string[]
  hash: string
  frontmatter: SkillFrontmatter | null
  hasSkillMd: boolean
}

/** Recursive relative file list, sorted. */
export async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const e of entries) {
    if (e.name === '.DS_Store') continue
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await listFiles(path.join(dir, e.name), rel)))
    else out.push(rel)
  }
  return out.sort()
}

/** Stable content hash over a directory: sorted (path + bytes). */
export async function dirHash(dir: string): Promise<string> {
  const h = createHash('sha256')
  for (const rel of await listFiles(dir)) {
    h.update(rel)
    h.update('\0')
    h.update(await readFile(path.join(dir, rel)))
    h.update('\0')
  }
  return h.digest('hex')
}

export async function readSkillMeta(dir: string): Promise<SkillMeta> {
  const files = await listFiles(dir)
  const hasSkillMd = files.includes('SKILL.md')
  let frontmatter: SkillFrontmatter | null = null
  if (hasSkillMd) {
    const raw = await readFile(path.join(dir, 'SKILL.md'), 'utf8')
    frontmatter = parseSkillDoc(raw)?.frontmatter ?? null
  }
  return { files, hash: await dirHash(dir), frontmatter, hasSkillMd }
}

/** mtime of a path as ISO string (for "last edited" displays). */
export async function mtimeIso(p: string): Promise<string | null> {
  try {
    const s = await stat(p)
    return s.mtime.toISOString()
  } catch {
    return null
  }
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
