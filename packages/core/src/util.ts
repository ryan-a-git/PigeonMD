import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'

export async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

export async function realPath(p: string): Promise<string> {
  return realpath(p)
}

/** Guard user-provided relative paths (support files): reject traversal. */
export function safeRelPath(rel: string): string | null {
  if (rel.length === 0 || rel.includes('..') || path.isAbsolute(rel)) return null
  return rel
}
