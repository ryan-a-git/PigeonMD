import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse, stringify } from 'yaml'

import {
  scanAll,
  promotePreview,
  promoteExecute,
  syncPlan,
  syncApply,
  restoreBackup,
  deleteBackup,
  listSsotSkills,
  createSsotSkill,
  saveSkillDoc,
  updateRouting,
  deleteSsotSkill,
  getSsotSkill,
  parseSkillDoc,
  serializeSkillDoc,
  slugify,
  projectLastActivity,
  findProjectIcon,
  listProjects,
  addProject,
  removeProject,
  countProjectSkills,
  loadProjectsFile,
  saveProjectsFile,
} from '../src/index.ts'

let tmpRoots: string[] = []

async function makeHome(): Promise<{ home: string; t1: string; t2: string }> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-test-'))
  tmpRoots.push(home)
  const t1 = path.join(home, 'harness-a', 'skills')
  const t2 = path.join(home, 'harness-b', 'skills')
  await mkdir(path.join(home, 'skills'), { recursive: true })
  await mkdir(t1, { recursive: true })
  await mkdir(t2, { recursive: true })
  const manifest = {
    targets: {
      a: { path: t1, enabled: true },
      b: { path: t2, enabled: true },
    },
    aliases: {},
    routing: {},
    defaults: {
      new_skills: 'all' as const,
      auto_push: false,
      backup_retention_days: 0,
      dev_roots: [path.join(home, 'dev')],
    },
  }
  await writeFile(path.join(home, 'manifest.yaml'), stringify(manifest))
  await writeFile(path.join(home, 'projects.yaml'), stringify({ projects: [] }))
  execFileSync('git', ['init', '-q'], { cwd: home })
  execFileSync('git', ['config', 'user.email', 'test@test.test'], { cwd: home })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: home })
  return { home, t1, t2 }
}

