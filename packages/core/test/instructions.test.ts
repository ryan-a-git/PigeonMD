import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { stringify } from 'yaml'

import {
  adoptOutput,
  buildClaude,
  compileFor,
  compileUserInstructions,
  getProjectInstructions,
  getUserInstructions,
  isGeneratedByPigeonMD,
  isLinked,
  linkProjectInstructions,
  overwriteOutput,
  parseInstructions,
  referencedSlugs,
  saveProjectInstructions,
  saveUserInstructions,
  splitClaude,
  withDerivedUses,
} from '../src/index.ts'

async function makeHome(): Promise<{ home: string; claudeMd: string; codexMd: string }> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-instr-'))
  await mkdir(path.join(home, 'skills'), { recursive: true })
  const claudeMd = path.join(home, 'h-claude', 'CLAUDE.md')
  const codexMd = path.join(home, 'h-codex', 'AGENTS.md')
  const manifest = {
    targets: {
      claude: { path: path.join(home, 'h-claude', 'skills'), enabled: true, instructions: claudeMd, project_file: 'CLAUDE.md' },
      codex: { path: path.join(home, 'h-codex', 'skills'), enabled: true, instructions: codexMd, project_file: 'AGENTS.md' },
      cursor: { path: path.join(home, 'h-cursor', 'skills'), enabled: true },
    },
    aliases: {},
    routing: {},
    defaults: { new_skills: 'all' as const, auto_push: false, backup_retention_days: 0, dev_roots: ['~/dev'] },
  }
  await writeFile(path.join(home, 'manifest.yaml'), stringify(manifest))
  await writeFile(path.join(home, 'projects.yaml'), 'projects: []\n')
  execFileSync('git', ['init', '-q'], { cwd: home })
  execFileSync('git', ['config', 'user.email', 'test@test.test'], { cwd: home })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: home })
  return { home, claudeMd, codexMd }
}

const SOURCE = `Shared rules.

<!-- only: codex -->
Use the frontend skill.
<!-- /only -->

More shared.

<!-- only: claude, cursor -->
Re-read the rules.
<!-- /only -->
`

describe('instructions: parse + compile', () => {
  const known = new Set(['claude', 'codex', 'cursor'])

  it('splits shared and only blocks', () => {
    const { blocks, lints } = parseInstructions(SOURCE, known)
    expect(lints).toEqual([])
    expect(blocks.map((b) => b.only)).toEqual([null, ['codex'], null, ['claude', 'cursor']])
  })

  it('compiles per target without markers or foreign blocks', () => {
    const { blocks } = parseInstructions(SOURCE, known)
    const codex = compileFor(blocks, 'codex')
    expect(codex).toContain('Use the frontend skill.')
    expect(codex).not.toContain('Re-read the rules.')
    expect(codex).not.toContain('<!--')
    const claude = compileFor(blocks, 'claude')
    expect(claude).toContain('Re-read the rules.')
    expect(claude).not.toContain('frontend skill')
    expect(claude.startsWith('Shared rules.')).toBe(true)
  })

  it('lints unknown targets, nesting, stray and unclosed markers', () => {
    const text = `<!-- only: nope -->\nx\n<!-- only: claude -->\ny\n<!-- /only -->\n<!-- /only -->\n<!-- only: codex -->\nz\n`
    const { lints } = parseInstructions(text, known)
    const messages = lints.map((l) => l.message)
    expect(messages.some((m) => m.includes('unknown target "nope"'))).toBe(true)
    expect(messages.some((m) => m.includes('nested'))).toBe(true)
    expect(messages.some((m) => m.includes('stray'))).toBe(true)
    expect(messages.some((m) => m.includes('unclosed'))).toBe(true)
  })
})

