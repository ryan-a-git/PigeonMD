import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadManifest } from './manifest.ts'
import { expandTilde, stateDir } from './env.ts'
import { PigeonMDError, notFound } from './errors.ts'
import { withLock } from './lock.ts'
import { gitCommit } from './git.ts'
import { exists } from './util.ts'
import type { Manifest, ProjectInstructionsFile } from './schemas.ts'
import {
  buildClaude,
  compileFor,
  extraLines,
  isGeneratedByPigeonMD,
  isLinked,
  parseInstructions,
  renderOutput,
  splitClaude,
  type InstructionsLint,
  type ProjectInstructions,
  type ProjectLinkStatus,
} from './instructions-text.ts'

// ---------------------------------------------------------------- paths

export function instructionsDir(home: string): string {
  return path.join(home, 'instructions')
}

/** The single user-level source every harness file is compiled from. */
export function userInstructionsPath(home: string): string {
  return path.join(instructionsDir(home), 'user.md')
}

function instructionsStatePath(home: string): string {
  return path.join(stateDir(home), 'instructions.json')
}

/** Instructions files each well-known harness reads. Absent = pigeonmd does not manage one. */
export const DEFAULT_INSTRUCTIONS: Record<string, { instructions: string; project_file: string }> = {
  claude: { instructions: '~/.claude/CLAUDE.md', project_file: 'CLAUDE.md' },
  codex: { instructions: '~/.codex/AGENTS.md', project_file: 'AGENTS.md' },
  zcode: { instructions: '~/.zcode/AGENTS.md', project_file: 'AGENTS.md' },
  opencode: { instructions: '~/.config/opencode/AGENTS.md', project_file: 'AGENTS.md' },
  gemini: { instructions: '~/.gemini/GEMINI.md', project_file: 'GEMINI.md' },
  agents: { instructions: '~/.agents/AGENTS.md', project_file: 'AGENTS.md' },
}

export * from './instructions-text.ts'

function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

// ---------------------------------------------------------------- state

interface OutputRecord {
  path: string
  hash: string
  writtenAt: string
}

interface InstructionsState {
  outputs: Record<string, OutputRecord>
}

async function loadState(home: string): Promise<InstructionsState> {
  try {
    const raw = JSON.parse(await readFile(instructionsStatePath(home), 'utf8')) as Partial<InstructionsState>
    return { outputs: raw.outputs ?? {} }
  } catch {
    return { outputs: {} }
  }
}

async function saveState(home: string, state: InstructionsState): Promise<void> {
  await mkdir(stateDir(home), { recursive: true })
  await writeFile(instructionsStatePath(home), JSON.stringify(state, null, 2), 'utf8')
}

// ---------------------------------------------------------------- status

/**
 * synced    file equals the current compile
 * pending   file is what we last wrote, but the source changed since — a compile fixes it
 * drifted   file was edited by hand since we wrote it — compile would lose those edits
 * unmanaged file exists without our header — adopt or overwrite
 * missing   no file yet, compile would create it
 * empty     nothing applies to this target, no file written
 */
export type OutputStatus = 'synced' | 'pending' | 'drifted' | 'unmanaged' | 'missing' | 'empty'

export interface OutputInfo {
  target: string
  path: string
  status: OutputStatus
  /** What the source compiles to for this target (without header). */
  compiled: string
  /** Current file contents when it exists. */
  current: string | null
}

export interface UserInstructions {
  sourcePath: string
  /** null when the source file does not exist yet. */
  source: string | null
  lints: InstructionsLint[]
  outputs: OutputInfo[]
}

/** Targets that are enabled and have an instructions path. */
function managedTargets(manifest: Manifest): { key: string; file: string }[] {
  return Object.entries(manifest.targets)
    .filter(([, t]) => t.enabled && t.instructions)
    .map(([key, t]) => ({ key, file: path.resolve(expandTilde(t.instructions!)) }))
}

