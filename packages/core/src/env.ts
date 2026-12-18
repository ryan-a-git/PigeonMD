import os from 'node:os'
import path from 'node:path'

/** Expand a leading `~` to the user's home directory. */
export function expandTilde(p: string): string {
  if (p === '~') return os.homedir()
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return p
}

/** Root of the SSOT install dir (same convention as ~/.claude, ~/.codex). Override with PIGEONMD_HOME (used by tests). */
export function ssotHome(): string {
  const raw = process.env.PIGEONMD_HOME
  return raw ? path.resolve(expandTilde(raw)) : path.join(os.homedir(), '.pigeonmd')
}

export function skillsDir(home: string): string {
  return path.join(home, 'skills')
}

export function manifestPath(home: string): string {
  return path.join(home, 'manifest.yaml')
}

export function projectsPath(home: string): string {
  return path.join(home, 'projects.yaml')
}

export function stateDir(home: string): string {
  return path.join(home, 'state')
}