async function writeSkill(dir: string, name: string, description = 'test skill', body = 'Do things.'): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`,
  )
}

afterEach(() => {
  // tmp dirs are left for the OS to clean; nothing to assert here
})

describe('skillfs', () => {
  it('parses and round-trips a SKILL.md', () => {
    const raw = `---\nname: foo\ndescription: bar\nextra: kept\n---\n\nbody text\n`
    const doc = parseSkillDoc(raw)!
    expect(doc.frontmatter.name).toBe('foo')
    expect(doc.frontmatter.description).toBe('bar')
    expect((doc.frontmatter as Record<string, unknown>).extra).toBe('kept')
    const out = serializeSkillDoc(doc)
    expect(parseSkillDoc(out)!.frontmatter.name).toBe('foo')
    expect(parseSkillDoc(out)!.body).toBe(doc.body)
  })

  it('rejects docs without valid frontmatter', () => {
    expect(parseSkillDoc('no frontmatter here')).toBeNull()
    expect(parseSkillDoc('---\nfoo: 1\n---\nbody')).toBeNull() // missing name
  })

  it('slugifies', () => {
    expect(slugify('Front End Design!')).toBe('front-end-design')
    expect(slugify('  react--doctor ')).toBe('react-doctor')
  })
})

describe('scanner', () => {
  it('classifies managed, unmanaged, and backups', async () => {
    const { home, t1 } = await makeHome()
    // unmanaged real skill
    await writeSkill(path.join(t1, 'react-doctor'))
    // backup (folder + inner file renamed)
    await writeSkill(path.join(t1, 'old-thing.bak'))
    await rename(path.join(t1, 'old-thing.bak', 'SKILL.md'), path.join(t1, 'old-thing.bak', 'SKILL.md.bak'))
    // managed symlink
    await writeSkill(path.join(home, 'skills', 'shared-skill'))
    await symlink(path.join(home, 'skills', 'shared-skill'), path.join(t1, 'shared-skill'))

    const scan = await scanAll(home)
    const a = scan.targets.find((t) => t.key === 'a')!
    expect(a.unmanaged.map((u) => u.dirName)).toEqual(['react-doctor'])
    expect(a.backups.map((b) => b.originalName)).toEqual(['old-thing'])
    expect(a.managed.map((m) => m.slug)).toEqual(['shared-skill'])
  })

  it('groups duplicates across targets and flags divergence', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'react-doctor'), 'react-doctor', 'v1')
    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'v1')
    await writeSkill(path.join(t2, 'other'), 'other')
    const scan = await scanAll(home)
    const group = scan.duplicates.find((d) => d.slug === 'react-doctor')!
    expect(group.members.length).toBe(2)
    expect(group.diverged).toBe(false)

    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'v2 diverged')
    const scan2 = await scanAll(home)
    expect(scan2.duplicates.find((d) => d.slug === 'react-doctor')!.diverged).toBe(true)
  })
})

describe('promote', () => {
  it('warns about duplicates before anything happens', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'react-doctor'), 'react-doctor', 'from a')
    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'from b')
    const preview = await promotePreview(home, 'a', 'react-doctor')
    expect(preview.slug).toBe('react-doctor')
    expect(preview.duplicates).toEqual([
      { target: 'b', dirName: 'react-doctor', sameContent: false },
    ])
    expect(preview.suggestedTargets).toEqual(['a', 'b'])
    expect(preview.warnings.some((w) => w.includes('diverged'))).toBe(true)
    // read-only: nothing changed on disk yet
    expect(existsSync(path.join(home, 'skills', 'react-doctor'))).toBe(false)
  })

  it('cuts over with .bak (folder AND SKILL.md renamed) and symlinks everywhere', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'react-doctor'), 'react-doctor', 'canonical')
    await mkdir(path.join(t1, 'react-doctor', 'refs'), { recursive: true })
    await writeFile(path.join(t1, 'react-doctor', 'refs', 'extra.md'), 'reference material\n')
    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'older copy')

    const result = await promoteExecute(home, 'a', 'react-doctor')

    // SSOT copy exists (multi-file)
    expect(existsSync(path.join(home, 'skills', 'react-doctor', 'SKILL.md'))).toBe(true)
    expect(existsSync(path.join(home, 'skills', 'react-doctor', 'refs', 'extra.md'))).toBe(true)
    expect(result.copiedToSsot).toBe(true)

    // both targets: symlink + inert .bak
    for (const t of [t1, t2]) {
      const link = path.join(t, 'react-doctor')
      expect((await lstat(link)).isSymbolicLink()).toBe(true)
      expect(await readlink(link)).toBe(path.join(home, 'skills', 'react-doctor'))
      expect(existsSync(path.join(t, 'react-doctor.bak', 'SKILL.md.bak'))).toBe(true)
      expect(existsSync(path.join(t, 'react-doctor.bak', 'SKILL.md'))).toBe(false)
    }

    // manifest routing updated
    const manifest = (await import('yaml')).parse(await readFile(path.join(home, 'manifest.yaml'), 'utf8'))
    expect(manifest.routing['react-doctor']).toEqual(['a', 'b'])

    // committed
    const log = execFileSync('git', ['log', '--oneline'], { cwd: home, encoding: 'utf8' })
    expect(log).toContain('skill: promote react-doctor from a')
  })

  it('canonicalizes aliases (frontend -> front-end-design)', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'front-end-design'), 'front-end-design')
    // real-world case: the folder is "frontend" but its frontmatter says "front-end-design"
    await writeSkill(path.join(t2, 'frontend'), 'front-end-design', 'test skill', 'older fork of the skill')

    const preview = await promotePreview(home, 'a', 'front-end-design')
    expect(preview.duplicates).toEqual([
      { target: 'b', dirName: 'frontend', sameContent: false },
    ])

    const result = await promoteExecute(home, 'a', 'front-end-design')

    expect(result.slug).toBe('front-end-design')
    // t2 keeps its historical folder name, now an alias + symlink
    expect((await lstat(path.join(t2, 'frontend'))).isSymbolicLink()).toBe(true)
    expect(existsSync(path.join(t2, 'frontend.bak'))).toBe(true)
    const manifest = (await import('yaml')).parse(await readFile(path.join(home, 'manifest.yaml'), 'utf8'))
    expect(manifest.aliases['frontend']).toBe('front-end-design')
    // scan still groups them under the canonical slug
    const scan = await scanAll(home)
    expect(scan.targets.find((t) => t.key === 'b')!.managed.some((m) => m.slug === 'front-end-design')).toBe(true)
  })

  it('replaces external hand-made symlinks without .bak (a link is not data)', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'shared-skill'), 'shared-skill')
    // t2 has a hand-made dedup link pointing at an unrelated real dir outside the SSOT
    const elsewhere = path.join(home, 'elsewhere', 'shared-skill')
    await writeSkill(elsewhere, 'shared-skill', 'forked content')
    await symlink(elsewhere, path.join(t2, 'shared-skill'))

    const scan = await scanAll(home)
    const b = scan.targets.find((t) => t.key === 'b')!
    expect(b.external.map((e) => e.dirName)).toEqual(['shared-skill'])
    expect(b.unmanaged).toEqual([])

    const preview = await promotePreview(home, 'a', 'shared-skill')
    expect(preview.duplicates).toEqual([
      { target: 'b', dirName: 'shared-skill', sameContent: false, external: true },
    ])

    await promoteExecute(home, 'a', 'shared-skill')
    // external link replaced by the SSOT link — and NO .bak was created
    expect((await lstat(path.join(t2, 'shared-skill'))).isSymbolicLink()).toBe(true)
    expect(await readlink(path.join(t2, 'shared-skill'))).toBe(path.join(home, 'skills', 'shared-skill'))
    expect(existsSync(path.join(t2, 'shared-skill.bak'))).toBe(false)
    // the external real dir is untouched
    expect(existsSync(path.join(elsewhere, 'SKILL.md'))).toBe(true)
  })

  it('lists inert dirs (no SKILL.md) separately', async () => {
    const { home, t1 } = await makeHome()
    await mkdir(path.join(t1, 'empty-thing'), { recursive: true })
    const scan = await scanAll(home)
    const a = scan.targets.find((t) => t.key === 'a')!
    expect(a.inert).toEqual(['empty-thing'])
    expect(a.unmanaged).toEqual([])
  })

  it('SSOT wins when promoting a diverged copy of an already-shared skill', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'shared'))
    await promoteExecute(home, 'a', 'shared')
    // a NEW diverged copy shows up on b later
    await writeSkill(path.join(t2, 'shared'), 'shared', 'a diverged fork')

    const preview = await promotePreview(home, 'b', 'shared')
    expect(preview.existsInSsot).toBe(true)
    expect(preview.ssotDiffers).toBe(true)
    expect(preview.warnings.some((w) => w.includes('SSOT version wins'))).toBe(true)

    await promoteExecute(home, 'b', 'shared')
    // SSOT content unchanged
    const raw = await readFile(path.join(home, 'skills', 'shared', 'SKILL.md'), 'utf8')
    expect(raw).not.toContain('diverged fork')
    // b's fork preserved as .bak, now linked
    expect(existsSync(path.join(t2, 'shared.bak', 'SKILL.md.bak'))).toBe(true)
    expect((await lstat(path.join(t2, 'shared'))).isSymbolicLink()).toBe(true)
  })
})

describe('sync', () => {
  it('routing and create link/cutover/unlink instantly — syncApply is never needed', async () => {
    const { home, t1, t2 } = await makeHome()
    await writeSkill(path.join(t1, 'alpha'))
    await promoteExecute(home, 'a', 'alpha') // routed a+b, linked a+b

    // a real dir blocks target b BEFORE the skill exists
    await writeSkill(path.join(t2, 'beta'), 'beta', 'local beta')

    // new skill via CRUD, routed everywhere by default (defaults.new_skills=all)
    // — the same call links a and cuts over b (real dir .bak'd, symlink placed)
    await createSsotSkill(home, { name: 'beta', description: 'created in ui' })
    expect((await lstat(path.join(t1, 'beta'))).isSymbolicLink()).toBe(true)
    expect((await lstat(path.join(t2, 'beta'))).isSymbolicLink()).toBe(true)
    expect(existsSync(path.join(t2, 'beta.bak', 'SKILL.md.bak'))).toBe(true)

    // unroute b -> the routing call itself unlinks immediately (only the symlink)
    const unroute = await updateRouting(home, 'beta', ['a'])
    expect(unroute.applied).toEqual([
      { kind: 'unlink', target: 'b', dirName: 'beta', slug: 'beta', reason: 'unrouted' },
    ])
    expect(existsSync(path.join(t2, 'beta'))).toBe(false)
    expect(existsSync(path.join(t2, 'beta.bak'))).toBe(true) // backup untouched
    expect((await syncPlan(home)).clean).toBe(true)

    // re-route b -> the link is back immediately, no syncApply needed
    const reroute = await updateRouting(home, 'beta', ['a', 'b'])
    expect(reroute.applied).toEqual([
      { kind: 'link', target: 'b', dirName: 'beta', slug: 'beta' },
    ])
    expect((await lstat(path.join(t2, 'beta'))).isSymbolicLink()).toBe(true)
    expect((await syncPlan(home)).clean).toBe(true)
  })

  it('syncApply repairs drift a toggle cannot (orphaned links)', async () => {
    const { home, t1, t2 } = await makeHome()
    await createSsotSkill(home, { name: 'beta', description: 'x' }) // routed a+b, linked a+b

    // bypass deleteSsotSkill: remove the SSOT copy directly -> both links orphan
    await rm(path.join(home, 'skills', 'beta'), { recursive: true, force: true })
    const plan = await syncPlan(home)
    expect(plan.actions).toEqual([
      { kind: 'unlink', target: 'a', dirName: 'beta', slug: 'beta', reason: 'orphan' },
      { kind: 'unlink', target: 'b', dirName: 'beta', slug: 'beta', reason: 'orphan' },
    ])
    await syncApply(home)
    expect(existsSync(path.join(t1, 'beta'))).toBe(false)
    expect(existsSync(path.join(t2, 'beta'))).toBe(false)
  })

  it('never touches unmanaged skills', async () => {
    const { home, t2 } = await makeHome()
    await writeSkill(path.join(t2, 'unmanaged-skill'), 'unmanaged-skill')
    const plan = await syncPlan(home)
    expect(plan.actions.filter((a) => a.dirName === 'unmanaged-skill')).toEqual([])
    expect(plan.clean).toBe(true)
  })
})

describe('copy targets', () => {
  /** A third target in copy mode: `<path>/<slug>.md` plain files (T3 Code's ~/.claude/commands). */
  async function addCopyTarget(home: string): Promise<string> {
    const tc = path.join(home, 'harness-c', 'commands')
    const manifest = parse(await readFile(path.join(home, 'manifest.yaml'), 'utf8'))
    manifest.targets.c = { path: tc, enabled: true, mode: 'copy' }
    await writeFile(path.join(home, 'manifest.yaml'), stringify(manifest))
    return tc
  }

  it('routes a skill as a plain <slug>.md copy and removes it when unrouted', async () => {
    const { home } = await makeHome()
    const tc = await addCopyTarget(home)
    await createSsotSkill(home, { name: 'alpha', description: 'x' }) // routed a+b+c

    expect(existsSync(path.join(tc, 'alpha'))).toBe(false) // never a symlink here
    expect(await readFile(path.join(tc, 'alpha.md'), 'utf8')).toBe(await readFile(path.join(home, 'skills', 'alpha', 'SKILL.md'), 'utf8'))

    const scan = await scanAll(home)
    expect(scan.targets.find((t) => t.key === 'c')?.managed).toEqual([{ dirName: 'alpha.md', slug: 'alpha', ok: true }])
    expect((await syncPlan(home)).clean).toBe(true)

    const unroute = await updateRouting(home, 'alpha', ['a'])
    expect(unroute.applied).toContainEqual({ kind: 'unlink', target: 'c', dirName: 'alpha.md', slug: 'alpha', reason: 'unrouted' })
    expect(existsSync(path.join(tc, 'alpha.md'))).toBe(false)
  })

  it('rewrites a stale copy in place once the SSOT changes', async () => {
    const { home } = await makeHome()
    const tc = await addCopyTarget(home)
    await createSsotSkill(home, { name: 'alpha', description: 'x' })
    await saveSkillDoc(home, 'alpha', '---\nname: alpha\ndescription: changed\n---\n\nNew body.\n')

    const plan = await syncPlan(home)
    expect(plan.actions).toEqual([{ kind: 'link', target: 'c', dirName: 'alpha.md', slug: 'alpha' }])
    await syncApply(home)
    expect(await readFile(path.join(tc, 'alpha.md'), 'utf8')).toContain('New body.')
    expect(existsSync(path.join(tc, 'alpha.md.bak'))).toBe(false) // ours, not data — no .bak churn
  })

  it('promote writes a copy (not a symlink) to a copy target', async () => {
    const { home, t1, t2 } = await makeHome()
    const tc = await addCopyTarget(home)
    await writeSkill(path.join(t1, 'gamma'), 'gamma', 'g', 'Promoted body.')
    await writeSkill(path.join(t2, 'gamma'), 'gamma', 'g', 'Diverged copy.')

    // explicit targets: real dirs on a (source) and b cut over to symlinks, a plain file on c
    const res = await promoteExecute(home, 'a', 'gamma', ['a', 'b', 'c'])
    expect(res.links).toEqual([{ target: 'a', dirName: 'gamma' }, { target: 'b', dirName: 'gamma' }, { target: 'c', dirName: 'gamma.md' }])
    expect(res.backups.map((b) => `${b.target}/${b.bakName}`)).toEqual(['a/gamma.bak', 'b/gamma.bak'])
    expect((await lstat(path.join(t2, 'gamma'))).isSymbolicLink()).toBe(true)
    expect((await lstat(path.join(tc, 'gamma.md'))).isFile()).toBe(true)
    expect(await readFile(path.join(tc, 'gamma.md'), 'utf8')).toContain('Promoted body.')
  })

  it('keeps a foreign file in the slot as .bak before writing the copy', async () => {
    const { home } = await makeHome()
    const tc = await addCopyTarget(home)
    await mkdir(tc, { recursive: true })
    await writeFile(path.join(tc, 'beta.md'), '---\nname: someone-elses-command\n---\nhand written\n')

    await createSsotSkill(home, { name: 'beta', description: 'x' })
    expect(await readFile(path.join(tc, 'beta.md.bak'), 'utf8')).toContain('hand written')
    expect(await readFile(path.join(tc, 'beta.md'), 'utf8')).toContain('name: beta')
    expect((await scanAll(home)).targets.find((t) => t.key === 'c')?.backups.map((b) => b.dirName)).toEqual(['beta.md.bak'])
  })
})

describe('backups', () => {
  it('restores a backup: removes symlink, renames dir + file back, updates routing', async () => {
    const { home, t1 } = await makeHome()
    await writeSkill(path.join(t1, 'gamma'))
    await promoteExecute(home, 'a', 'gamma')
    expect(existsSync(path.join(t1, 'gamma.bak'))).toBe(true)

    await restoreBackup(home, 'a', 'gamma.bak')

    expect(existsSync(path.join(t1, 'gamma'))).toBe(true)
    expect((await lstat(path.join(t1, 'gamma'))).isDirectory()).toBe(true)
    expect(existsSync(path.join(t1, 'gamma', 'SKILL.md'))).toBe(true)
    expect(existsSync(path.join(t1, 'gamma.bak'))).toBe(false)
    const manifest = (await import('yaml')).parse(await readFile(path.join(home, 'manifest.yaml'), 'utf8'))
    expect(manifest.routing['gamma']).toEqual([]) // gamma was only routed to a; restore removed it
  })

  it('deletes a backup', async () => {
    const { home, t1 } = await makeHome()
    await writeSkill(path.join(t1, 'delta'))
    await promoteExecute(home, 'a', 'delta')
    await deleteBackup(home, 'a', 'delta.bak')
    expect(existsSync(path.join(t1, 'delta.bak'))).toBe(false)
  })
})

describe('ssot skills CRUD', () => {
  it('creates, lists, saves, reroutes, and deletes', async () => {
    const { home, t1 } = await makeHome()
    const slug = await createSsotSkill(home, {
      name: 'New Skill',
      description: 'fresh',
      body: 'Some body',
    })
    expect(slug).toBe('new-skill')

    let list = await listSsotSkills(home)
    expect(list.map((s) => s.slug)).toContain('new-skill')
    expect(list.find((s) => s.slug === 'new-skill')!.routing).toEqual(['a', 'b'])

    const detail = await getSsotSkill(home, 'new-skill')
    expect(detail.frontmatter!.name).toBe('New Skill')

    await saveSkillDoc(home, 'new-skill', `---\nname: New Skill\ndescription: updated\n---\n\nbody v2\n`)
    expect((await getSsotSkill(home, 'new-skill')).raw).toContain('body v2')

    // createSkill routed everywhere; links land on disk immediately
    expect((await lstat(path.join(t1, 'new-skill'))).isSymbolicLink()).toBe(true)

    const res = await deleteSsotSkill(home, 'new-skill')
    expect(res.removed).toContain('a/new-skill')
    expect(existsSync(path.join(t1, 'new-skill'))).toBe(false)
    expect((await listSsotSkills(home)).map((s) => s.slug)).not.toContain('new-skill')
  })

  it('refuses invalid docs on save', async () => {
    const { home } = await makeHome()
    await createSsotSkill(home, { name: 'x', description: 'y' })
    await expect(saveSkillDoc(home, 'x', 'garbage without frontmatter')).rejects.toThrow(/frontmatter/)
  })
})

describe('skill provenance (author/source/link)', () => {
  it('create serializes the fields into SKILL.md and they flow into summary + detail', async () => {
    const { home } = await makeHome()
    const slug = await createSsotSkill(home, {
      name: 'Provenanced',
      description: 'has provenance',
      author: '  Alice  ', // trimmed on write
      source: 'github',
      link: ' https://github.com/alice/skill ',
    })
    expect(slug).toBe('provenanced')

    const raw = await readFile(path.join(home, 'skills', slug, 'SKILL.md'), 'utf8')
    expect(raw).toContain('author: Alice')
    expect(raw).toContain('source: github')
    expect(raw).toContain('link: https://github.com/alice/skill')

    const summary = (await listSsotSkills(home)).find((s) => s.slug === slug)!
    expect(summary.author).toBe('Alice')
    expect(summary.source).toBe('github')
    expect(summary.link).toBe('https://github.com/alice/skill')

    const detail = await getSsotSkill(home, slug)
    expect(detail.frontmatter!.author).toBe('Alice')
    expect(detail.frontmatter!.source).toBe('github')
    expect(detail.frontmatter!.link).toBe('https://github.com/alice/skill')
  })

  it('create without the fields omits the keys and lists with nulls (backward compat)', async () => {
    const { home } = await makeHome()
    const slug = await createSsotSkill(home, {
      name: 'Bare',
      description: 'no provenance',
      author: '   ', // whitespace-only counts as unset
      link: '', // empty string counts as unset
    })

    const raw = await readFile(path.join(home, 'skills', slug, 'SKILL.md'), 'utf8')
    expect(raw).not.toContain('author:')
    expect(raw).not.toContain('source:')
    expect(raw).not.toContain('link:')

    const summary = (await listSsotSkills(home)).find((s) => s.slug === slug)!
    expect(summary.author).toBeNull()
    expect(summary.source).toBeNull()
    expect(summary.link).toBeNull()

    // pre-existing skills (no fields in frontmatter at all) also list with nulls
    await writeSkill(path.join(home, 'skills', 'legacy-skill'), 'legacy-skill')
    const legacy = (await listSsotSkills(home)).find((s) => s.slug === 'legacy-skill')!
    expect(legacy.author).toBeNull()
    expect(legacy.source).toBeNull()
    expect(legacy.link).toBeNull()
  })

  it('saveSkillDoc round-trips a doc containing the fields', async () => {
    const { home } = await makeHome()
    await createSsotSkill(home, { name: 'RT', description: 'round trip' })
    const text =
      '---\nname: RT\ndescription: updated\nauthor: Bob\nsource: internal\nlink: https://example.com/s\n---\n\nbody v2\n'
    await saveSkillDoc(home, 'rt', text)

    const detail = await getSsotSkill(home, 'rt')
    expect(detail.raw).toBe(text)
    expect(detail.frontmatter!.author).toBe('Bob')
    expect(detail.frontmatter!.source).toBe('internal')
    expect(detail.frontmatter!.link).toBe('https://example.com/s')

    // parse/serialize keeps them too (no passthrough loss)
    const doc = parseSkillDoc(text)!
    expect(serializeSkillDoc(doc)).toContain('source: internal')
    expect(parseSkillDoc(serializeSkillDoc(doc))!.frontmatter.link).toBe('https://example.com/s')
  })

  it('rejects an unknown source enum value (documented strictness)', () => {
    expect(parseSkillDoc('---\nname: x\ndescription: d\nsource: npm\n---\nbody')).toBeNull()
  })

  it('keeps a malformed link parsable — plain string, the UI lints it', () => {
    const doc = parseSkillDoc('---\nname: x\ndescription: d\nlink: not a url\n---\nbody')!
    expect(doc.frontmatter.link).toBe('not a url')
  })
})

describe('projectLastActivity', () => {
  it('uses the git HEAD committer date for repos', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-act-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@test.test'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    await writeFile(path.join(dir, 'README.md'), 'hello\n')
    execFileSync('git', ['add', '-A'], { cwd: dir })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })

    const iso = await projectLastActivity(dir)
    expect(iso).not.toBeNull()
    expect(new Date(iso!).toISOString()).toBe(iso) // strict ISO
    expect(Math.abs(Date.parse(iso!) - Date.now())).toBeLessThan(10 * 60_000)
  })

  it('falls back to the newest harness SKILL.md mtime for non-repos', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-act-'))
    await writeSkill(path.join(dir, '.claude', 'skills', 'foo'), 'foo')
    // pin the SKILL.md to a fixed past date — proves the file mtime (not the dir's) wins
    const pinned = new Date('2024-05-01T12:00:00.000Z')
    await utimes(path.join(dir, '.claude', 'skills', 'foo', 'SKILL.md'), pinned, pinned)

    expect(await projectLastActivity(dir)).toBe('2024-05-01T12:00:00.000Z')
  })

  it('falls back to the dir mtime when there are no skills, and null when missing', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-act-'))
    const st = await stat(dir)
    expect(await projectLastActivity(dir)).toBe(st.mtime.toISOString())
    expect(await projectLastActivity(path.join(dir, 'does-not-exist'))).toBeNull()
  })
})

describe('findProjectIcon', () => {
  it('finds public/favicon.png', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    await mkdir(path.join(root, 'public'), { recursive: true })
    await writeFile(path.join(root, 'public', 'favicon.png'), 'not really png')

    expect(await findProjectIcon(root)).toEqual({
      path: path.join(root, 'public', 'favicon.png'),
      mime: 'image/png',
    })
  })

  it('follows the first icon <link> in index.html', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    await mkdir(path.join(root, 'static', 'img'), { recursive: true })
    await writeFile(path.join(root, 'static', 'img', 'icon.svg'), '<svg/>')
    await writeFile(
      path.join(root, 'index.html'),
      '<html><head><link rel="stylesheet" href="/style.css">' +
        '<link rel="icon" href="/static/img/icon.svg"></head></html>',
    )

    expect(await findProjectIcon(root)).toEqual({
      path: path.join(root, 'static', 'img', 'icon.svg'),
      mime: 'image/svg+xml',
    })
  })

  it('handles relative apple-touch-icon hrefs', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    await writeFile(path.join(root, 'touch.webp'), 'x')
    await writeFile(path.join(root, 'index.html'), `<link rel='apple-touch-icon' href='./touch.webp'>`)

    expect(await findProjectIcon(root)).toEqual({
      path: path.join(root, 'touch.webp'),
      mime: 'image/webp',
    })
  })

  it('rejects traversal hrefs even when the target file exists outside the root', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    const root = path.join(parent, 'proj')
    await mkdir(root, { recursive: true })
    await mkdir(path.join(parent, 'secrets'), { recursive: true })
    await writeFile(path.join(parent, 'secrets', 'icon.png'), 'escaped')
    await writeFile(path.join(root, 'index.html'), '<link rel="icon" href="../secrets/icon.png">')

    expect(await findProjectIcon(root)).toBeNull()
  })

  it('rejects ../../etc/passwd-style hrefs and finds nothing in bare dirs', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    await writeFile(path.join(root, 'index.html'), '<link rel="shortcut icon" href="../../etc/passwd">')
    expect(await findProjectIcon(root)).toBeNull()

    const bare = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-icon-'))
    expect(await findProjectIcon(bare)).toBeNull()
  })
})

describe('projects', () => {
  it('auto-promotes discoveries with skills (auto:true, skillCount) and keeps skill-less ones as suggestions', async () => {
    const { home } = await makeHome()
    const skilled = path.join(home, 'dev', 'skilled')
    await writeSkill(path.join(skilled, '.claude', 'skills', 'x'), 'x')
    await writeSkill(path.join(skilled, '.zcode', 'skills', 'y'), 'y')
    await writeSkill(path.join(skilled, '.claude', 'skills', '.hidden'), 'hidden') // dot dir: skipped
    await mkdir(path.join(skilled, '.claude', 'skills', 'inert'), { recursive: true }) // no SKILL.md: skipped
    const bare = path.join(home, 'dev', 'bare')
    await mkdir(path.join(bare, '.cursor'), { recursive: true }) // marker, no skills

    const { projects, discovered } = await listProjects(home)

    const skilledReal = await realpath(skilled)
    const row = projects.find((p) => p.path === skilledReal)!
    expect(row).toBeDefined()
    expect(row.auto).toBe(true)
    expect(row.skillCount).toBe(2)
    expect(row.markers).toEqual(['.zcode', '.claude'])
    expect(row.addedAt).toBeNull()
    expect(row.name).toBe('skilled')

    const bareReal = await realpath(bare)
    expect(projects.find((p) => p.path === bareReal)).toBeUndefined()
    expect(discovered.find((d) => d.path === bareReal)).toBeDefined()
    expect(discovered.find((d) => d.path === skilledReal)).toBeUndefined()
  })

  it('decorates registered entries with skillCount/markers and prefers them over auto-detection', async () => {
    const { home } = await makeHome()
    const proj = path.join(home, 'dev', 'reg-proj')
    await writeSkill(path.join(proj, '.claude', 'skills', 'one'), 'one')

    const added = await addProject(home, proj)
    expect(added.path).toBe(await realpath(proj))

    const { projects, discovered } = await listProjects(home)
    const row = projects.find((p) => p.path === added.path)!
    expect(row.auto).toBe(false)
    expect(row.skillCount).toBe(1)
    expect(row.markers).toEqual(['.claude'])
    expect(row.addedAt).toBe(added.addedAt)
    expect(row.lastActivity).toBeTypeOf('string')
    // the registered entry wins the dedup — no duplicate auto row, no suggestion
    expect(projects.filter((p) => p.path === added.path).length).toBe(1)
    expect(discovered.find((d) => d.path === added.path)).toBeUndefined()
  })

  it('removeProject on an auto-detected project ignores it — gone from both lists and stays gone', async () => {
    const { home } = await makeHome()
    const proj = path.join(home, 'dev', 'auto-proj')
    await writeSkill(path.join(proj, '.claude', 'skills', 'x'), 'x')
    const projReal = await realpath(proj)

    let listed = await listProjects(home)
    expect(listed.projects.find((p) => p.path === projReal)).toBeDefined()

    await removeProject(home, proj) // non-realpath input exercises the normalized compare
    listed = await listProjects(home)
    expect(listed.projects.find((p) => p.path === projReal)).toBeUndefined()
    expect(listed.discovered.find((d) => d.path === projReal)).toBeUndefined()

    // stays gone on the next listing (ignored persisted in projects.yaml)
    listed = await listProjects(home)
    expect(listed.projects.find((p) => p.path === projReal)).toBeUndefined()
    expect((await loadProjectsFile(home)).ignored).toContain(projReal)
  })

  it('addProject un-ignores a previously removed project', async () => {
    const { home } = await makeHome()
    const proj = path.join(home, 'dev', 'back')
    await writeSkill(path.join(proj, '.claude', 'skills', 'x'), 'x')
    const projReal = await realpath(proj)

    await removeProject(home, proj)
    expect((await loadProjectsFile(home)).ignored).toContain(projReal)

    await addProject(home, proj)
    expect((await loadProjectsFile(home)).ignored).not.toContain(projReal)
    const { projects } = await listProjects(home)
    const row = projects.find((p) => p.path === projReal)!
    expect(row.auto).toBe(false)
    expect(row.skillCount).toBe(1)
  })

  it('sorts projects by lastActivity descending', async () => {
    const { home } = await makeHome()
    const older = path.join(home, 'dev', 'older')
    const newer = path.join(home, 'dev', 'newer')
    await writeSkill(path.join(older, '.claude', 'skills', 'a'), 'a')
    await writeSkill(path.join(newer, '.claude', 'skills', 'b'), 'b')
    // non-git projects: lastActivity = newest SKILL.md mtime — pin them apart
    const oldDate = new Date('2024-01-01T00:00:00.000Z')
    const newDate = new Date('2024-06-01T00:00:00.000Z')
    await utimes(path.join(older, '.claude', 'skills', 'a', 'SKILL.md'), oldDate, oldDate)
    await utimes(path.join(newer, '.claude', 'skills', 'b', 'SKILL.md'), newDate, newDate)

    const olderReal = await realpath(older)
    const newerReal = await realpath(newer)

    const { projects } = await listProjects(home)
    const olderRow = projects.find((p) => p.path === olderReal)!
    const newerRow = projects.find((p) => p.path === newerReal)!
    expect(olderRow).toBeDefined()
    expect(newerRow).toBeDefined()
    expect(projects.indexOf(newerRow)).toBeLessThan(projects.indexOf(olderRow))
  })

  it('projects.yaml without an ignored key parses with ignored: [] and round-trips', async () => {
    const { home } = await makeHome()
    await writeFile(path.join(home, 'projects.yaml'), stringify({ projects: [] })) // no ignored key

    const file = await loadProjectsFile(home)
    expect(file.projects).toEqual([])
    expect(file.ignored).toEqual([])

    await saveProjectsFile(home, { projects: [], ignored: ['/tmp/gone'] })
    expect((await loadProjectsFile(home)).ignored).toEqual(['/tmp/gone'])
  })

  it('countProjectSkills follows symlinked skill dirs and skips dot dirs / missing SKILL.md', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-count-'))
    // managed skill: real dir outside the project, symlinked in
    const elsewhere = path.join(root, 'ssot', 'managed')
    await writeSkill(elsewhere, 'managed')
    await mkdir(path.join(root, 'proj', '.claude', 'skills'), { recursive: true })
    await symlink(elsewhere, path.join(root, 'proj', '.claude', 'skills', 'managed'))
    await writeSkill(path.join(root, 'proj', '.claude', 'skills', 'real'), 'real')
    await writeSkill(path.join(root, 'proj', '.claude', 'skills', '.hidden'), 'hidden') // dot dir
    await mkdir(path.join(root, 'proj', '.claude', 'skills', 'inert'), { recursive: true }) // no SKILL.md
    await writeSkill(path.join(root, 'proj', '.cursor', 'skills', 'cur'), 'cur') // second marker

    expect(await countProjectSkills(path.join(root, 'proj'))).toBe(3)
  })
})
