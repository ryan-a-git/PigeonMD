import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { GitHubRemote } from './schemas.ts'
import { PigeonMDError } from './errors.ts'
import { loadManifest, loadProjectsFile } from './manifest.ts'
import { withLock } from './lock.ts'
import { git } from './git.ts'

async function validateLibrary(dir: string) {
  const entries = (await git(dir, 'ls-tree', '-r', '-z', 'HEAD')).split('\0').filter(Boolean)
  for (const entry of entries) {
    const name = entry.slice(entry.indexOf('\t') + 1)
    if (!/^100(644|755) /.test(entry) || /^state(\/|$)/i.test(name)) {
      throw new PigeonMDError('The backup contains links, submodules or local state. Restore a regular PigeonMD library.')
    }
  }
  if (!existsSync(path.join(dir, 'manifest.yaml'))) throw new PigeonMDError('No PigeonMD manifest found in the backup.')
  const manifest = await loadManifest(dir)
  await loadProjectsFile(dir)
  if (Object.keys(manifest.targets).some(k => !/^[a-z][a-z0-9-]*$/.test(k)) ||
      Object.keys(manifest.routing).some(k => !/^[a-z0-9][a-z0-9-]*$/.test(k))) {
    throw new PigeonMDError('The backup contains invalid target or skill names.')
  }
  for (const folder of ['skills', 'instructions']) {
    await mkdir(path.join(dir, folder), { recursive: true })
  }
  for (const slug of Object.keys(manifest.routing)) {
    if (!existsSync(path.join(dir, 'skills', slug, 'SKILL.md'))) {
      throw new PigeonMDError('A routed skill is missing from the backup.')
    }
  }
}

// Keep state/.lock at the same path throughout the cutover. Move the original
// Git history and uncommitted files aside together, never reset or force-push.
async function installLibrary(home: string, staging: string) {
  const backup = await mkdtemp(home + '.bak-')
  const moves: [string, string][] = []
  async function move(from: string, to: string) {
    await rename(from, to)
    moves.push([to, from])
  }
  try {
    const incoming = await readdir(staging)
    const managed = new Set(['.git', '.gitignore', 'manifest.yaml', 'projects.yaml', 'skills', 'instructions', 'README.md'])
    for (const name of incoming) {
      if (!managed.has(name) && existsSync(path.join(home, name))) {
        throw new PigeonMDError('The backup conflicts with extra files in your library. Move those files first.')
      }
    }
    const skills = path.join(home, 'skills')
    if (!(await lstat(skills)).isDirectory()) throw new PigeonMDError('The local skills folder must be a real directory.')
    await mkdir(path.join(backup, 'skills'))
    for (const entry of await readdir(skills, { withFileTypes: true })) {
      const source = path.join(skills, entry.name)
      const dest = path.join(backup, 'skills', entry.name + (entry.isDirectory() ? '.bak' : ''))
      if (existsSync(dest)) throw new PigeonMDError('Duplicate backup filename.')
      await move(source, dest)
      if (entry.isDirectory() && existsSync(path.join(dest, 'SKILL.md'))) {
        if (existsSync(path.join(dest, 'SKILL.md.bak'))) throw new PigeonMDError('A skill already contains SKILL.md.bak.')
        await move(path.join(dest, 'SKILL.md'), path.join(dest, 'SKILL.md.bak'))
      }
    }
    await move(skills, path.join(staging, '..', 'empty-skills'))
    for (const name of await readdir(home)) {
      if (managed.has(name)) await move(path.join(home, name), path.join(backup, name))
    }
    await mkdir(path.join(backup, 'state'))
    for (const file of await readdir(path.join(home, 'state'))) {
      if (file !== '.lock') await move(path.join(home, 'state', file), path.join(backup, 'state', file))
    }
    for (const name of incoming) await move(path.join(staging, name), path.join(home, name))
    return { backup }
  } catch (error) {
    for (const [from, to] of moves.reverse()) await rename(from, to)
    throw error
  }
}

export function restoreLibrary(home: string, input: string) {
  const url = GitHubRemote.parse(input)
  return withLock(home, async () => {
    const temp = await mkdtemp(home + '.restore-')
    try {
      const staging = path.join(temp, 'library')
      try {
        await git(temp, 'clone', '--quiet', '--no-local', '--', url, staging)
      } catch {
        throw new PigeonMDError('Cannot download the backup. Check the repository URL and your GitHub access.')
      }
      try {
        await validateLibrary(staging)
      } catch (error) {
        if (error instanceof PigeonMDError && error.status === 400) throw error
        throw new PigeonMDError('The default branch does not contain a valid PigeonMD backup.')
      }
      return await installLibrary(home, staging)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
}
