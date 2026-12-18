import { createRootRoute, createRoute, createRouter, Link } from '@tanstack/react-router'
import { AppLayout } from './components/AppLayout'
import { LibraryPage } from './routes/LibraryPage'
import { HarnessPage } from './routes/HarnessPage'
import { SkillEditorPage } from './routes/SkillEditorPage'
import { ProjectsPage } from './routes/ProjectsPage'
import { ProjectDetailPage } from './routes/ProjectDetailPage'
import { SettingsPage } from './routes/SettingsPage'
import { BackupPage } from './routes/BackupPage'
import { InstructionsPage } from './routes/InstructionsPage'
import { Button } from './components/ui/button'

function NotFoundPage() {
  return (
    <div className="rounded-lg border border-dashed px-6 py-16 text-center">
      <p className="text-xl font-semibold tracking-tight text-foreground">Off the map</p>
      <p className="mt-2 text-sm text-muted-foreground">
        This route does not exist in PigeonMD.
      </p>
      <Button asChild variant="outline" className="mt-5">
        <Link to="/">back to library</Link>
      </Button>
    </div>
  )
}

const rootRoute = createRootRoute({
  component: AppLayout,
  notFoundComponent: NotFoundPage,
})

export type SortDir = 'asc' | 'desc'

export interface LibrarySearch {
  q?: string
  sort?: string
  dir?: SortDir
  source?: string[]
  tags?: string[]
  group?: boolean
}

function stringList(v: unknown): string[] | undefined {
  if (Array.isArray(v)) {
    const out = v.filter((x): x is string => typeof x === 'string' && x.length > 0)
    return out.length > 0 ? out : undefined
  }
  return typeof v === 'string' && v.length > 0 ? [v] : undefined
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // skill list is a data-dense table — it wants the full main area too
  staticData: { wide: true },
  // table state lives in the URL so sort/filters survive navigation and reload
  validateSearch: (search: Record<string, unknown>): LibrarySearch => ({
    ...(typeof search.q === 'string' && search.q.length > 0 ? { q: search.q } : {}),
    ...(typeof search.sort === 'string' && search.sort.length > 0 ? { sort: search.sort } : {}),
    ...(search.dir === 'asc' || search.dir === 'desc' ? { dir: search.dir } : {}),
    ...(stringList(search.source) ? { source: stringList(search.source) } : {}),
    ...(stringList(search.tags) ? { tags: stringList(search.tags) } : {}),
    ...(search.group === true ? { group: true } : {}),
  }),
  component: LibraryPage,
})

const harnessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/harness/$key',
  component: HarnessPage,
})

const skillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/skill/$slug',
  // editor wants the whole main area — the code pane needs the horizontal room
  staticData: { wide: true },
  component: SkillEditorPage,
})

const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects',
  component: ProjectsPage,
})

const projectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/detail',
  // two side-by-side instruction editors want the full main area
  staticData: { wide: true },
  validateSearch: (search: Record<string, unknown>): { path: string } => ({
    path: typeof search.path === 'string' ? search.path : '',
  }),
  component: ProjectDetailPage,
})

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsPage,
})

const instructionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/instructions',
  // editor + preview side by side wants the full main area
  staticData: { wide: true },
  component: InstructionsPage,
})

const backupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/backup',
  component: BackupPage,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  harnessRoute,
  skillRoute,
  projectsRoute,
  projectDetailRoute,
  settingsRoute,
  instructionsRoute,
  backupRoute,
])

export const router = createRouter({ routeTree, defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
