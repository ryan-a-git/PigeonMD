import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import {
  AddProjectRequest,
  AdoptInstructionsRequest,
  CommitRequest,
  CreateSkillRequest,
  LinkProjectInstructionsRequest,
  SaveInstructionsRequest,
  SaveProjectInstructionsRequest,
  SetTagsRequest,
  PromoteRequest,
  ProjectPromoteRequest,
  PublishRequest,
  RoutingUpdateRequest,
  SaveDocRequest,
  PigeonMDError,
  addProject,
  adoptOutput,
  compileUserInstructions,
  createSsotSkill,
  deleteBackup,
  deleteSkillFile,
  deleteSsotSkill,
  discoverTargets,
  expandTilde,
  findProjectIcon,
  getProjectInstructions,
  getSsotSkill,
  getUserInstructions,
  configureRemote,
  pushLibrary,
  restoreLibrary,
  snapshotLibrary,
  RemoteRequest,
  PushRequest,
  RestoreRequest,
  withLock,
  gitStatus,
  listProjects,
  listSsotSkills,
  linkProjectInstructions,
  listTags,
  loadManifest,
  notFound,
  overwriteOutput,
  promoteExecute,
  promoteFromProject,
  promotePreview,
  projectDetail,
  publishToProject,
  removeProject,
  restoreBackup,
  safeRelPath,
  saveManifest,
  saveProjectInstructions,
  saveSkillDoc,
  saveUserInstructions,
  scanAll,
  setSkillTags,
  skillsDir,
  ssotHome,
  syncApply,
  syncPlan,
  updateRouting,
  writeSkillFile,
  type Manifest,
} from '@pigeonmd/core'

// ---------------------------------------------------------------- helpers