export async function getUserInstructions(home: string): Promise<UserInstructions> {
  const manifest = await loadManifest(home)
  const sourcePath = userInstructionsPath(home)
  const source = await readFile(sourcePath, 'utf8').catch(() => null)
  const known = new Set(Object.keys(manifest.targets))
  const { blocks, lints } = parseInstructions(source ?? '', known)
  const state = await loadState(home)

  const outputs: OutputInfo[] = []
  for (const { key, file } of managedTargets(manifest)) {
    const compiled = compileFor(blocks, key)
    const current = await readFile(file, 'utf8').catch(() => null)
    let status: OutputStatus
    if (current === null) status = source === null || compiled.length === 0 ? 'empty' : 'missing'
    else if (!isGeneratedByPigeonMD(current)) status = 'unmanaged'
    else if (current === renderOutput(compiled, sourceLabel(home))) status = 'synced'
    else if (state.outputs[key]?.hash === sha(current)) status = 'pending'
    else status = 'drifted'
    outputs.push({ target: key, path: file, status, compiled, current })
  }
  return { sourcePath, source, lints, outputs }
}

function sourceLabel(home: string): string {
  return userInstructionsPath(home).replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, '~')
}

// ---------------------------------------------------------------- compile

export interface CompileResult {
  written: { target: string; path: string }[]
  skipped: { target: string; path: string; reason: string }[]
}

/**
 * Write every managed target's compiled file. A target whose compiled body
 * is empty is skipped (never empty a file the user may rely on). A file that
 * exists without our header is skipped too — adopt it first.
 */
export async function compileUserInstructions(
  home: string,
  opts: { force?: boolean; only?: string } = {},
): Promise<CompileResult> {
  const manifest = await loadManifest(home)
  const source = await readFile(userInstructionsPath(home), 'utf8').catch(() => null)
  if (source === null) throw notFound('instructions/user.md')
  const known = new Set(Object.keys(manifest.targets))
  const { blocks } = parseInstructions(source, known)
  const state = await loadState(home)
  const result: CompileResult = { written: [], skipped: [] }

  for (const { key, file } of managedTargets(manifest)) {
    if (opts.only !== undefined && key !== opts.only) continue
    const body = compileFor(blocks, key)
    if (body.length === 0) {
      result.skipped.push({ target: key, path: file, reason: 'nothing applies to this target' })
      continue
    }
    const current = await readFile(file, 'utf8').catch(() => null)
    if (current !== null && !isGeneratedByPigeonMD(current) && !opts.force) {
      result.skipped.push({ target: key, path: file, reason: 'file exists and is not managed — adopt it first' })
      continue
    }
    const last = state.outputs[key]?.hash
    if (current !== null && isGeneratedByPigeonMD(current) && last !== undefined && last !== sha(current) && !opts.force) {
      result.skipped.push({ target: key, path: file, reason: 'file was edited by hand since the last compile — pull or overwrite' })
      continue
    }
    const text = renderOutput(body, sourceLabel(home))
    if (current === text) {
      state.outputs[key] = { path: file, hash: sha(text), writtenAt: state.outputs[key]?.writtenAt ?? new Date().toISOString() }
      continue
    }
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text, 'utf8')
    state.outputs[key] = { path: file, hash: sha(text), writtenAt: new Date().toISOString() }
    result.written.push({ target: key, path: file })
  }
  await saveState(home, state)
  return result
}

/** Save the source and recompile every output in one locked step. */
export async function saveUserInstructions(home: string, text: string): Promise<CompileResult> {
  return withLock(home, async () => {
    await mkdir(instructionsDir(home), { recursive: true })
    await writeFile(userInstructionsPath(home), text, 'utf8')
    const result = await compileUserInstructions(home)
    await gitCommit(home, 'instructions: update user.md')
    return result
  })
}

/**
 * Overwrite one target's file with the compiled output even if it is
 * unmanaged or drifted. The previous file is kept as `<name>.bak`.
 */
export async function overwriteOutput(home: string, target: string): Promise<{ path: string; backup: string | null }> {
  return withLock(home, async () => {
    const manifest = await loadManifest(home)
    const def = manifest.targets[target]
    if (!def?.instructions) throw notFound(`instructions target ${target}`)
    const file = path.resolve(expandTilde(def.instructions))
    let backup: string | null = null
    if (await exists(file)) {
      const current = await readFile(file, 'utf8')
      if (!isGeneratedByPigeonMD(current)) {
        backup = `${file}.bak`
        await rename(file, backup)
      }
    }
    await compileUserInstructions(home, { force: true, only: target })
    return { path: file, backup }
  })
}

// ---------------------------------------------------------------- adopt

/**
 * Fold a target's hand-written file into the source: its text becomes an
 * `only: <target>` block appended to the current source (or the whole source
 * when none exists). Returns the proposed source; nothing is written — the
 * editor shows it as a draft to review.
 */
