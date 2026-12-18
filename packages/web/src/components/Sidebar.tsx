import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { ChevronDown, ChevronRight, FolderGit2, GitBranch, LibraryBig, ScrollText, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useProjects, useScan } from '../queries'
import { byLastActivityDesc, relativeTime } from '../format'
import { HarnessIcon } from './HarnessIcon'
import { ProjectIcon } from './ProjectIcon'
import { Badge } from './ui/badge'

type NavTo = '/' | '/projects' | '/instructions' | '/backup' | '/settings'

const CONTROL: { to: NavTo; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'library', icon: LibraryBig },
  { to: '/instructions', label: 'global agents.md', icon: ScrollText },
  { to: '/projects', label: 'projects', icon: FolderGit2 },
  { to: '/backup', label: 'backup', icon: GitBranch },
]

function useActive(to: NavTo): boolean {
  return useRouterState({
    select: (s) =>
      to === '/'
        ? s.location.pathname === '/'
        : s.location.pathname === to || s.location.pathname.startsWith(`${to}/`),
  })
}

const navClass = (active: boolean): string =>
  `flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm ${
    active
      ? 'bg-accent font-medium text-accent-foreground'
      : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
  }`

function NavLink({ to, label, icon: Icon }: { to: NavTo; label: string; icon: LucideIcon }) {
  const active = useActive(to)
  return (
    <Link to={to} aria-current={active ? 'page' : undefined} className={navClass(active)}>
      <Icon size={14} strokeWidth={1.75} className="shrink-0" />
      {label}
    </Link>
  )
}

function HarnessLinks() {
  const scanQ = useScan()
  const activeKey = useRouterState({
    select: (s) => {
      const m = /^\/harness\/([^/]+)$/.exec(s.location.pathname)
      return m?.[1] ?? null
    },
  })

  if (scanQ.isPending) {
    return <p className="px-2 text-xs text-muted-foreground">scanning…</p>
  }
  if (scanQ.isError) {
    return <p className="px-2 text-xs text-muted-foreground">harnesses unreachable</p>
  }

  const targets = [...scanQ.data.targets].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.key.localeCompare(b.key))

  return (
    <div className="flex flex-col">
      {targets.map((t) => {
        const active = activeKey === t.key
        return (
          <Link
            key={t.key}
            to="/harness/$key"
            params={{ key: t.key }}
            aria-current={active ? 'page' : undefined}
            className={`group ${navClass(active)}`}
            title={
              t.enabled
                ? t.exists
                  ? `${t.path} (${t.managed.length} linked)`
                  : `${t.path} (directory missing)`
                : `${t.path} (disabled)`
            }
          >
            <HarnessIcon harness={t.key} size={16} />
            <span className="min-w-0 flex-1 truncate">{t.key}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{t.managed.length}</span>
          </Link>
        )
      })}
      {targets.length === 0 && (
        <p className="px-2 text-xs text-muted-foreground">no targets. add one in settings</p>
      )}
    </div>
  )
}

/** Collapsible sidebar section — open/closed persists in localStorage. */
function CollapsibleSection({
  storageKey,
  label,
  count,
  children,
}: {
  storageKey: string
  label: string
  count?: number
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== 'collapsed'
    } catch {
      return true
    }
  })

  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(storageKey, o ? 'collapsed' : 'open')
      } catch {
        // private mode etc. — session-only collapse is fine
      }
      return !o
    })
  }

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="mb-1.5 flex w-full items-center gap-1 px-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        {open ? <ChevronDown size={11} className="shrink-0" /> : <ChevronRight size={11} className="shrink-0" />}
        {label}
        {!open && count !== undefined && (
          <span className="ml-auto pr-0.5 text-[10px] tabular-nums text-muted-foreground/70">{count}</span>
        )}
      </button>
      {open && <div className="flex flex-col gap-0.5">{children}</div>}
    </div>
  )
}

function ProjectLinks() {
  const projectsQ = useProjects()
  const activePath = useRouterState({
    select: (s) =>
      s.location.pathname === '/projects/detail'
        ? ((s.location.search as { path?: string }).path ?? null)
        : null,
  })

  if (projectsQ.isPending) {
    return <p className="px-2 text-xs text-muted-foreground">loading…</p>
  }
  if (projectsQ.isError) {
    return <p className="px-2 text-xs text-muted-foreground">projects unreachable</p>
  }

  // the sidebar is the pinned list. The server also merges auto-detected
  // projects (auto: true) into the same payload — those belong on the projects
  // page, not here.
  const projects = projectsQ.data.projects.filter((p) => !p.auto).sort(byLastActivityDesc)

  return (
    <div className="flex flex-col">
      {projects.map((p) => {
        const rel = relativeTime(p.lastActivity)
        const active = activePath === p.path
        return (
          <Link
            key={p.path}
            to="/projects/detail"
            search={{ path: p.path }}
            aria-current={active ? 'page' : undefined}
            title={p.path}
            className={navClass(active)}
          >
            <ProjectIcon path={p.path} size={16} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {rel && (
              <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/70">
                {rel}
              </span>
            )}
            <Badge
              variant="secondary"
              title={`${p.skillCount} skill${p.skillCount === 1 ? '' : 's'}`}
              className="h-4 min-w-4 shrink-0 rounded-full px-1 text-[10px] font-normal tabular-nums text-muted-foreground"
            >
              {p.skillCount}
            </Badge>
          </Link>
        )
      })}
      {projects.length === 0 && (
        <p className="px-2 text-xs text-muted-foreground">nothing pinned yet</p>
      )}
    </div>
  )
}

export function Sidebar() {
  const scanQ = useScan()
  const projectsQ = useProjects()
  const pinnedCount = projectsQ.data?.projects.filter((p) => !p.auto).length
  return (
    <aside className="flex w-52 shrink-0 flex-col border-r bg-muted/40">
      <Link to="/" className="flex items-center gap-2.5 border-b px-4 py-4">
        <img src="/icon.png" alt="" width={32} height={32} className="-ml-1 shrink-0" />
        <span className="text-base font-semibold tracking-tight text-foreground">PigeonMD</span>
      </Link>

      <nav className="flex-1 overflow-y-auto px-2 py-5">
        <div className="flex flex-col gap-6">
          <div>
            <p className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              control
            </p>
            <div className="flex flex-col gap-0.5">
              {CONTROL.map((n) => (
                <NavLink key={n.to} {...n} />
              ))}
            </div>
          </div>
          <CollapsibleSection
            storageKey="ss-sidebar-harnesses"
            label="harnesses"
            count={scanQ.data?.targets.length}
          >
            <HarnessLinks />
          </CollapsibleSection>
          <CollapsibleSection
            storageKey="ss-sidebar-projects"
            label="projects"
            count={pinnedCount}
          >
            <ProjectLinks />
          </CollapsibleSection>
        </div>
      </nav>

      <div className="border-t px-2 py-3">
        <div className="flex flex-col gap-0.5">
          <NavLink to="/settings" label="settings" icon={Settings2} />
        </div>
        <p
          title={scanQ.data?.home ?? ''}
          className="mt-2 truncate px-2 font-mono text-[10px] text-muted-foreground"
        >
          {scanQ.data ? scanQ.data.home.replace(/^\/Users\/[^/]+/, '~') : '…'}
        </p>
      </div>
    </aside>
  )
}
