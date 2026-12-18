import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { lstat, mkdir, mkdtemp, readlink, realpath, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createApp } from '../src/app.ts'

// ---------------------------------------------------------------- fixture

/** Temp SSOT home: manifest with 2 fake targets, projects.yaml, git repo ready for commits. */
async function makeHome(): Promise<{ home: string; t1: string; t2: string }> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-api-'))
  const t1 = path.join(home, 'harness-a', 'skills')
  const t2 = path.join(home, 'harness-b', 'skills')
  await mkdir(path.join(home, 'skills'), { recursive: true })
  await mkdir(t1, { recursive: true })
  await mkdir(t2, { recursive: true })
  const q = (s: string) => JSON.stringify(s) // YAML double-quoted string
  const manifest = [
    'targets:',
    `  a: { path: ${q(t1)}, enabled: true }`,
    `  b: { path: ${q(t2)}, enabled: true }`,
    'aliases: {}',
    'routing: {}',
    'defaults:',
    "  new_skills: 'all'",
    '  auto_push: false',
    '  backup_retention_days: 0',
    `  dev_roots: [${q(path.join(home, 'dev'))}]`,
    '',
  ].join('\n')
  await writeFile(path.join(home, 'manifest.yaml'), manifest)
  await writeFile(path.join(home, 'projects.yaml'), 'projects: []\n')
  execFileSync('git', ['init', '-q'], { cwd: home })
  execFileSync('git', ['config', 'user.email', 'test@test.test'], { cwd: home })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: home })
  return { home, t1, t2 }
}