describe('instructions: user level compile + drift', () => {
  it('writes every managed target with a header and reports status', async () => {
    const { home, claudeMd, codexMd } = await makeHome()
    await saveUserInstructions(home, SOURCE)
    const claude = await readFile(claudeMd, 'utf8')
    const codex = await readFile(codexMd, 'utf8')
    expect(isGeneratedByPigeonMD(claude)).toBe(true)
    expect(claude).toContain('Re-read the rules.')
    expect(codex).toContain('Use the frontend skill.')
    expect(codex).not.toContain('Re-read')

    const info = await getUserInstructions(home)
    expect(info.source).toBe(SOURCE)
    expect(info.outputs.map((o) => [o.target, o.status])).toEqual([
      ['claude', 'synced'],
      ['codex', 'synced'],
    ])
  })

  it('detects pending (source changed) vs drifted (file hand-edited)', async () => {
    const { home, claudeMd } = await makeHome()
    await saveUserInstructions(home, SOURCE)
    // source changes without a compile -> pending
    await writeFile(path.join(home, 'instructions', 'user.md'), `${SOURCE}\nNew line.\n`)
    let info = await getUserInstructions(home)
    expect(info.outputs.find((o) => o.target === 'claude')?.status).toBe('pending')
    await compileUserInstructions(home)
    info = await getUserInstructions(home)
    expect(info.outputs.every((o) => o.status === 'synced')).toBe(true)

    // hand edit -> drifted, and a plain compile refuses to clobber it
    await writeFile(claudeMd, `${await readFile(claudeMd, 'utf8')}\nhand edit\n`)
    info = await getUserInstructions(home)
    expect(info.outputs.find((o) => o.target === 'claude')?.status).toBe('drifted')
    const res = await compileUserInstructions(home)
    expect(res.skipped.map((s) => s.target)).toEqual(['claude'])
    // overwrite forces it back
    await overwriteOutput(home, 'claude')
    info = await getUserInstructions(home)
    expect(info.outputs.find((o) => o.target === 'claude')?.status).toBe('synced')
  })

  it('never clobbers an unmanaged file; adopt folds it into the source', async () => {
    const { home, claudeMd } = await makeHome()
    await mkdir(path.dirname(claudeMd), { recursive: true })
    await writeFile(claudeMd, 'My hand-written claude rules.\n')
    let info = await getUserInstructions(home)
    expect(info.source).toBeNull()
    expect(info.outputs.find((o) => o.target === 'claude')?.status).toBe('unmanaged')

    // first adopt with no source -> becomes the base
    const first = await adoptOutput(home, 'claude')
    expect(first.proposed).toBe('My hand-written claude rules.\n')
    await saveUserInstructions(home, 'Shared base.\n')
    // adopt with a source -> appended as an only block
    const second = await adoptOutput(home, 'claude')
    expect(second.proposed).toContain('<!-- only: claude -->\nMy hand-written claude rules.\n<!-- /only -->')

    // compile skipped the unmanaged file
    info = await getUserInstructions(home)
    expect(info.outputs.find((o) => o.target === 'claude')?.status).toBe('unmanaged')
    expect(await readFile(claudeMd, 'utf8')).toBe('My hand-written claude rules.\n')
    // overwrite keeps a .bak
    const ow = await overwriteOutput(home, 'claude')
    expect(ow.backup).toBe(`${claudeMd}.bak`)
    expect(await readFile(`${claudeMd}.bak`, 'utf8')).toBe('My hand-written claude rules.\n')
  })

  it('skips a target nothing applies to', async () => {
    const { home, codexMd } = await makeHome()
    const res = await saveUserInstructions(home, '<!-- only: claude -->\nonly claude\n<!-- /only -->\n')
    expect(res.skipped.map((s) => s.target)).toEqual(['codex'])
    const info = await getUserInstructions(home)
    expect(info.outputs.find((o) => o.target === 'codex')?.status).toBe('empty')
    await expect(readFile(codexMd, 'utf8')).rejects.toThrow()
  })
})

