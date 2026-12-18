import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { git, configureRemote, gitStatus, pushLibrary, snapshotLibrary } from '../src/git.ts'
import { ensureHome, GitHubRemote, loadManifest, restoreLibrary, saveManifest, setSkillTags } from '../src/index.ts'

const url = 'https://github.com/example/library.git'
let root: string
let home: string
let bare: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-backup-'))
  home = path.join(root, 'library')
  bare = path.join(root, 'library.git')
  // Redirect the API's GitHub URLs to disposable bare repositories. Never contact GitHub.
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'gitconfig'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file')
  await git(root, 'config', '--global', 'user.name', 'Test')
  await git(root, 'config', '--global', 'user.email', 'test@example.com')
  await git(root, 'config', '--global', 'init.defaultBranch', 'main')
  await git(root, 'config', '--global', 'url.' + root + '/.insteadOf', 'https://github.com/example/')
  await git(root, 'init', '--bare', bare)
  await ensureHome(home)
  await mkdir(path.join(home, 'skills/demo'))
  await writeFile(path.join(home, 'skills/demo/SKILL.md'), '---\nname: demo\ndescription: Example\n---\n')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

describe('GitHub backups', () => {
  it('rejects credentials, external hosts and local paths', () => {
    for (const value of ['https://token@github.com/example/lib', 'https://github.com.evil.test/x/y', '/tmp/test', 'git@github.com:../foo']) {
      expect(GitHubRemote.safeParse(value).success).toBe(false)
    }
    expect(GitHubRemote.safeParse('git@github.com:example/library.git').success).toBe(true)
  })

  it('connects, pushes a clean branch, and changes origin only after checking access', async () => {
    await snapshotLibrary(home, 'Local', false)
    expect((await configureRemote(home, url)).remote).toBe(url)
    await pushLibrary(home)
    expect(await git(bare, 'rev-parse', 'HEAD')).toBe(await git(home, 'rev-parse', 'HEAD'))
    await expect(configureRemote(home, url + '2')).rejects.toThrow('Cannot read')
    expect((await gitStatus(home)).remote).toBe(url)
    await git(root, 'init', '--bare', bare + '2')
    await configureRemote(home, url + '2')
    expect((await snapshotLibrary(home, 'No changes', true))).toMatchObject({ committed: false, pushed: true })
    expect(await git(bare + '2', 'rev-parse', 'HEAD')).toBe(await git(home, 'rev-parse', 'HEAD'))
  })

  it('pushes a skill edit automatically and reports failures without losing the commit', async () => {
    const manifest = await loadManifest(home)
    manifest.defaults.auto_push = true
    await saveManifest(home, manifest)
    expect((await snapshotLibrary(home, 'Local', false)).pushError).toBeTruthy()
    expect((await gitStatus(home)).pushError).toBeTruthy()
    await configureRemote(home, url)
    await setSkillTags(home, 'demo', ['example'])
    expect(await git(bare, 'rev-parse', 'HEAD')).toBe(await git(home, 'rev-parse', 'HEAD'))
    expect((await gitStatus(home)).pushError).toBeNull()
    expect(await git(bare, 'ls-tree', 'HEAD', 'state')).toBe('')
  })

  it('restores remote content while preserving uncommitted skills and local history', async () => {
    await configureRemote(home, url)
    await snapshotLibrary(home, 'Remote', true)
    const file = path.join(home, 'skills/demo/SKILL.md')
    const original = await readFile(file)
    await writeFile(file, 'local edits')
    const { backup } = await restoreLibrary(home, url)
    expect(await readFile(file)).toEqual(original)
    expect(await readFile(path.join(backup, 'skills/demo.bak/SKILL.md.bak'), 'utf8')).toBe('local edits')
    expect(await git(backup, 'rev-parse', 'HEAD')).toBe(await git(home, 'rev-parse', 'HEAD'))
    expect((await gitStatus(home)).dirty).toBe(0)
  })

  it('leaves the active library untouched for invalid or empty backups', async () => {
    await expect(restoreLibrary(home, url)).rejects.toThrow()
    expect(await loadManifest(home)).toBeDefined()
    await configureRemote(home, url)
    await writeFile(path.join(home, 'manifest.yaml'), 'not a manifest')
    await snapshotLibrary(home, 'Invalid', true)
    await writeFile(path.join(home, 'manifest.yaml'), 'targets: {}')
    await expect(restoreLibrary(home, url)).rejects.toThrow()
    expect(await loadManifest(home)).toBeDefined()
  })
})
