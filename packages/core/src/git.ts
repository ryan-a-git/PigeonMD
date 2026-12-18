import { execFile } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { withLock } from './lock.ts'
import { loadManifest } from './manifest.ts'
import { stateDir } from './env.ts'
import { PigeonMDError } from './errors.ts'
import { GitHubRemote } from './schemas.ts'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import path from 'node:path'

const run = promisify(execFile)

export interface GitCommitInfo {
  hash: string
  subject: string
  date: string
}

export interface GitStatus {
  isRepo: boolean
  branch: string | null
  dirty: number
  remote: string | null
  autoPush: boolean
  pushError: string | null
  recent: GitCommitInfo[]
}

export async function git(home: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd: home, encoding: 'utf8', timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  })
  return stdout
}

/** Run git in an arbitrary cwd; null on any failure (non-repo, no commits, no git binary). */
export async function gitInDir(cwd: string, ...args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run('git', args, { cwd, encoding: 'utf8' })
    return stdout
  } catch {
    return null
  }
}

export async function gitStatus(home: string): Promise<GitStatus> {
  const empty: GitStatus = { isRepo: false, branch: null, dirty: 0, remote: null, recent: [], autoPush: false, pushError: null }
  if (!existsSync(path.join(home, '.git'))) return empty
  try {
    const status = await git(home, 'status', '--porcelain=v1', '-b')
    const branch = (await gitInDir(home, 'symbolic-ref', '--short', 'HEAD'))?.trim() ?? null
    const dirty = status
      .split('\n')
      .slice(1)
      .filter((l) => l.trim().length > 0).length
    let remote: string | null = null
    try {
      const url = (await git(home, 'config', '--get', 'remote.origin.url')).trim()
      remote = GitHubRemote.safeParse(url).success ? url : 'Configured outside PigeonMD'
    } catch {
      remote = null
    }
    let recent: GitCommitInfo[] = []
    try {
      const log = await git(home, 'log', '-10', '--pretty=%h%x1f%s%x1f%ci')
      recent = log
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => {
          const [hash = '', subject = '', date = ''] = l.split('\x1f')
          return { hash, subject, date }
        })
    } catch {
      recent = []
    }
    const autoPush = await autoPushEnabled(home)
    const pushError = await readFile(errorPath(home), 'utf8').catch(() => null)
    return { isRepo: true, branch, dirty, remote, recent, autoPush, pushError }
  } catch {
    return empty
  }
}

export interface CommitResult {
  committed: boolean
  pushed: boolean
  pushError?: string
  message: string
}

export async function gitCommit(
  home: string,
  message: string,
  opts: { push?: boolean } = {},
): Promise<CommitResult> {
  if (!existsSync(path.join(home, '.git'))) {
    return { committed: false, pushed: false, message: 'not a git repo — changes saved but not committed' }
  }
  // Git 2.54 rejects a literal ignored directory even in an exclusion.
  // Start with a glob so Git skips state files even without a .gitignore.
  await git(home, 'add', '-A', '--', '.', ':(exclude,glob)[s]tate/**')
  if ((await git(home, 'ls-files', '--', 'state')).trim()) {
    throw new PigeonMDError('Local state is tracked by Git. Untrack the state folder before committing.', 409)
  }
  const staged = await git(home, 'diff', '--cached', '--name-only')
  const committed = staged.length > 0
  if (committed) await git(home, 'commit', '-m', message)
  const result: CommitResult = {
    committed, pushed: false, message: committed ? 'Committed locally.' : 'Nothing to commit.',
  }
  if (opts.push || (committed && await autoPushEnabled(home))) {
    try {
      await pushLocked(home)
      result.pushed = true
      result.message = committed ? 'Committed and pushed.' : 'Pushed existing commits.'
    } catch (error) {
      result.pushError = error instanceof PigeonMDError ? error.message : 'Push failed.'
    }
  }
  return result
}

const errorPath = (home: string) => path.join(stateDir(home), 'push-error.txt')

async function autoPushEnabled(home: string) {
  return loadManifest(home).then(m => m.defaults.auto_push).catch(() => false)
}

export function configureRemote(home: string, input: string) {
  const url = GitHubRemote.parse(input)
  return withLock(home, async () => {
    try {
      await git(home, 'ls-remote', '--', url, 'HEAD')
    } catch {
      throw new PigeonMDError('Cannot read this repository. Check the URL and your GitHub access.')
    }
    const remotes = (await git(home, 'remote')).trim().split('\n')
    if (remotes.includes('origin')) {
      const previous = (await git(home, 'config', '--get', 'remote.origin.url')).trim()
      if (previous !== url) {
        await git(home, 'remote', 'set-url', 'origin', url)
      }
    } else {
      await git(home, 'remote', 'add', 'origin', url)
    }
    await rm(errorPath(home), { force: true })
    return gitStatus(home)
  })
}

async function pushLocked(home: string) {
  let reason = 'Connect a backup repository first.'
  try {
    const origin = (await git(home, 'config', '--get', 'remote.origin.url')).trim()
    if (!origin) throw new Error()
    reason = 'Git has multiple destinations or a separate push URL. Check your origin settings.'
    const destinations = (await git(home, 'remote', 'get-url', '--push', '--all', 'origin')).trim()
    const source = (await git(home, 'remote', 'get-url', 'origin')).trim()
    if (!source || destinations !== source) throw new Error()
    reason = 'Create a commit on a local branch before pushing.'
    const branch = (await git(home, 'symbolic-ref', '--short', 'HEAD')).trim()
    await git(home, 'rev-parse', '--verify', 'HEAD')
    reason = 'Push failed. Check your GitHub access and connection, then retry.'
    await git(home, 'push', '--set-upstream', 'origin', 'HEAD:refs/heads/' + branch)
  } catch (e) {
    const stderr = String((e as { stderr?: string }).stderr ?? '')
    if (/non-fast-forward|fetch first|rejected/i.test(stderr)) {
      reason = 'Git rejected the push. Reconcile the remote changes before retrying.'
    }
    await writeFile(errorPath(home), reason).catch(() => undefined)
    throw new PigeonMDError(reason, 409)
  }
  await rm(errorPath(home), { force: true })
}

export function pushLibrary(home: string) {
  return withLock(home, () => pushLocked(home))
}

export function snapshotLibrary(home: string, message: string, push: boolean) {
  return withLock(home, () => gitCommit(home, message, { push }))
}
