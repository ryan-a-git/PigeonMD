import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileText, Pin, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { qk, useProjects } from '../queries'
import type { ProjectEntry } from '../queries'
import { byLastActivityDesc, fmtDate, relativeTime } from '../format'
import { ConfirmButton } from '../components/ConfirmButton'
import { ErrorBanner, Loading } from '../components/Banners'
import { PageHeader, SectionTitle } from '../components/PageHeader'
import { ProjectIcon } from '../components/ProjectIcon'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '../components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

function AddProjectModal({ onClose }: { onClose: () => void }) {
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const qc = useQueryClient()
  const addM = useMutation({
    mutationFn: () =>
      api.post('/api/projects', name.trim() ? { path: path.trim(), name: name.trim() } : { path: path.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.projects })
      onClose()
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>add project</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (path.trim().length > 0 && !addM.isPending) addM.mutate()
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="np-path">path</Label>
            <Input
              id="np-path"
              autoFocus
              value={path}
              placeholder="~/dev/my-project"
              onChange={(e) => setPath(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="np-name">display name (optional)</Label>
            <Input
              id="np-name"
              value={name}
              placeholder="my-project"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          {addM.isError && <ErrorBanner message={errorMessage(addM.error)} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              cancel
            </Button>
            <Button type="submit" disabled={addM.isPending || path.trim().length === 0}>
              {addM.isPending ? 'adding…' : 'add project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** One project row per section; `action` renders the trailing pin/unpin control. */
function ProjectTable({
  rows,
  action,
}: {
  rows: ProjectEntry[]
  action: (p: ProjectEntry) => ReactNode
}) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.path} className="group">
              <TableCell>
                <span className="flex items-center gap-2.5">
                  <ProjectIcon path={p.path} size={20} />
                  <span className="flex min-w-0 flex-col">
                    <Link
                      to="/projects/detail"
                      search={{ path: p.path }}
                      className="text-sm font-medium text-foreground hover:underline"
                    >
                      {p.name}
                    </Link>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="max-w-[380px] truncate font-mono text-xs text-muted-foreground">
                          {p.path}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-96">{p.path}</TooltipContent>
                    </Tooltip>
                  </span>
                </span>
              </TableCell>
              <TableCell>
                <div className="hidden shrink-0 flex-wrap items-center justify-end gap-1 sm:flex">
                  <Badge
                    variant="secondary"
                    title={`${p.skillCount} skill${p.skillCount === 1 ? '' : 's'}`}
                    className="gap-0.5 px-1.5 text-[10px] font-normal tabular-nums text-muted-foreground"
                  >
                    <FileText size={9} />
                    {p.skillCount}
                  </Badge>
                  {p.markers.map((m) => (
                    <Badge
                      key={m}
                      variant="outline"
                      className="px-1.5 text-[10px] font-normal text-muted-foreground"
                    >
                      {m}
                    </Badge>
                  ))}
                </div>
              </TableCell>
              <TableCell className="text-right text-xs text-muted-foreground">
                <span className="text-foreground/80">{relativeTime(p.lastActivity) ?? '—'}</span>
                {p.auto ? <span> · auto</span> : <span> · pinned {fmtDate(p.addedAt ?? null)}</span>}
              </TableCell>
              <TableCell className="w-10 text-right">{action(p)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function ProjectsPage() {
  const projectsQ = useProjects()
  const qc = useQueryClient()
  const [showAdd, setShowAdd] = useState(false)

  const addM = useMutation({
    mutationFn: (p: string) => api.post('/api/projects', { path: p }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.projects }),
    onError: (e) => toast.error(errorMessage(e)),
  })

  const removeM = useMutation({
    mutationFn: (p: string) => api.del<void>(`/api/projects?path=${encodeURIComponent(p)}`),
    onSuccess: (_r, p) => {
      void qc.invalidateQueries({ queryKey: qk.projects })
      void qc.invalidateQueries({ queryKey: qk.projectDetail(p) })
      toast.success(`Removed ${p}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  // server sends both lists pre-sorted by lastActivity; the defensive sort is
  // stable, so it reproduces that order even if the API changes shape
  const allProjects = [...(projectsQ.data?.projects ?? [])].sort(byLastActivityDesc)
  const pinned = allProjects.filter((p) => !p.auto)
  const detected = allProjects.filter((p) => p.auto)
  const discovered = [...(projectsQ.data?.discovered ?? [])].sort(byLastActivityDesc)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Projects"
        sub="Any project with a skills folder shows up here. Promote its skills into the library, or publish library skills back into it."
      >
        <Button onClick={() => setShowAdd(true)}>
          <Plus size={13} />
          add project
        </Button>
      </PageHeader>

      {projectsQ.isPending ? (
        <Loading />
      ) : projectsQ.isError ? (
        <ErrorBanner
          message={errorMessage(projectsQ.error)}
          onRetry={() => void projectsQ.refetch()}
        />
      ) : (
        <>
          <section>
            <SectionTitle
              right={<span className="text-xs text-muted-foreground">{pinned.length} pinned</span>}
            >
              pinned
            </SectionTitle>
            {pinned.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing pinned yet. Pin a project to keep it in the sidebar.
              </p>
            ) : (
              <ProjectTable
                rows={pinned}
                action={(p) => (
                  <ConfirmButton
                    danger
                    label={
                      <>
                        <X size={11} />
                        unpin
                      </>
                    }
                    confirmLabel="unpin?"
                    title={`unpin ${p.name}`}
                    className="opacity-0 group-hover:opacity-100"
                    disabled={removeM.isPending}
                    onConfirm={() => removeM.mutate(p.path)}
                  />
                )}
              />
            )}
          </section>

          <section>
            <SectionTitle
              right={<span className="text-xs text-muted-foreground">{detected.length} found</span>}
            >
              auto detected: has skills
            </SectionTitle>
            {detected.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing detected. Give a project a skills folder and it shows up here.
              </p>
            ) : (
              <ProjectTable
                rows={detected}
                action={(p) => (
                  <Button
                    variant="outline"
                    size="xs"
                    className="opacity-0 group-hover:opacity-100"
                    disabled={addM.isPending}
                    onClick={() => addM.mutate(p.path)}
                  >
                    <Pin size={12} />
                    pin
                  </Button>
                )}
              />
            )}
          </section>

          <section>
            <SectionTitle
              right={
                <span className="text-xs text-muted-foreground">
                  {discovered.length} found
                </span>
              }
            >
              discovered: no skills yet
            </SectionTitle>
            {discovered.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing found in your dev roots or harness state.
              </p>
            ) : (
              <div className="rounded-lg border">
                <Table>
                  <TableBody>
                    {discovered.map((d) => {
                      const rel = relativeTime(d.lastActivity)
                      return (
                        <TableRow key={d.path} className="group">
                          <TableCell>
                            <span className="flex items-center gap-2.5">
                              <ProjectIcon path={d.path} size={20} />
                              <span className="flex min-w-0 flex-col">
                                <span className="flex items-baseline gap-2">
                                  <span className="text-sm font-medium">{d.name}</span>
                                  <Badge variant="outline">
                                    {d.source === 'dev-roots' ? 'dev-roots' : 'harness-state'}
                                  </Badge>
                                  {rel && (
                                    <span className="text-xs text-muted-foreground">{rel}</span>
                                  )}
                                </span>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="max-w-[380px] truncate font-mono text-xs text-muted-foreground">
                                      {d.path}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-96">{d.path}</TooltipContent>
                                </Tooltip>
                              </span>
                            </span>
                          </TableCell>
                          <TableCell>
                            <div className="hidden shrink-0 flex-wrap justify-end gap-1 sm:flex">
                              {d.markers.map((m) => (
                                <Badge key={m} variant="secondary">
                                  {m}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="xs"
                              className="opacity-0 group-hover:opacity-100"
                              disabled={addM.isPending}
                              onClick={() => addM.mutate(d.path)}
                            >
                              <Pin size={12} />
                              pin
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </>
      )}

      {showAdd && <AddProjectModal onClose={() => setShowAdd(false)} />}
    </div>
  )
}
