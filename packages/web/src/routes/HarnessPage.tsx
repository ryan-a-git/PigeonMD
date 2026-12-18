import { useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import type { BackupEntry, ManagedLink, PromoteResult, UnmanagedSkill } from '@pigeonmd/core'
import { Cable, CircleCheck, CloudUpload, Link2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { useInvalidateAll, usePromotePreview, useScan } from '../queries'
import { excerpt, fmtDateTime } from '../format'
import { ConfirmButton } from '../components/ConfirmButton'
import { EmptyState } from '../components/EmptyState'
import { ErrorBanner, Loading } from '../components/Banners'
import { SortHead } from '../components/DataTable'
import { HarnessIcon } from '../components/HarnessIcon'
import { PageHeader, SectionTitle } from '../components/PageHeader'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Checkbox } from '../components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Label } from '../components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from '../components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

// ---------------------------------------------------------------- promote

function PromoteModal({
  source,
  skill,
  onClose,
}: {
  source: string
  skill: string
  onClose: () => void
}) {
  const previewQ = usePromotePreview(source, skill)
  const invalidateAll = useInvalidateAll()
  const [selected, setSelected] = useState<string[] | null>(null)
  const [result, setResult] = useState<PromoteResult | null>(null)
  const promoteM = useMutation({
    mutationFn: () =>
      api.post<PromoteResult>('/api/promote', {
        source,
        skill,
        targets: selected ?? previewQ.data?.suggestedTargets ?? [source],
      }),
    onSuccess: (res) => {
      setResult(res)
      invalidateAll()
      toast.success(`Promoted ${res.slug} (${res.links.length} link${res.links.length === 1 ? '' : 's'})`)
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>promote {skill}</DialogTitle>
        </DialogHeader>
        {result ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-medium text-green-700">
              <CircleCheck size={14} />
              Promoted as <span className="font-semibold text-foreground">{result.slug}</span>
              {result.copiedToSsot ? ' (new canonical copy in the library)' : ' (library copy kept)'}
            </div>
            <div>
              <Label className="mb-1.5">links</Label>
              <div className="flex flex-wrap gap-1.5">
                {result.links.map((l) => (
                  <Badge key={`${l.target}/${l.dirName}`} variant="secondary">
                    {l.target}/{l.dirName}
                  </Badge>
                ))}
                {result.links.length === 0 && (
                  <span className="text-sm text-muted-foreground">none</span>
                )}
              </div>
            </div>
            <div>
              <Label className="mb-1.5">backups created</Label>
              <div className="flex flex-wrap gap-1.5">
                {result.backups.map((b) => (
                  <Badge key={`${b.target}/${b.bakName}`} variant="outline">
                    {b.target}/{b.bakName}
                  </Badge>
                ))}
                {result.backups.length === 0 && (
                  <span className="text-sm text-muted-foreground">nothing needed a .bak</span>
                )}
              </div>
            </div>
            {result.aliasesRecorded.length > 0 && (
              <div>
                <Label className="mb-1.5">aliases recorded</Label>
                <div className="flex flex-wrap gap-1.5">
                  {result.aliasesRecorded.map((a) => (
                    <Badge key={a} variant="outline">
                      {a} → {result.slug}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-muted-foreground">{result.commit}</span>
              <DialogFooter>
                <Button asChild variant="outline">
                  <Link to="/skill/$slug" params={{ slug: result.slug }} onClick={onClose}>
                    open in editor
                  </Link>
                </Button>
                <Button onClick={onClose}>done</Button>
              </DialogFooter>
            </div>
          </div>
        ) : previewQ.isPending ? (
          <Loading label="Previewing…" />
        ) : previewQ.isError ? (
          <ErrorBanner message={errorMessage(previewQ.error)} onRetry={() => void previewQ.refetch()} />
        ) : (
          (() => {
            const p = previewQ.data
            const effective = selected ?? p.suggestedTargets
            return (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b pb-3 text-sm">
                  <span className="text-muted-foreground">
                    canonical slug <span className="font-medium text-foreground">{p.slug}</span>
                  </span>
                  {p.existsInSsot ? (
                    p.ssotDiffers ? (
                      <Badge variant="destructive">exists in library · differs</Badge>
                    ) : (
                      <Badge variant="secondary">identical copy already in the library</Badge>
                    )
                  ) : (
                    <Badge variant="outline">new to the library</Badge>
                  )}
                </div>

                {p.warnings.map((w) => (
                  <div
                    key={w}
                    className="flex items-start gap-2 rounded-lg border border-amber-600/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-900"
                  >
                    <TriangleAlert size={13} className="mt-0.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}

                {p.duplicates.length > 0 && (
                  <div>
                    <Label className="mb-1.5">copies found on other targets</Label>
                    <ul className="rounded-lg border">
                      {p.duplicates.map((d) => (
                        <li
                          key={`${d.target}/${d.dirName}`}
                          className="flex items-center justify-between gap-3 border-b px-3 py-2 last:border-b-0"
                        >
                          <span className="text-sm text-muted-foreground">
                            {d.target}/{d.dirName}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {d.sameContent ? (
                              <Badge variant="secondary">same</Badge>
                            ) : (
                              <Badge variant="destructive">diverged</Badge>
                            )}
                            {d.external && <Badge variant="outline">ext link</Badge>}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {p.duplicates.some((d) => d.external) && (
                      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                        External links are replaced in place. No .bak is created, because a link
                        is not data.
                      </p>
                    )}
                  </div>
                )}

                {p.linkedTargets.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    already linked on: {p.linkedTargets.join(', ')}
                  </p>
                )}

                <fieldset>
                  <Label className="mb-1.5">link on targets</Label>
                  <div className="flex flex-col gap-1">
                    {p.enabledTargets.map((t) => (
                      <label
                        key={t}
                        className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                      >
                        <Checkbox
                          checked={effective.includes(t)}
                          onCheckedChange={() =>
                            setSelected(
                              effective.includes(t)
                                ? effective.filter((x) => x !== t)
                                : [...effective, t],
                            )
                          }
                        />
                        <HarnessIcon harness={t} size={16} />
                        {t}
                        {p.linkedTargets.includes(t) && (
                          <span className="text-xs text-muted-foreground/70">already linked</span>
                        )}
                        {p.suggestedTargets.includes(t) && !selected && (
                          <span className="text-xs text-muted-foreground/70">suggested</span>
                        )}
                      </label>
                    ))}
                  </div>
                </fieldset>

                {promoteM.isError && <ErrorBanner message={errorMessage(promoteM.error)} />}

                <DialogFooter>
                  <Button variant="outline" onClick={onClose}>
                    cancel
                  </Button>
                  <Button disabled={promoteM.isPending} onClick={() => promoteM.mutate()}>
                    <CloudUpload size={13} />
                    {promoteM.isPending
                      ? 'promoting…'
                      : `promote to ${effective.length} target${effective.length === 1 ? '' : 's'}`}
                  </Button>
                </DialogFooter>
              </div>
            )
          })()
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- restore

function RestoreModal({
  target,
  backup,
  onClose,
}: {
  target: string
  backup: BackupEntry
  onClose: () => void
}) {
  const invalidateAll = useInvalidateAll()
  const restoreM = useMutation({
    mutationFn: () =>
      api.post<{ restored: string }>('/api/backups/restore', {
        target,
        bakName: backup.dirName,
      }),
    onSuccess: ({ restored }) => {
      invalidateAll()
      toast.success(`Restored ${restored} on ${target}, now unmanaged again`)
      onClose()
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>restore {backup.originalName}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            This removes the <span className="font-medium text-foreground">symlink</span> currently
            at <span className="font-mono">{backup.originalName}</span> on{' '}
            <span className="font-medium text-foreground">{target}</span> and renames{' '}
            <span className="font-mono">{backup.dirName}</span> back into a real directory. The
            restored skill becomes an unmanaged local copy, and its routing to{' '}
            <span className="font-medium text-foreground">{target}</span> is dropped.
          </p>
          {restoreM.isError && <ErrorBanner message={errorMessage(restoreM.error)} />}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              cancel
            </Button>
            <Button disabled={restoreM.isPending} onClick={() => restoreM.mutate()}>
              {restoreM.isPending ? 'restoring…' : 'restore backup'}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ----------------------------------------------------------------- tables

/** Sorted rows + header columns for a small in-page table; sort state is local. */
function useSortedRows<T>(data: T[], columns: ColumnDef<T>[], initial: SortingState) {
  const [sorting, setSorting] = useState<SortingState>(initial)
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })
  const col = (id: string) => table.getAllColumns().find((c) => c.id === id)!
  return { rows: table.getRowModel().rows.map((r) => r.original), col }
}

const managedColumns: ColumnDef<ManagedLink>[] = [
  { id: 'dirName', accessorFn: (m) => m.dirName },
  { id: 'slug', accessorFn: (m) => m.slug },
  { id: 'ok', accessorFn: (m) => (m.ok ? 1 : 0) },
]

const unmanagedColumns: ColumnDef<UnmanagedSkill>[] = [
  { id: 'name', accessorFn: (u) => (u.frontmatter?.name ?? u.dirName).toLowerCase() },
  { id: 'files', accessorFn: (u) => u.files.length },
]

const backupColumns: ColumnDef<BackupEntry>[] = [
  { id: 'originalName', accessorFn: (b) => b.originalName },
  { id: 'backedUpAt', accessorFn: (b) => b.backedUpAt },
]

// ------------------------------------------------------------------- page

export function HarnessPage() {
  const { key } = useParams({ from: '/harness/$key' })
  const scanQ = useScan()
  const invalidateAll = useInvalidateAll()
  const [promoting, setPromoting] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<BackupEntry | null>(null)

  const scanTarget = scanQ.data?.targets.find((x) => x.key === key)
  const managed = useSortedRows(scanTarget?.managed ?? [], managedColumns, [{ id: 'dirName', desc: false }])
  const unmanaged = useSortedRows(scanTarget?.unmanaged ?? [], unmanagedColumns, [{ id: 'name', desc: false }])
  const backups = useSortedRows(scanTarget?.backups ?? [], backupColumns, [{ id: 'backedUpAt', desc: true }])

  const deleteM = useMutation({
    mutationFn: (bakName: string) => api.post<void>('/api/backups/delete', { target: key, bakName }),
    onSuccess: (_, bakName) => {
      invalidateAll()
      toast.success(`Deleted ${bakName}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (scanQ.isPending) return <Loading />
  if (scanQ.isError) {
    return <ErrorBanner message={errorMessage(scanQ.error)} onRetry={() => void scanQ.refetch()} />
  }

  const t = scanQ.data.targets.find((x) => x.key === key)
  if (!t) {
    return (
      <EmptyState
        icon={Cable}
        title={`unknown harness “${key}”`}
        hint="It is not in the manifest targets. Add it in settings, or head back to the library."
      >
        <Button asChild variant="outline">
          <Link to="/">back to library</Link>
        </Button>
      </EmptyState>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <HarnessIcon harness={t.key} size={22} active />
            {t.key}
          </span>
        }
        sub={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-xs text-muted-foreground">{t.path}</span>
            {t.enabled ? <Badge variant="secondary">enabled</Badge> : <Badge variant="outline">disabled</Badge>}
            {t.exists ? <Badge variant="outline">dir ok</Badge> : <Badge variant="destructive">missing</Badge>}
            <span className="text-xs text-muted-foreground">
              {t.managed.length} linked · {t.unmanaged.length} unmanaged · {t.backups.length} backup
              {t.backups.length === 1 ? '' : 's'}
            </span>
            {t.inert.length > 0 && (
              <span
                className="text-xs text-muted-foreground"
                title={t.inert.join(' · ')}
              >
                {t.inert.length} inert dir{t.inert.length === 1 ? '' : 's'} (no SKILL.md)
              </span>
            )}
          </span>
        }
      />

      {t.orphans.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-600/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-900">
          <TriangleAlert size={13} className="mt-0.5 shrink-0" />
          <span>
            {t.orphans.length} broken link{t.orphans.length === 1 ? '' : 's'} pointing at deleted
            library skills: <span className="font-medium">{t.orphans.join(', ')}</span>. Run a sync
            from the library to clean them up.
          </span>
        </div>
      )}

      <section>
        <SectionTitle right={<span className="text-xs text-muted-foreground">{t.managed.length}</span>}>
          managed: symlinked to the library
        </SectionTitle>
        {t.managed.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Nothing linked yet. Route skills from the library, or promote below.
          </p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <SortHead column={managed.col('dirName')} className="w-1/2">
                    link
                  </SortHead>
                  <SortHead column={managed.col('slug')}>library skill</SortHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {managed.rows.map((m) => (
                  <TableRow key={m.dirName}>
                    <TableCell className="w-1/2">
                      <span className="flex items-center gap-2.5">
                        <span className="text-sm font-medium">{m.dirName}</span>
                        {m.dirName !== m.slug && (
                          <Badge variant="outline">alias</Badge>
                        )}
                        {!m.ok && <Badge variant="destructive">broken link</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <span>→</span>
                        <Link
                          to="/skill/$slug"
                          params={{ slug: m.slug }}
                          className="min-w-0 break-words text-sm hover:text-foreground hover:underline"
                        >
                          {m.slug}
                        </Link>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section>
        <SectionTitle right={<span className="text-xs text-muted-foreground">{t.unmanaged.length}</span>}>
          unmanaged: real local copies
        </SectionTitle>
        {t.unmanaged.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Every skill here is a symlink to the shared library.
          </p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <SortHead column={unmanaged.col('name')}>skill</SortHead>
                  <SortHead column={unmanaged.col('files')} className="w-24" align="right">
                    files
                  </SortHead>
                  <TableCell className="w-40" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {unmanaged.rows.map((u) => (
                  <TableRow key={u.dirName}>
                    <TableCell className="whitespace-normal">
                      <div className="flex items-baseline gap-2">
                        <span className="break-words text-sm font-medium">
                          {u.frontmatter?.name ?? u.dirName}
                        </span>
                        {u.frontmatter && u.frontmatter.name !== u.dirName && (
                          <span className="shrink-0 text-xs text-muted-foreground">{u.dirName}</span>
                        )}
                      </div>
                      {u.frontmatter?.description && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <p className="max-w-[380px] truncate text-xs text-muted-foreground">
                              {excerpt(u.frontmatter.description, 110)}
                            </p>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-96">
                            {u.frontmatter.description}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                      {u.files.length} files
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="xs"
                        className="shrink-0"
                        onClick={() => setPromoting(u.dirName)}
                      >
                        <CloudUpload size={12} />
                        promote to shared
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section>
        <SectionTitle right={<span className="text-xs text-muted-foreground">{t.backups.length}</span>}>
          backups: cut over during promote
        </SectionTitle>
        {t.backups.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No .bak directories on this target.
          </p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <SortHead column={backups.col('originalName')}>skill</SortHead>
                  <SortHead column={backups.col('backedUpAt')} className="w-44">
                    backed up
                  </SortHead>
                  <TableCell className="w-44" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {backups.rows.map((b) => (
                  <TableRow key={b.dirName}>
                    <TableCell>
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-medium">{b.originalName}</span>
                        <span className="font-mono text-xs text-muted-foreground">{b.dirName}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{fmtDateTime(b.backedUpAt)}</TableCell>
                    <TableCell className="text-right">
                      <span className="flex shrink-0 items-center justify-end gap-2">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => setRestoring(b)}
                          title="remove the symlink and rename this .bak back"
                        >
                          <Link2 size={12} className="rotate-45" />
                          restore
                        </Button>
                        <ConfirmButton
                          danger
                          label="delete"
                          confirmLabel="delete .bak?"
                          disabled={deleteM.isPending}
                          onConfirm={() => deleteM.mutate(b.dirName)}
                        />
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {t.external.length > 0 && (
        <section>
          <SectionTitle right={<span className="text-xs text-muted-foreground">{t.external.length}</span>}>
            external links
          </SectionTitle>
          <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
            These links point outside the PigeonMD library. Promote a skill from its original folder
            to replace its external link with a library link.
          </p>
          <div className="rounded-lg border">
            <Table>
              <TableBody>
                {t.external.map((e) => (
                  <TableRow key={e.dirName}>
                    <TableCell className="w-1/3">
                      <span className="flex items-center gap-2.5">
                        <Link2 size={13} className="shrink-0 text-muted-foreground" />
                        <span className="font-mono text-sm">{e.dirName}</span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <span>→</span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="min-w-0 flex-1 truncate font-mono text-xs">
                              {e.dest}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-96">{e.dest}</TooltipContent>
                        </Tooltip>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      {promoting !== null && (
        <PromoteModal source={t.key} skill={promoting} onClose={() => setPromoting(null)} />
      )}
      {restoring !== null && (
        <RestoreModal target={t.key} backup={restoring} onClose={() => setRestoring(null)} />
      )}
    </div>
  )
}
