import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { stringify } from 'yaml'
import { ManifestSchema } from './schemas.ts'
import { parse } from 'yaml'
import { manifestPath, projectsPath, skillsDir, stateDir } from './env.ts'
import { DEFAULT_INSTRUCTIONS } from './instructions.ts'

const run = promisify(execFile)

/** Harnesses pigeonmd knows out of the box (all optional — disable in the UI). */
export const DEFAULT_TARGETS: Record<string, string> = {
  zcode: '~/.zcode/skills',
  claude: '~/.claude/skills',
  codex: '~/.codex/skills',
  cursor: '~/.cursor/skills',
  gemini: '~/.gemini/skills',
  opencode: '~/.config/opencode/skills',
  agents: '~/.agents/skills',
}

const GITIGNORE = '# machine-local state\n/state/\n'

/**
 * Idempotent first-run setup: create the SSOT skeleton (`skills/`, state dir,
 * default `manifest.yaml`, `projects.yaml`, `.gitignore`) and `git init` so
 * every mutation gets local history. Safe to call on an existing home — it
 * only ever creates what is missing.
 */
export async function ensureHome(home: string): Promise<{ created: boolean }> {
  const manifestExisted = existsSync(manifestPath(home))
  const gitignoreExisted = existsSync(path.join(home, '.gitignore'))

  await mkdir(skillsDir(home), { recursive: true })
  await mkdir(stateDir(home), { recursive: true })

  if (!manifestExisted) {
    const manifest = ManifestSchema.parse({
      targets: Object.fromEntries(
        Object.entries(DEFAULT_TARGETS).map(([key, p]) => [
          key,
          { path: p, enabled: true, ...(DEFAULT_INSTRUCTIONS[key] ?? {}) },
        ]),
      ),
    })
    await writeFile(
      manifestPath(home),
      `# pigeonmd manifest — targets are harness skill directories.\n# The web UI (pigeonmd serve) edits this file; you can too.\n${stringify(manifest)}`,
      'utf8',
    )
    await writeFile(
      projectsPath(home),
      '# pigeonmd projects — manually added project roots.\nprojects: []\nignored: []\n',
      'utf8',
    )
  }
  if (!gitignoreExisted) await writeFile(path.join(home, '.gitignore'), GITIGNORE, 'utf8')

  // one-time upgrade for manifests that predate instructions management:
  // when no target names an instructions file, fill the well-known defaults.
  // (A manifest where the user removed them on purpose has at least one.)
  if (manifestExisted) await upgradeInstructions(home)

  if (!existsSync(path.join(home, '.git'))) {
    try {
      await run('git', ['init', '-q'], { cwd: home })
    } catch {
      // no git binary — mutations still work, they just skip local history
    }
  }
  return { created: !manifestExisted }
}

async function upgradeInstructions(home: string): Promise<void> {
  let raw: string
  try {
    raw = await readFile(manifestPath(home), 'utf8')
  } catch {
    return
  }
  const parsed = ManifestSchema.safeParse(parse(raw))
  if (!parsed.success) return
  const targets = parsed.data.targets
  if (Object.values(targets).some((t) => t.instructions !== undefined)) return
  let changed = false
  for (const [key, def] of Object.entries(targets)) {
    const d = DEFAULT_INSTRUCTIONS[key]
    if (!d) continue
    targets[key] = { ...def, ...d }
    changed = true
  }
  if (!changed) return
  const ordered = {
    targets,
    aliases: parsed.data.aliases,
    routing: parsed.data.routing,
    defaults: parsed.data.defaults,
  }
  await writeFile(
    manifestPath(home),
    `# pigeonmd manifest — targets are harness skill directories.\n# The web UI (pigeonmd serve) edits this file; you can too.\n${stringify(ordered)}`,
    'utf8',
  )
}