function queryString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** One or more required string query params; 400 when any is missing. */
function requireQuery(req: Request, ...names: string[]): string[] {
  const values = names.map((n) => queryString(req.query[n]))
  const missing = names.filter((_, i) => values[i]!.length === 0)
  if (missing.length > 0) throw new PigeonMDError(`missing required query param(s): ${missing.join(', ')}`)
  return values
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** Thin validation for the small request bodies core has no schema for. */
function requireStringBody(body: unknown, keys: string[]): Record<string, string> {
  const obj = asRecord(body)
  if (obj === null) throw new PigeonMDError('request body must be a JSON object')
  const out: Record<string, string> = {}
  for (const key of keys) {
    const v = obj[key]
    if (typeof v !== 'string' || v.length === 0) throw new PigeonMDError(`${key} must be a non-empty string`)
    out[key] = v
  }
  return out
}

/** ZodError detection without importing zod directly (it is core's dependency, not ours). */
function firstIssueMessage(err: Error): string {
  const issues = (err as unknown as { issues?: unknown }).issues
  if (Array.isArray(issues) && issues.length > 0) {
    const message = (issues[0] as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return 'invalid request body'
}

// ---------------------------------------------------------------- app

export function createApp(): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json())

  // -- scan
  app.get('/api/scan', async (_req, res) => {
    res.json(await scanAll(ssotHome()))
  })

  // -- ssot skills
  app.get('/api/skills', async (_req, res) => {
    res.json(await listSsotSkills(ssotHome()))
  })

  app.get('/api/tags', async (_req, res) => {
    res.json(await listTags(ssotHome()))
  })

  app.post('/api/skills', async (req, res) => {
    const body = CreateSkillRequest.parse(req.body)
    res.json({ slug: await createSsotSkill(ssotHome(), body) })
  })

  app.get('/api/skills/:slug', async (req, res) => {
    res.json(await getSsotSkill(ssotHome(), req.params.slug!))
  })

  app.put('/api/skills/:slug', async (req, res) => {
    const body = SaveDocRequest.parse(req.body)
    await saveSkillDoc(ssotHome(), req.params.slug!, body.text)
    res.status(204).end()
  })

  app.delete('/api/skills/:slug', async (req, res) => {
    res.json(await deleteSsotSkill(ssotHome(), req.params.slug!))
  })

  app.post('/api/skills/:slug/routing', async (req, res) => {
    const body = RoutingUpdateRequest.parse(req.body)
    res.json(await updateRouting(ssotHome(), req.params.slug!, body.targets))
  })

  app.post('/api/skills/:slug/tags', async (req, res) => {
    const body = SetTagsRequest.parse(req.body)
    res.json({ tags: await setSkillTags(ssotHome(), req.params.slug!, body.tags) })
  })

  app.get('/api/skills/:slug/file', async (req, res) => {
    const safe = safeRelPath(queryString(req.query.path))
    if (safe === null) throw new PigeonMDError('invalid file path')
    const file = path.join(skillsDir(ssotHome()), req.params.slug!, safe)
    const st = await stat(file).catch(() => null)
    if (st === null || !st.isFile()) throw notFound(`file ${safe}`)
    res.json({ content: await readFile(file, 'utf8') })
  })

  app.post('/api/skills/:slug/file', async (req, res) => {
    const body = requireStringBody(req.body, ['path', 'content'])
    await writeSkillFile(ssotHome(), req.params.slug!, body.path, body.content)
    res.status(204).end()
  })

  app.delete('/api/skills/:slug/file', async (req, res) => {
    const [rel] = requireQuery(req, 'path')
    await deleteSkillFile(ssotHome(), req.params.slug!, rel)
    res.status(204).end()
  })

  // -- promote
  app.get('/api/promote/preview', async (req, res) => {
    const [source, skill] = requireQuery(req, 'source', 'skill')
    res.json(await promotePreview(ssotHome(), source, skill))
  })

  app.post('/api/promote', async (req, res) => {
    const body = PromoteRequest.parse(req.body)
    res.json(await promoteExecute(ssotHome(), body.source, body.skill, body.targets))
  })

  // -- sync
  app.get('/api/sync/plan', async (_req, res) => {
    res.json(await syncPlan(ssotHome()))
  })

  app.post('/api/sync/apply', async (_req, res) => {
    res.json(await syncApply(ssotHome()))
  })

  // -- projects
  app.get('/api/projects', async (_req, res) => {
    res.json(await listProjects(ssotHome()))
  })

  app.post('/api/projects', async (req, res) => {
    const body = AddProjectRequest.parse(req.body)
    res.json(await addProject(ssotHome(), body.path, body.name))
  })

  app.delete('/api/projects', async (req, res) => {
    const [projectPath] = requireQuery(req, 'path')
    await removeProject(ssotHome(), projectPath)
    res.status(204).end()
  })

  app.get('/api/projects/detail', async (req, res) => {
    const [projectPath] = requireQuery(req, 'path')
    res.json(await projectDetail(ssotHome(), projectPath))
  })

  app.get('/api/projects/icon', async (req, res, next) => {
    const [projectPath] = requireQuery(req, 'path')
    const resolved = path.resolve(expandTilde(projectPath))
    const st = await stat(resolved).catch(() => null)
    if (st === null || !st.isDirectory()) throw notFound(`project ${resolved}`)
    const icon = await findProjectIcon(resolved)
    if (icon === null) throw new PigeonMDError('no icon found', 404)
    // maxAge 0: favicons change; explicit Content-Type: send's .ico detection varies by platform
    res.sendFile(
      icon.path,
      { dotfiles: 'deny', maxAge: 0, headers: { 'Content-Type': icon.mime } },
      (err) => {
        if (err !== null && !res.headersSent) next(new PigeonMDError('no icon found', 404))
      },
    )
  })

  app.post('/api/projects/promote', async (req, res) => {
    const body = ProjectPromoteRequest.parse(req.body)
    res.json({ slug: await promoteFromProject(ssotHome(), body.projectPath, body.dir, body.skill) })
  })

  app.post('/api/projects/publish', async (req, res) => {
    const body = PublishRequest.parse(req.body)
    res.json({ published: await publishToProject(ssotHome(), body.slug, body.projectPath, body.dir) })
  })

  // -- instructions (user level: one source compiled per harness)
  app.get('/api/instructions/user', async (_req, res) => {
    res.json(await getUserInstructions(ssotHome()))
  })

  app.put('/api/instructions/user', async (req, res) => {
    const body = SaveInstructionsRequest.parse(req.body)
    res.json(await saveUserInstructions(ssotHome(), body.text))
  })

  app.post('/api/instructions/user/compile', async (_req, res) => {
    res.json(await compileUserInstructions(ssotHome()))
  })

  app.post('/api/instructions/user/overwrite', async (req, res) => {
    const body = requireStringBody(req.body, ['target'])
    res.json(await overwriteOutput(ssotHome(), body.target))
  })

  app.post('/api/instructions/user/adopt', async (req, res) => {
    const body = AdoptInstructionsRequest.parse(req.body)
    res.json(await adoptOutput(ssotHome(), body.base))
  })

  // -- instructions (project level: AGENTS.md is the source, CLAUDE.md imports it)
  app.get('/api/instructions/project', async (req, res) => {
    const [projectPath] = requireQuery(req, 'path')
    res.json(await getProjectInstructions(projectPath))
  })

  app.put('/api/instructions/project', async (req, res) => {
    const body = SaveProjectInstructionsRequest.parse(req.body)
    const before = await getProjectInstructions(body.projectPath)
    await saveProjectInstructions(body.projectPath, body.file, body.text, { linked: before.status === 'linked' })
    res.status(204).end()
  })

  app.post('/api/instructions/project/link', async (req, res) => {
    const body = LinkProjectInstructionsRequest.parse(req.body)
    res.json(await linkProjectInstructions(body.projectPath, body.base))
  })

  // -- git
  app.get('/api/git/status', async (_req, res) => {
    res.json(await gitStatus(ssotHome()))
  })

  app.post('/api/git/commit', async (req, res) => {
    const body = CommitRequest.parse(req.body)
    res.json(await snapshotLibrary(ssotHome(), body.message, body.push))
  })

  app.put('/api/git/remote', async (req, res) => {
    const { url } = RemoteRequest.parse(req.body)
    res.json(await configureRemote(ssotHome(), url))
  })

  app.post('/api/git/push', async (req, res) => {
    PushRequest.parse(req.body)
    await pushLibrary(ssotHome())
    res.status(204).end()
  })

  app.post('/api/git/restore', async (req, res) => {
    const { url } = RestoreRequest.parse(req.body)
    res.json(await restoreLibrary(ssotHome(), url))
  })

  // -- backups
  app.post('/api/backups/restore', async (req, res) => {
    const body = requireStringBody(req.body, ['target', 'bakName'])
    res.json(await restoreBackup(ssotHome(), body.target, body.bakName))
  })

  app.post('/api/backups/delete', async (req, res) => {
    const body = requireStringBody(req.body, ['target', 'bakName'])
    await deleteBackup(ssotHome(), body.target, body.bakName)
    res.status(204).end()
  })

  // -- settings
  app.get('/api/settings', async (_req, res) => {
    const manifest = await loadManifest(ssotHome())
    res.json({ manifest, discoveredTargets: await discoverTargets(manifest) })
  })

  app.put('/api/settings', async (req, res) => {
    const body = asRecord(req.body)
    const targets = body !== null ? asRecord(body.targets) : null
    if (body === null || targets === null) throw new PigeonMDError('manifest requires a targets object')
    for (const key of Object.keys(targets)) {
      if (!/^[a-z][a-z0-9-]*$/.test(key)) {
        throw new PigeonMDError(`invalid target key: ${key} (must be lowercase letters/digits/dashes)`)
      }
    }
    await withLock(ssotHome(), () => saveManifest(ssotHome(), req.body as Manifest))
    res.status(204).end()
  })

  // -- web SPA
  // In dev, vite owns the app (it proxies /api back here) and packages/web/dist
  // is a stale snapshot of the last build — serving it here would silently hand
  // out frozen code, so bounce browsers to vite instead.
  const devWeb = process.env.PIGEONMD_DEV_WEB
  // Published layout ships the SPA next to the bundled server (dist/cli.mjs + dist/web);
  // dev layout keeps it in the workspace sibling package.
  const bundled = path.resolve(import.meta.dirname, 'web')
  const webDist =
    process.env.PIGEONMD_WEB_DIST ??
    (existsSync(bundled) ? bundled : path.resolve(import.meta.dirname, '../../web/dist'))
  if (devWeb) {
    // Express 5: `app.get('*')` is invalid — a catch-all middleware instead.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
      res.redirect(302, `${devWeb.replace(/\/$/, '')}${req.originalUrl}`)
    })
  } else if (existsSync(webDist)) {
    app.use(express.static(webDist))
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
      res.sendFile(path.join(webDist, 'index.html'))
    })
  }

  // -- 404 (JSON) for anything the API/SPA did not handle
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'not found' })
  })

  // -- error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof PigeonMDError) {
      res.status(err.status).json({ error: err.message })
      return
    }
    if (err instanceof Error && err.name === 'ZodError') {
      res.status(400).json({ error: firstIssueMessage(err) })
      return
    }
    console.error(err)
    res.status(500).json({ error: 'internal error' })
  })

  return app
}