describe('instructions: project level', () => {
  it('link helpers', () => {
    expect(isLinked('@AGENTS.md\n\ntail')).toBe(true)
    expect(isLinked('\n\n@AGENTS.md\n')).toBe(true)
    expect(isLinked('# hi\n@AGENTS.md')).toBe(false)
    expect(splitClaude('@AGENTS.md\n\nClaude only.\n')).toEqual({ linked: true, tail: 'Claude only.\n' })
    expect(buildClaude('')).toBe('@AGENTS.md\n')
    expect(buildClaude('x')).toBe('@AGENTS.md\n\nx\n')
  })

  it('links with AGENTS.md as base, keeping claude extras as the tail', async () => {
    const proj = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-proj-'))
    await writeFile(path.join(proj, 'AGENTS.md'), 'Shared A.\nShared B.\n')
    await writeFile(path.join(proj, 'CLAUDE.md'), 'Shared A.\nClaude only.\nShared B.\n')
    let info = await getProjectInstructions(proj)
    expect(info.status).toBe('unlinked')
    const res = await linkProjectInstructions(proj, 'AGENTS.md')
    expect(res.status).toBe('linked')
    expect(res.backups).toEqual([path.join(proj, 'CLAUDE.md.bak')])
    info = await getProjectInstructions(proj)
    expect(info.status).toBe('linked')
    expect(info.claude).toBe('@AGENTS.md\n\nClaude only.\n')
    expect(info.claudeTail).toBe('Claude only.\n')
    expect(info.agents).toBe('Shared A.\nShared B.\n')
  })

  it('links with CLAUDE.md as base, moving its content into AGENTS.md', async () => {
    const proj = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-proj-'))
    await writeFile(path.join(proj, 'AGENTS.md'), 'old agents\n')
    await writeFile(path.join(proj, 'CLAUDE.md'), 'the real rules\n')
    const res = await linkProjectInstructions(proj, 'CLAUDE.md')
    expect(res.backups.length).toBe(2)
    const info = await getProjectInstructions(proj)
    expect(info.agents).toBe('the real rules\n')
    expect(info.claude).toBe('@AGENTS.md\n')
  })

  it('creates CLAUDE.md when only AGENTS.md exists, and vice versa', async () => {
    const a = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-proj-'))
    await writeFile(path.join(a, 'AGENTS.md'), 'rules\n')
    expect((await getProjectInstructions(a)).status).toBe('missing-claude')
    await linkProjectInstructions(a, 'AGENTS.md')
    expect(await readFile(path.join(a, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')

    const b = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-proj-'))
    await writeFile(path.join(b, 'CLAUDE.md'), 'rules\n')
    expect((await getProjectInstructions(b)).status).toBe('missing-agents')
    await linkProjectInstructions(b, 'AGENTS.md')
    expect(await readFile(path.join(b, 'AGENTS.md'), 'utf8')).toBe('rules\n')
    expect(await readFile(path.join(b, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
  })

  it('saving a linked CLAUDE.md tail keeps the import line', async () => {
    const proj = await mkdtemp(path.join(os.tmpdir(), 'pigeonmd-proj-'))
    await writeFile(path.join(proj, 'AGENTS.md'), 'rules\n')
    await linkProjectInstructions(proj, 'AGENTS.md')
    await saveProjectInstructions(proj, 'CLAUDE.md', 'be careful', { linked: true })
    expect(await readFile(path.join(proj, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n\nbe careful\n')
    await saveProjectInstructions(proj, 'AGENTS.md', 'new rules\n')
    expect(await readFile(path.join(proj, 'AGENTS.md'), 'utf8')).toBe('new rules\n')
  })
})

describe('workflows: derived uses', () => {
  const known = new Set(['seo-audit', 'keyword-research', 'pdf'])

  it('finds /slug and Skill(slug) references to known skills only', () => {
    const body = 'Run /seo-audit then Skill(keyword-research). Ignore /tmp and https://x.io/pdf and a/pdf.'
    expect(referencedSlugs(body, known)).toEqual(['keyword-research', 'seo-audit'])
  })

  it('rewrites uses on save, removes it when empty, excludes self', () => {
    const doc = '---\nname: flow\ndescription: d\n---\n\nCall /seo-audit and /flow.\n'
    const out = withDerivedUses(doc, 'flow', new Set([...known, 'flow']))
    expect(out).toContain('uses:\n  - seo-audit')
    expect(out).not.toContain('- flow')
    const cleared = withDerivedUses(out.replace('/seo-audit', 'nothing'), 'flow', known)
    expect(cleared).not.toContain('uses')
    // idempotent
    expect(withDerivedUses(out, 'flow', new Set([...known, 'flow']))).toBe(out)
  })
})

describe('instructions: editor view', () => {
  const known = new Set(['claude', 'codex', 'zcode'])
  const src = `Shared.

<!-- only: codex, zcode -->
UI skill.
<!-- /only -->

<!-- only: claude -->
Top claude.
<!-- /only -->
End.
<!-- only: claude -->
Bottom claude.
<!-- /only -->
`

  it('decomposes blocks into tokens + panels and recomposes losslessly', async () => {
    const { decomposeSource, recomposeSource, panelToken } = await import('../src/index.ts')
    const view = decomposeSource(src, known)
    expect(view.panels.map((p) => p.key)).toEqual(['codex, zcode', 'claude', 'claude #2'])
    expect(view.panels[1]!.body).toBe('Top claude.')
    expect(view.main).toContain(panelToken('codex, zcode'))
    expect(view.main).not.toContain('<!-- only')
    expect(recomposeSource(view)).toBe(src)
  })

  it('moving a token moves the block; a missing token appends; a stray token is dropped', async () => {
    const { decomposeSource, recomposeSource, panelToken } = await import('../src/index.ts')
    const view = decomposeSource(src, known)
    // move the claude token to the very top
    const lines = view.main.split('\n').filter((l) => l !== panelToken('claude'))
    const moved = recomposeSource({ ...view, main: [panelToken('claude'), ...lines].join('\n') })
    expect(moved.startsWith('<!-- only: claude -->\nTop claude.\n<!-- /only -->')).toBe(true)
    // delete the codex token entirely -> block appended at the end
    const dropped = recomposeSource({ ...view, main: view.main.replace(panelToken('codex, zcode'), '') })
    expect(dropped.trimEnd().endsWith('UI skill.\n<!-- /only -->')).toBe(true)
    // stray token naming no panel disappears
    const stray = recomposeSource({ main: 'a\n<!-- gemini instructions here -->\nb', panels: [] })
    expect(stray).toBe('a\nb\n')
  })
})