export async function adoptOutput(home: string, target: string): Promise<{ proposed: string }> {
  const manifest = await loadManifest(home)
  const def = manifest.targets[target]
  if (!def?.instructions) throw notFound(`instructions target ${target}`)
  const file = path.resolve(expandTilde(def.instructions))
  const current = await readFile(file, 'utf8').catch(() => null)
  if (current === null) throw notFound(file)
  const body = isGeneratedByPigeonMD(current) ? current.split('\n').slice(1).join('\n').trim() : current.trim()
  const source = await readFile(userInstructionsPath(home), 'utf8').catch(() => null)
  if (source === null || source.trim().length === 0) {
    // first file adopted becomes the shared base
    return { proposed: `${body}\n` }
  }
  return { proposed: `${source.trimEnd()}\n\n<!-- only: ${target} -->\n${body}\n<!-- /only -->\n` }
}

// ---------------------------------------------------------------- project level

export async function getProjectInstructions(projectPath: string): Promise<ProjectInstructions> {
  const root = path.resolve(expandTilde(projectPath))
  if (!(await exists(root))) throw notFound(`project ${root}`)
  const agents = await readFile(path.join(root, 'AGENTS.md'), 'utf8').catch(() => null)
  const claude = await readFile(path.join(root, 'CLAUDE.md'), 'utf8').catch(() => null)
  let status: ProjectLinkStatus
  if (agents === null && claude === null) status = 'missing-both'
  else if (agents === null) status = 'missing-agents'
  else if (claude === null) status = 'missing-claude'
  else status = isLinked(claude) ? 'linked' : 'unlinked'
  return {
    path: root,
    agents,
    claude,
    status,
    claudeTail: claude === null ? '' : splitClaude(claude).tail,
  }
}

/**
 * Write one project file. For CLAUDE.md `text` is the Claude-only tail when
 * the file is (or becomes) linked; the import line is re-added on top so the
 * link can never be lost by editing.
 */
export async function saveProjectInstructions(
  projectPath: string,
  file: ProjectInstructionsFile,
  text: string,
  opts: { linked?: boolean } = {},
): Promise<void> {
  const root = path.resolve(expandTilde(projectPath))
  if (!(await exists(root))) throw notFound(`project ${root}`)
  const dest = path.join(root, file)
  const content = file === 'CLAUDE.md' && opts.linked ? buildClaude(text) : text
  await writeFile(dest, content, 'utf8')
}

/**
 * Link CLAUDE.md to AGENTS.md. `base` says which existing file is the shared
 * truth when both exist and differ: with AGENTS.md as base, CLAUDE.md's own
 * lines become the Claude-only tail; with CLAUDE.md as base, its content
 * moves into AGENTS.md and the tail is empty. The replaced file is kept as
 * `.bak` next to it.
 */
export async function linkProjectInstructions(
  projectPath: string,
  base: ProjectInstructionsFile,
): Promise<{ status: ProjectLinkStatus; backups: string[] }> {
  const root = path.resolve(expandTilde(projectPath))
  const agentsPath = path.join(root, 'AGENTS.md')
  const claudePath = path.join(root, 'CLAUDE.md')
  const agents = await readFile(agentsPath, 'utf8').catch(() => null)
  const claude = await readFile(claudePath, 'utf8').catch(() => null)
  const backups: string[] = []

  if (agents === null && claude === null) {
    throw new PigeonMDError('neither AGENTS.md nor CLAUDE.md exists — create AGENTS.md first')
  }
  if (claude !== null && isLinked(claude) && agents !== null) {
    return { status: 'linked', backups }
  }

  let tail = ''
  if (agents === null) {
    // only CLAUDE.md: it becomes AGENTS.md, CLAUDE.md becomes the import
    await writeFile(agentsPath, claude!, 'utf8')
  } else if (claude !== null) {
    if (base === 'AGENTS.md') {
      tail = extraLines(claude, agents).join('\n')
    } else {
      await rename(agentsPath, `${agentsPath}.bak`)
      backups.push(`${agentsPath}.bak`)
      await writeFile(agentsPath, claude, 'utf8')
    }
    await rename(claudePath, `${claudePath}.bak`)
    backups.push(`${claudePath}.bak`)
  }
  await writeFile(claudePath, buildClaude(tail), 'utf8')
  return { status: 'linked', backups }
}