async function writeSkill(dir: string, name: string, description = 'test skill'): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nDo things.\n`,
  )
}

// ---------------------------------------------------------------- server

let server: Server
let base: string

beforeAll(async () => {
  server = createServer(createApp())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  base = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err === undefined ? resolve() : reject(err))),
  )
})

const JSON_HEADERS = { 'content-type': 'application/json' }

function get(p: string): Promise<Response> {
  return fetch(base + p)
}

function send(p: string, method: string, body?: unknown): Promise<Response> {
  return fetch(base + p, { method, headers: JSON_HEADERS, body: JSON.stringify(body ?? {}) })
}

/** Point every mutating route at a fresh temp fixture — never the real ~/.pigeonmd. */
function useHome(home: string): void {
  process.env.PIGEONMD_HOME = home
}

// ---------------------------------------------------------------- tests

describe('GET /api/scan', () => {
  it('classifies unmanaged skills per target', async () => {
    const { home, t1, t2 } = await makeHome()
    useHome(home)
    await writeSkill(path.join(t1, 'react-doctor'))
    await writeSkill(path.join(t2, 'other-skill'))

    const res = await get('/api/scan')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { home: string; targets: { key: string; unmanaged: { dirName: string }[] }[] }
    expect(body.home).toBe(home)
    const a = body.targets.find((t) => t.key === 'a')!
    const b = body.targets.find((t) => t.key === 'b')!
    expect(a.unmanaged.map((u) => u.dirName)).toEqual(['react-doctor'])
    expect(b.unmanaged.map((u) => u.dirName)).toEqual(['other-skill'])
  })
})

describe('promote', () => {
  it('preview is read-only and reports duplicates', async () => {
    const { home, t1, t2 } = await makeHome()
    useHome(home)
    await writeSkill(path.join(t1, 'react-doctor'), 'react-doctor', 'canonical')
    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'older copy')

    const res = await get('/api/promote/preview?source=a&skill=react-doctor')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { slug: string; duplicates: unknown[]; suggestedTargets: string[] }
    expect(body.slug).toBe('react-doctor')
    expect(body.duplicates).toEqual([{ target: 'b', dirName: 'react-doctor', sameContent: false }])
    expect(body.suggestedTargets).toEqual(['a', 'b'])
    expect(existsSync(path.join(home, 'skills', 'react-doctor'))).toBe(false)
  })

  it('POST /api/promote runs the cutover (.bak + symlink in the fixture)', async () => {
    const { home, t1, t2 } = await makeHome()
    useHome(home)
    await writeSkill(path.join(t1, 'react-doctor'), 'react-doctor', 'canonical')
    await writeSkill(path.join(t2, 'react-doctor'), 'react-doctor', 'older copy')

    const res = await send('/api/promote', 'POST', { source: 'a', skill: 'react-doctor' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { slug: string; copiedToSsot: boolean; links: unknown[]; backups: unknown[] }
    expect(body.slug).toBe('react-doctor')
    expect(body.copiedToSsot).toBe(true)

    for (const t of [t1, t2]) {
      const link = path.join(t, 'react-doctor')
      expect((await lstat(link)).isSymbolicLink()).toBe(true)
      expect(await readlink(link)).toBe(path.join(home, 'skills', 'react-doctor'))
      expect(existsSync(path.join(t, 'react-doctor.bak', 'SKILL.md.bak'))).toBe(true)
      expect(existsSync(path.join(t, 'react-doctor.bak', 'SKILL.md'))).toBe(false)
    }

    // the cutover committed to the fixture repo
    const git = (await (await get('/api/git/status')).json()) as {
      isRepo: boolean
      recent: { subject: string }[]
    }
    expect(git.isRepo).toBe(true)
    expect(git.recent[0]!.subject).toContain('promote react-doctor')
  })
})

describe('sync', () => {
  it('routing POST applies the change on disk immediately', async () => {
    const { home, t1, t2 } = await makeHome()
    useHome(home)

    // create via API (defaults.new_skills=all -> routed to a+b); links land immediately
    const created = await send('/api/skills', 'POST', { name: 'Beta Skill', description: 'from ui' })
    expect(created.status).toBe(200)
    expect((await created.json()) as unknown).toEqual({ slug: 'beta-skill' })
    expect((await lstat(path.join(t1, 'beta-skill'))).isSymbolicLink()).toBe(true)
    expect((await lstat(path.join(t2, 'beta-skill'))).isSymbolicLink()).toBe(true)

    // routing change: unroute b — same request removes the link from disk
    const upd = await send('/api/skills/beta-skill/routing', 'POST', { targets: ['a'] })
    expect(upd.status).toBe(200)
    const updBody = (await upd.json()) as { applied: unknown[]; commit: string }
    expect(updBody.applied).toEqual([
      { kind: 'unlink', target: 'b', dirName: 'beta-skill', slug: 'beta-skill', reason: 'unrouted' },
    ])
    expect(existsSync(path.join(t2, 'beta-skill'))).toBe(false)

    const plan = await get('/api/sync/plan')
    expect(plan.status).toBe(200)
    const body = (await plan.json()) as { actions: unknown[]; clean: boolean }
    expect(body.clean).toBe(true)
  })
})

describe('skills CRUD', () => {
  it('PUT /api/skills/:slug rejects an invalid doc with 400', async () => {
    const { home } = await makeHome()
    useHome(home)
    const created = await send('/api/skills', 'POST', { name: 'X', description: 'y' })
    const { slug } = (await created.json()) as { slug: string }

    const res = await send(`/api/skills/${slug}`, 'PUT', { text: 'garbage without frontmatter' })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toMatch(/frontmatter/)
  })

  it('returns {error} for a 404 unknown skill', async () => {
    const { home } = await makeHome()
    useHome(home)
    const res = await get('/api/skills/nope')
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: string }
    expect(Object.keys(body)).toEqual(['error'])
    expect(body.error).toMatch(/not found/)
  })

  it('unknown API routes get a JSON 404', async () => {
    const { home } = await makeHome()
    useHome(home)
    const res = await get('/api/definitely-not-a-route')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not found' })
  })

  it('support files round-trip and traversal is rejected', async () => {
    const { home } = await makeHome()
    useHome(home)
    const { slug } = (await (await send('/api/skills', 'POST', { name: 'Filer', description: 'd' })).json()) as { slug: string }

    const wrote = await send(`/api/skills/${slug}/file`, 'POST', { path: 'refs/extra.md', content: 'ref material\n' })
    expect(wrote.status).toBe(204)

    const read = await get(`/api/skills/${slug}/file?path=refs/extra.md`)
    expect(read.status).toBe(200)
    expect((await read.json()) as unknown).toEqual({ content: 'ref material\n' })

    const evil = await get(`/api/skills/${slug}/file?path=../manifest.yaml`)
    expect(evil.status).toBe(400)
    expect(((await evil.json()) as { error: string }).error).toMatch(/invalid file path/)

    const abs = await get(`/api/skills/${slug}/file?path=${encodeURIComponent(path.join(home, 'manifest.yaml'))}`)
    expect(abs.status).toBe(400)
  })

  it('lists created skills via GET /api/skills', async () => {
    const { home } = await makeHome()
    useHome(home)
    await send('/api/skills', 'POST', { name: 'Listed Skill', description: 'desc' })
    const res = await get('/api/skills')
    const body = (await res.json()) as { slug: string; name: string; routing: string[] }[]
    expect(body.map((s) => s.slug)).toContain('listed-skill')
    expect(body.find((s) => s.slug === 'listed-skill')!.routing).toEqual(['a', 'b'])
  })

  it('provenance fields (author/source/link) flow through detail frontmatter and summary', async () => {
    const { home } = await makeHome()
    useHome(home)

    const created = await send('/api/skills', 'POST', {
      name: 'Sourced Skill',
      description: 'from github',
      author: 'Alice',
      source: 'github',
      link: 'https://github.com/alice/sourced-skill',
    })
    expect(created.status).toBe(200)
    expect(((await created.json()) as { slug: string }).slug).toBe('sourced-skill')

    const detail = await get('/api/skills/sourced-skill')
    expect(detail.status).toBe(200)
    const detailBody = (await detail.json()) as { raw: string; frontmatter: Record<string, unknown> }
    expect(detailBody.frontmatter.author).toBe('Alice')
    expect(detailBody.frontmatter.source).toBe('github')
    expect(detailBody.frontmatter.link).toBe('https://github.com/alice/sourced-skill')
    expect(detailBody.raw).toContain('author: Alice')

    const list = (await (await get('/api/skills')).json()) as {
      slug: string
      author: string | null
      source: string | null
      link: string | null
    }[]
    const sourced = list.find((s) => s.slug === 'sourced-skill')!
    expect(sourced.author).toBe('Alice')
    expect(sourced.source).toBe('github')
    expect(sourced.link).toBe('https://github.com/alice/sourced-skill')
  })

  it('skills created without provenance fields list with nulls', async () => {
    const { home } = await makeHome()
    useHome(home)
    await send('/api/skills', 'POST', { name: 'Plain Skill', description: 'd' })

    const list = (await (await get('/api/skills')).json()) as {
      slug: string
      author: string | null
      source: string | null
      link: string | null
    }[]
    const plain = list.find((s) => s.slug === 'plain-skill')!
    expect(plain.author).toBeNull()
    expect(plain.source).toBeNull()
    expect(plain.link).toBeNull()
  })
})

describe('projects', () => {
  it('registers, details, promotes, and publishes', async () => {
    const { home } = await makeHome()
    useHome(home)
    const proj = path.join(home, 'my-proj')
    await writeSkill(path.join(proj, '.claude', 'skills', 'thing'), 'thing', 'a project skill')

    const added = await send('/api/projects', 'POST', { path: proj })
    expect(added.status).toBe(200)
    expect(((await added.json()) as { name: string }).name).toBe('my-proj')

    // addProject registers the realpath (macOS tmpdirs are symlinked /var -> /private/var)
    const projReal = await realpath(proj)
    const listed = (await (await get('/api/projects')).json()) as { projects: { path: string }[]; discovered: unknown[] }
    expect(listed.projects.map((p) => p.path)).toContain(projReal)

    const detail = await get(`/api/projects/detail?path=${encodeURIComponent(projReal)}`)
    expect(detail.status).toBe(200)
    const detailBody = (await detail.json()) as { dirs: { dir: string; skills: { dirName: string }[] }[]; inRegistry: boolean }
    expect(detailBody.inRegistry).toBe(true)
    expect(detailBody.dirs).toMatchObject([{ dir: '.claude/skills', skills: [{ dirName: 'thing', name: 'thing' }] }])

    const promoted = await send('/api/projects/promote', 'POST', { projectPath: proj, dir: '.claude/skills', skill: 'thing' })
    expect(promoted.status).toBe(200)
    expect((await promoted.json()) as unknown).toEqual({ slug: 'thing' })

    const published = await send('/api/projects/publish', 'POST', { slug: 'thing', projectPath: proj, dir: '.agents/skills' })
    expect(published.status).toBe(200)
    expect((await published.json()) as unknown).toEqual({ published: '.agents/skills/thing' })
    expect(existsSync(path.join(proj, '.agents', 'skills', 'thing', 'SKILL.md'))).toBe(true)

    const removed = await send(`/api/projects?path=${encodeURIComponent(projReal)}`, 'DELETE')
    expect(removed.status).toBe(204)
  })
})

describe('project activity + icons', () => {
  it('GET /api/projects returns registered + auto entries with skillCount/lastActivity, skill-less stay discovered', async () => {
    const { home } = await makeHome()
    useHome(home)

    // registered: a git repo with a commit -> HEAD committer date, close to now
    const proj = path.join(home, 'dev', 'active-proj')
    await mkdir(path.join(proj, '.claude'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: proj })
    execFileSync('git', ['config', 'user.email', 'test@test.test'], { cwd: proj })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: proj })
    await writeFile(path.join(proj, '.claude', 'settings.json'), '{}')
    execFileSync('git', ['add', '-A'], { cwd: proj })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: proj })
    expect((await send('/api/projects', 'POST', { path: proj })).status).toBe(200)

    // auto-detected: non-git with a harness skill -> lastActivity = SKILL.md mtime
    const other = path.join(home, 'dev', 'plain-proj')
    await writeSkill(path.join(other, '.claude', 'skills', 'foo'), 'foo')

    // suggestion: marker dir without any skills -> lastActivity = dir mtime
    const bare = path.join(home, 'dev', 'bare-proj')
    await mkdir(path.join(bare, '.cursor'), { recursive: true })

    const res = await get('/api/projects')
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      projects: {
        path: string
        auto: boolean
        skillCount: number
        markers: string[]
        lastActivity: string | null
        addedAt: string | null
      }[]
      discovered: { path: string; markers: string[]; lastActivity: string | null }[]
    }

    const projReal = await realpath(proj)
    const reg = body.projects.find((p) => p.path === projReal)!
    expect(reg).toBeDefined()
    expect(reg.auto).toBe(false)
    expect(reg.skillCount).toBe(0) // marker dir, no skills
    expect(reg.markers).toEqual(['.claude'])
    expect(reg.addedAt).toBeTypeOf('string')
    expect(reg.lastActivity).toBeTypeOf('string')
    expect(Math.abs(Date.parse(reg.lastActivity!) - Date.now())).toBeLessThan(10 * 60_000)

    const otherReal = await realpath(other)
    const auto = body.projects.find((p) => p.path === otherReal)!
    expect(auto).toBeDefined()
    expect(auto.auto).toBe(true)
    expect(auto.skillCount).toBe(1)
    expect(auto.markers).toEqual(['.claude'])
    expect(auto.addedAt).toBeNull()
    expect(auto.lastActivity).toBeTypeOf('string')
    expect(Math.abs(Date.parse(auto.lastActivity!) - Date.now())).toBeLessThan(10 * 60_000)

    const bareReal = await realpath(bare)
    expect(body.projects.find((p) => p.path === bareReal)).toBeUndefined()
    const disc = body.discovered.find((p) => p.path === bareReal)!
    expect(disc).toBeDefined()
    expect(disc.markers).toEqual(['.cursor'])
    expect(disc.lastActivity).toBeTypeOf('string')
    expect(Math.abs(Date.parse(disc.lastActivity!) - Date.now())).toBeLessThan(10 * 60_000)
  })

  it('DELETE /api/projects removes an auto-detected project; it stays gone on re-list', async () => {
    const { home } = await makeHome()
    useHome(home)
    const proj = path.join(home, 'dev', 'auto-del')
    await writeSkill(path.join(proj, '.claude', 'skills', 'x'), 'x')
    const projReal = await realpath(proj)

    const before = (await (await get('/api/projects')).json()) as { projects: { path: string }[] }
    expect(before.projects.find((p) => p.path === projReal)).toBeDefined()

    const res = await send(`/api/projects?path=${encodeURIComponent(projReal)}`, 'DELETE')
    expect(res.status).toBe(204)

    // two fresh listings: absent from both lists (ignore persisted in projects.yaml)
    for (let i = 0; i < 2; i++) {
      const body = (await (await get('/api/projects')).json()) as {
        projects: { path: string }[]
        discovered: { path: string }[]
      }
      expect(body.projects.find((p) => p.path === projReal)).toBeUndefined()
      expect(body.discovered.find((d) => d.path === projReal)).toBeUndefined()
    }
  })

  it('GET /api/projects/icon serves a favicon and 404s without one', async () => {
    const { home } = await makeHome()
    useHome(home)

    const withIcon = path.join(home, 'dev', 'iconed')
    await mkdir(path.join(withIcon, 'public'), { recursive: true })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await writeFile(path.join(withIcon, 'public', 'favicon.png'), png)

    const ok = await get(`/api/projects/icon?path=${encodeURIComponent(withIcon)}`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(png)

    const bare = path.join(home, 'dev', 'bare')
    await mkdir(bare, { recursive: true })
    const missing = await get(`/api/projects/icon?path=${encodeURIComponent(bare)}`)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'no icon found' })

    // path validation: missing dir -> 404, missing param -> 400
    const notDir = await get(`/api/projects/icon?path=${encodeURIComponent(path.join(home, 'nope'))}`)
    expect(notDir.status).toBe(404)
    const noParam = await get('/api/projects/icon')
    expect(noParam.status).toBe(400)
  })
})

describe('settings', () => {
  it('GET returns manifest + discoveredTargets, PUT round-trips', async () => {
    const { home } = await makeHome()
    useHome(home)
    const res = await get('/api/settings')
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      manifest: { targets: Record<string, { enabled: boolean }> }
      discoveredTargets: unknown[]
    }
    expect(body.manifest.targets.a!.enabled).toBe(true)
    expect(Array.isArray(body.discoveredTargets)).toBe(true)

    const manifest = {
      ...body.manifest,
      targets: { ...body.manifest.targets, b: { ...body.manifest.targets.b!, enabled: false } },
    }
    const put = await send('/api/settings', 'PUT', manifest)
    expect(put.status).toBe(204)
    const after = (await (await get('/api/settings')).json()) as { manifest: { targets: Record<string, { enabled: boolean }> } }
    expect(after.manifest.targets.b!.enabled).toBe(false)

    const bad = await send('/api/settings', 'PUT', { ...manifest, targets: { 'Bad_Key': { path: '/x', enabled: true } } })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toMatch(/Bad_Key/)
  })
})

describe('validation', () => {
  it('rejects malformed bodies with 400 and an {error} shape', async () => {
    const { home } = await makeHome()
    useHome(home)
    const res = await send('/api/skills', 'POST', { description: 'no name field' })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(Object.keys(body)).toEqual(['error'])
    expect(typeof body.error).toBe('string')
    expect(body.error.length).toBeGreaterThan(0)
  })
})

describe('Backup requests', () => {
  it('requires a GitHub URL, explicit restore confirmation and an existing origin for push', async () => {
    const { home } = await makeHome()
    useHome(home)
    const invalid = await send('/api/git/remote', 'PUT', { url: 'file:///tmp/repo' })
    expect(invalid.status).toBe(400)
    const restore = await send('/api/git/restore', 'POST', { url: 'https://github.com/example/library' })
    expect(restore.status).toBe(400)
    const push = await send('/api/git/push', 'POST')
    expect(push.status).toBe(409)
    const status = await (await get('/api/git/status')).json()
    expect(status).toMatchObject({ remote: null, autoPush: false })
  })
})
