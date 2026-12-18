import { useState } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CloudUpload, FolderDown, PackagePlus, Pin, PinOff, Star } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { qk, useProjectDetail, useProjects, useSkills } from '../queries'
import type { ProjectDetailEntry } from '../queries'
import { excerpt, relativeTime } from '../format'
import { EmptyState } from '../components/EmptyState'
import { ErrorBanner, Loading } from '../components/Banners'
import { PageHeader, SectionTitle } from '../components/PageHeader'
import { ProjectIcon } from '../components/ProjectIcon'
import { ProjectInstructionsEditor } from '../components/ProjectInstructionsEditor'
import { Button } from '../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Label } from '../components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table'

// ------------------------------------------------- promote project skill

function ProjectPromoteModal({
  projectPath,
  dir,
  skill,
  onClose,
}: {
  projectPath: string
  dir: string
  skill: string
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [slug, setSlug] = useState<string | null>(null)
  const promoteM = useMutation({
    mutationFn: () =>
      api.post<{ slug: string }>('/api/projects/promote', { projectPath, dir, skill }),
    onSuccess: ({ slug: s }) => {
      setSlug(s)
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.scan })
      void qc.invalidateQueries({ queryKey: qk.syncPlan })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>promote {skill}</DialogTitle>
        </DialogHeader>
        {slug ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Copied into the shared library as{' '}
              <span className="font-mono font-medium text-foreground">{slug}</span>. The project
              keeps its own real copy. Publish from the library to update it later.
            </p>
            <DialogFooter>
              <Button asChild variant="outline">
                <Link to="/skill/$slug" params={{ slug }} onClick={onClose}>
                  open in editor
                </Link>
              </Button>
              <Button onClick={onClose}>done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Copy <span className="font-mono text-xs text-foreground">{dir}/{skill}</span> into
              the shared library? Project files stay in place. The library gets a real copy, with no
              symlinks in the project.
            </p>
            {promoteM.isError && <ErrorBanner message={errorMessage(promoteM.error)} />}
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                cancel
              </Button>
              <Button disabled={promoteM.isPending} onClick={() => promoteM.mutate()}>
                <PackagePlus size={13} />
                {promoteM.isPending ? 'promoting…' : 'promote to library'}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ----------------------------------------------------------------- page

export function ProjectDetailPage() {
  const { path } = useSearch({ from: '/projects/detail' })
  const detailQ = useProjectDetail(path)
  const skillsQ = useSkills()
  const projectsQ = useProjects()
  const qc = useQueryClient()

  const [promoting, setPromoting] = useState<{ dir: string; skill: string } | null>(null)
  const [pubSlug, setPubSlug] = useState('')
  const [pubDir, setPubDir] = useState('')

  const pinM = useMutation({
    mutationFn: () => api.post('/api/projects', { path }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.projects })
      void qc.invalidateQueries({ queryKey: qk.projectDetail(path) })
      toast.success('Project pinned')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const unpinM = useMutation({
    mutationFn: () => api.del<void>(`/api/projects?path=${encodeURIComponent(path)}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.projects })
      void qc.invalidateQueries({ queryKey: qk.projectDetail(path) })
      toast.success('Project unpinned')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const publishM = useMutation({
    mutationFn: (args: { slug: string; dir: string }) =>
      api.post<{ published: string }>('/api/projects/publish', {
        slug: args.slug,
        projectPath: path,
        dir: args.dir,
      }),
    onSuccess: ({ published }) => {
      void qc.invalidateQueries({ queryKey: qk.projectDetail(path) })
      toast.success(`Published ${published} into the project`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (path.length === 0) {
    return (
      <EmptyState
        icon={FolderDown}
        title="no project selected"
        hint="Pick a project from the projects list to inspect its skill directories."
      >
        <Button asChild variant="outline">
          <Link to="/projects">go to projects</Link>
        </Button>
      </EmptyState>
    )
  }

  const renderDetail = (detail: ProjectDetailEntry) => {
    const dirOptions = detail.dirs.map((d) => d.dir)
    const effectivePubDir = dirOptions.includes(pubDir) ? pubDir : (dirOptions[0] ?? '')
    // the detail payload may carry lastActivity directly; otherwise look the
    // project up in the merged/discovered lists (cached by the projects query)
    const lastActivity =
      detail.lastActivity ??
      projectsQ.data?.projects.find((p) => p.path === detail.path)?.lastActivity ??
      projectsQ.data?.discovered.find((p) => p.path === detail.path)?.lastActivity ??
      null
    const rel = relativeTime(lastActivity)
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title={
            <span className="flex items-center gap-2.5">
              <ProjectIcon path={detail.path} size={22} />
              {detail.name}
            </span>
          }
          sub={
            <>
              <span className="font-mono text-xs text-muted-foreground">{detail.path}</span>
              <span className="mx-2 text-muted-foreground">·</span>
              {detail.inRegistry ? 'pinned' : 'not pinned'}
              {rel && (
                <>
                  <span className="mx-2 text-muted-foreground">·</span>
                  last activity {rel}
                </>
              )}
            </>
          }
        >
          {detail.inRegistry ? (
            <Button
              variant="outline"
              disabled={unpinM.isPending}
              onClick={() => unpinM.mutate()}
            >
              <PinOff size={13} />
              {unpinM.isPending ? 'unpinning…' : 'unpin'}
            </Button>
          ) : (
            <Button disabled={pinM.isPending} onClick={() => pinM.mutate()}>
              <Pin size={13} />
              {pinM.isPending ? 'pinning…' : 'pin'}
            </Button>
          )}
        </PageHeader>

        <section>
          <SectionTitle>instructions</SectionTitle>
          <ProjectInstructionsEditor path={detail.path} />
        </section>

        <section>
          <SectionTitle>publish from library</SectionTitle>
          {detail.dirs.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
              This project has no skill dirs (.claude/skills, .zcode/skills, …). Create one and
              refresh.
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
              <div className="min-w-52 flex-1">
                <Label htmlFor="pub-skill" className="mb-1.5">
                  skill
                </Label>
                <Select value={pubSlug} onValueChange={setPubSlug}>
                  <SelectTrigger id="pub-skill" className="w-full">
                    <SelectValue placeholder="Pick a library skill" />
                  </SelectTrigger>
                  <SelectContent>
                    {(skillsQ.data ?? []).map((s) => (
                      <SelectItem key={s.slug} value={s.slug}>
                        {s.name} ({s.slug})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-48">
                <Label htmlFor="pub-dir" className="mb-1.5">
                  into dir
                </Label>
                <Select value={effectivePubDir} onValueChange={setPubDir}>
                  <SelectTrigger id="pub-dir" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {detail.dirs.map((d) => (
                      <SelectItem key={d.dir} value={d.dir}>
                        {d.dir}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                disabled={publishM.isPending || pubSlug.length === 0 || effectivePubDir.length === 0}
                onClick={() => publishM.mutate({ slug: pubSlug, dir: effectivePubDir })}
              >
                <CloudUpload size={13} />
                {publishM.isPending ? 'publishing…' : 'publish copy'}
              </Button>
            </div>
          )}
          {publishM.isError && (
            <div className="mt-2">
              <ErrorBanner message={errorMessage(publishM.error)} />
            </div>
          )}
        </section>

        {detail.dirs.length === 0 ? (
          <section>
            <SectionTitle>skill dirs</SectionTitle>
            <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              no project skill directories found
            </p>
          </section>
        ) : (
          detail.dirs.map((d) => (
            <section key={d.dir}>
              <SectionTitle right={<span className="text-xs text-muted-foreground">{d.skills.length}</span>}>
                <span className="font-mono normal-case">{d.dir}</span>
              </SectionTitle>
              {d.skills.length === 0 ? (
                <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
                  no skills in this dir
                </p>
              ) : (
                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>skill</TableHead>
                        <TableHead>description</TableHead>
                        <TableHead className="w-12 text-right">files</TableHead>
                        <TableHead className="w-32 text-right" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.skills.map((s) => (
                        <TableRow key={s.dirName}>
                          <TableCell className="max-w-[220px] pr-4">
                            <span className="text-sm font-medium">{s.name ?? s.dirName}</span>
                            {s.name !== null && s.name !== s.dirName && (
                              <span className="ml-2 text-xs text-muted-foreground">{s.dirName}</span>
                            )}
                          </TableCell>
                          <TableCell className="max-w-[280px] pr-3">
                            <span className="block max-w-[280px] truncate text-sm text-muted-foreground">
                              {s.description ? excerpt(s.description, 80) : <span>—</span>}
                            </span>
                          </TableCell>
                          <TableCell className="pr-3 text-right text-sm tabular-nums text-muted-foreground">
                            {s.fileCount}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => setPromoting({ dir: d.dir, skill: s.dirName })}
                            >
                              <Star size={11} />
                              promote to library
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>
          ))
        )}

        {promoting && (
          <ProjectPromoteModal
            projectPath={detail.path}
            dir={promoting.dir}
            skill={promoting.skill}
            onClose={() => setPromoting(null)}
          />
        )}
      </div>
    )
  }

  if (detailQ.isPending) return <Loading />
  if (detailQ.isError) {
    return (
      <div className="flex flex-col gap-4">
        <ErrorBanner message={errorMessage(detailQ.error)} onRetry={() => void detailQ.refetch()} />
        <Button asChild variant="outline" className="w-fit">
          <Link to="/projects">back to projects</Link>
        </Button>
      </div>
    )
  }
  return renderDetail(detailQ.data)
}
