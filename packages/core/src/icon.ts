import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { realPath } from './util.ts'

export interface ProjectIcon {
  /** Absolute path of the icon file (inside the project root). */
  path: string
  mime: string
}

/** Directories scanned for a literal `favicon.<ext>` (root + one level down). */
const FAVICON_DIRS = ['', 'public', 'app', 'site', 'static', 'src', 'www', 'docs', '.next']
/** Extensions tried for the literal favicon file, in order. */
const FAVICON_EXTS = ['.ico', '.png', '.svg']
/** Extensions allowed anywhere (including index.html hrefs). */
const ALLOWED_EXTS = new Set(['.ico', '.png', '.svg', '.jpg', '.jpeg', '.webp'])

const MIME_BY_EXT: Record<string, string> = {
  '.ico': 'image/vnd.microsoft.icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/**
 * Find a project's favicon: shallow well-known files first, then the first
 * `<link rel="icon|shortcut icon|apple-touch-icon">` href in `<root>/index.html`.
 * Every candidate must resolve (realpath) inside the project root — no escapes.
 */
export async function findProjectIcon(projectRoot: string): Promise<ProjectIcon | null> {
  const root = path.resolve(projectRoot)

  // 1. literal favicon.<ico|png|svg> at the root and one level into the usual dirs
  for (const dir of FAVICON_DIRS) {
    for (const ext of FAVICON_EXTS) {
      const icon = await iconAt(root, path.join(root, dir, `favicon${ext}`))
      if (icon !== null) return icon
    }
  }

  // 2. first icon <link> in index.html
  const html = await readFile(path.join(root, 'index.html'), 'utf8').catch(() => null)
  if (html === null) return null
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attrOf(tag[0], 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    if (!(rel.includes('icon') || rel.includes('apple-touch-icon'))) continue
    const href = attrOf(tag[0], 'href')
    if (href === undefined) continue
    const candidate = hrefToPath(root, href)
    if (candidate === null) continue
    const icon = await iconAt(root, candidate)
    if (icon !== null) return icon
  }
  return null
}

/** Validate one candidate file: allowed ext, regular file, realpath contained in root. */
async function iconAt(root: string, absPath: string): Promise<ProjectIcon | null> {
  const ext = path.extname(absPath).toLowerCase()
  if (!ALLOWED_EXTS.has(ext)) return null
  const st = await stat(absPath).catch(() => null)
  if (st === null || !st.isFile()) return null
  if (!(await isContained(root, absPath))) return null
  return { path: absPath, mime: MIME_BY_EXT[ext]! }
}

/** True when the candidate's realpath stays inside the root's realpath (symlinks resolved). */
async function isContained(root: string, candidate: string): Promise<boolean> {
  try {
    const [rootReal, candidateReal] = await Promise.all([realPath(root), realPath(candidate)])
    return candidateReal === rootReal || candidateReal.startsWith(rootReal + path.sep)
  } catch {
    return false
  }
}

/**
 * Turn an href from index.html into an in-root absolute path: strip query/fragment
 * and leading `/` or `./`, URL-decode, resolve against the root. Full/protocol-relative
 * URLs and undecodable hrefs are rejected; `..` escapes are caught by the containment check.
 */
function hrefToPath(root: string, href: string): string | null {
  if (href.length === 0 || href.startsWith('//')) return null
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return null // http:, https:, data:, ...
  let rel = href.split(/[?#]/)[0] ?? ''
  try {
    rel = decodeURIComponent(rel)
  } catch {
    return null
  }
  while (rel.startsWith('./')) rel = rel.slice(2)
  if (rel.startsWith('/')) rel = rel.slice(1)
  if (rel.length === 0) return null
  return path.resolve(root, rel)
}

/** Attribute value of a single tag string: handles double/single/unquoted values. */
function attrOf(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'))
  if (m === null) return undefined
  return m[1] ?? m[2] ?? m[3]
}
