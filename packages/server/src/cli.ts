import { createApp } from './app.ts'
import {
  PigeonMDError,
  compileUserInstructions,
  ensureHome,
  scanAll,
  ssotHome,
  syncApply,
  syncPlan,
  type SyncAction,
} from '@pigeonmd/core'

const USAGE = `usage: pigeonmd <command>

commands:
  serve     start the web app (localhost only; PORT env, default 4747)
  init      initialize the library (serve does this automatically)
  sync      print the pending sync plan (--yes applies it)
  doctor    target inventory summary + problems (non-zero exit on manifest errors)`

function fmtAction(a: SyncAction): string {
  const head = `${a.kind.padEnd(7)} ${a.target}/${a.dirName} -> ${a.slug}`
  return a.kind === 'unlink' ? `${head} (${a.reason})` : head
}

async function serve(): Promise<void> {
  const port = Number.parseInt(process.env.PORT ?? '4747', 10) || 4747
  const home = ssotHome()
  const { created } = await ensureHome(home)
  if (created) console.log(`initialized ${home} — review enabled targets in Settings`)
  const app = createApp()
  app.listen(port, '127.0.0.1', () => {
    console.log(`PigeonMD listening on http://127.0.0.1:${port}`)
  })
}

async function init(): Promise<void> {
  const home = ssotHome()
  const { created } = await ensureHome(home)
  console.log(created ? `initialized ${home}` : `${home} already set up — nothing to do`)
}

async function sync(args: string[]): Promise<void> {
  const yes = args.includes('--yes')
  const home = ssotHome()
  const plan = await syncPlan(home)
  if (plan.actions.length === 0) {
    console.log('everything in sync — nothing to do')
  } else {
    for (const action of plan.actions) console.log(fmtAction(action))
    if (!yes) {
      console.log('dry run — pass --yes to apply')
      return
    }
    const result = await syncApply(home)
    console.log(`applied ${result.applied.length} change(s) — ${result.commit}`)
  }
  if (!yes) return
  // instructions ride along: recompile every managed harness file from user.md
  try {
    const compiled = await compileUserInstructions(home)
    for (const w of compiled.written) console.log(`instructions ${w.target} -> ${w.path}`)
    for (const s of compiled.skipped) console.log(`instructions ${s.target} skipped: ${s.reason}`)
  } catch (e) {
    if (!(e instanceof PigeonMDError && e.status === 404)) throw e // no user.md yet — nothing to compile
  }
}

async function doctor(): Promise<void> {
  const home = ssotHome()
  let scan
  try {
    scan = await scanAll(home)
  } catch (e) {
    const message = e instanceof PigeonMDError ? e.message : String(e)
    console.error(`manifest problem: ${message}`)
    process.exitCode = 1
    return
  }

  let problems = 0
  for (const t of scan.targets) {
    const state = !t.exists ? 'missing' : t.enabled ? 'ok' : 'disabled'
    console.log(
      `target ${t.key} (${t.path}) — ${state}; managed: ${t.managed.length}, unmanaged: ${t.unmanaged.length}, backups: ${t.backups.length}`,
    )
    if (!t.exists) {
      console.log(`  problem: target directory does not exist`)
      problems++
    }
    for (const orphan of t.orphans) {
      console.log(`  problem: broken/orphan link ${t.key}/${orphan}`)
      problems++
    }
  }
  for (const d of scan.duplicates.filter((d) => d.diverged)) {
    const copies = d.members.map((m) => `${m.target}/${m.dirName}`).join(', ')
    console.log(`problem: duplicate "${d.slug}" has diverged copies: ${copies}`)
    problems++
  }
  console.log(problems === 0 ? 'no problems detected' : `${problems} problem(s) detected`)
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2)
  switch (cmd) {
    case 'serve':
      return serve()
    case 'init':
      return init()
    case 'sync':
      await ensureHome(ssotHome())
      return sync(rest)
    case 'doctor':
      await ensureHome(ssotHome())
      return doctor()
    default:
      console.error(USAGE)
      process.exitCode = 1
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 1
})
