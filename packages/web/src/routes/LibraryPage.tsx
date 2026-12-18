import { Fragment, useMemo, useState, type ComponentProps } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type Row,
  type SortingState,
} from '@tanstack/react-table'
import type { SyncAction, SyncResult } from '@pigeonmd/core'
import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  Github,
  Group,
  ListChecks,
  PenLine,
  Plus,
  Search,
  Tag,
  TriangleAlert,
  Workflow,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import {
  qk,
  useInvalidateAll,
  useScan,
  useSkills,
  useSyncPlan,
  useTags,
  type SkillSource,
  type SkillSummaryWithProvenance,
} from '../queries'
import type { LibrarySearch } from '../router'
import { excerpt, fmtDate } from '../format'
import { cn } from '../lib/utils'
import { EmptyState } from '../components/EmptyState'
import { ErrorBanner, Loading } from '../components/Banners'
import { FacetFilter, SortHead } from '../components/DataTable'
import { PageHeader } from '../components/PageHeader'
import { TagInput, TagPicker } from '../components/TagInput'
import { TargetChips } from '../components/TargetChips'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import { Textarea } from '../components/ui/textarea'
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from '../components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// -------------------------------------------------------------- provenance

/** Source badge — filled for internal, outlined for github, dim "?" when unset. */
function SourceBadge({ source }: { source: SkillSource | null }) {
  if (source === 'internal') {
    return (
      <Badge>
        <PenLine />
        internal
      </Badge>
    )
  }
  if (source === 'github') {
    return (
      <Badge variant="outline">
        <Github />
        github
      </Badge>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="cursor-help border-dashed text-muted-foreground">
          ?
        </Badge>
      </TooltipTrigger>
      <TooltipContent>Source not set. Mark it internal or github.</TooltipContent>
    </Tooltip>
  )
}

// ---------------------------------------------------------------- new skill

function NewSkillModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const [author, setAuthor] = useState('')
  const [source, setSource] = useState<SkillSource | 'unset'>('unset')
  const [link, setLink] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const navigate = useNavigate()
  const qc = useQueryClient()
  const createM = useMutation({
    mutationFn: () =>
      api.post<{ slug: string }>('/api/skills', {
        name,
        description,
        body,
        // provenance — only send the keys that are actually set
        ...(author.trim().length > 0 ? { author: author.trim() } : {}),
        ...(source !== 'unset' ? { source } : {}),
        ...(link.trim().length > 0 ? { link: link.trim() } : {}),
        ...(tags.length > 0 ? { tags } : {}),
      }),
    onSuccess: ({ slug }) => {
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.scan })
      void qc.invalidateQueries({ queryKey: qk.tags })
      onClose()
      void navigate({ to: '/skill/$slug', params: { slug } })
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>new skill</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim().length > 0 && !createM.isPending) createM.mutate()
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="ns-name">name</Label>
            <Input
              id="ns-name"
              autoFocus
              value={name}
              placeholder="pdf"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ns-desc">description</Label>
            <Textarea
              id="ns-desc"
              className="min-h-16 resize-y"
              value={description}
              placeholder="Describe when an agent should use this skill"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_128px] gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="ns-author">author</Label>
              <Input
                id="ns-author"
                value={author}
                placeholder="Who wrote it"
                onChange={(e) => setAuthor(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ns-source">source</Label>
              <Select value={source} onValueChange={(v) => setSource(v as SkillSource | 'unset')}>
                <SelectTrigger id="ns-source" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">unset</SelectItem>
                  <SelectItem value="internal">internal</SelectItem>
                  <SelectItem value="github">github</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ns-link">link</Label>
            <Input
              id="ns-link"
              value={link}
              placeholder="https://…"
              onChange={(e) => setLink(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ns-tags">tags</Label>
            <TagInput id="ns-tags" value={tags} onChange={setTags} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ns-body">body (optional)</Label>
            <Textarea
              id="ns-body"
              className="min-h-24 resize-y font-mono text-xs"
              value={body}
              placeholder="# instructions written below the frontmatter"
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          {createM.isError && <ErrorBanner message={errorMessage(createM.error)} />}
          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              cancel
            </Button>
            <Button type="submit" disabled={createM.isPending || name.trim().length === 0}>
              {createM.isPending ? 'creating…' : 'create skill'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------- sync

function kindVariant(kind: SyncAction['kind']): 'default' | 'destructive' | 'outline' {
  if (kind === 'cutover') return 'default'
  if (kind === 'unlink') return 'destructive'
  return 'outline'
}

function actionDescription(a: SyncAction): string {
  if (a.kind === 'link') return `link ${a.target}/${a.dirName} → ${a.slug}`
  if (a.kind === 'cutover')
    return `replace real dir ${a.target}/${a.dirName} with link → ${a.slug} (old copy kept as .bak)`
  return `remove link ${a.target}/${a.dirName} → ${a.slug} · ${a.reason}`
}

function ActionRow({ a }: { a: SyncAction }) {
  return (
    <li className="flex items-center gap-3 border-b px-3 py-2 last:border-b-0">
      <Badge variant={kindVariant(a.kind)} className="shrink-0 uppercase">
        {a.kind}
      </Badge>
      <span className="min-w-0 break-all text-sm text-muted-foreground">
        {actionDescription(a)}
      </span>
    </li>
  )
}

function SyncModal({ onClose }: { onClose: () => void }) {
  const planQ = useSyncPlan(true)
  const invalidateAll = useInvalidateAll()
  const [result, setResult] = useState<SyncResult | null>(null)
  const applyM = useMutation({
    mutationFn: () => api.post<SyncResult>('/api/sync/apply'),
    onSuccess: (res) => {
      setResult(res)
      invalidateAll()
      toast.success(`applied ${res.applied.length} change${res.applied.length === 1 ? '' : 's'}`)
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>sync plan</DialogTitle>
        </DialogHeader>
        {result ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-medium text-green-700">
              <CircleCheck size={14} />
              applied {result.applied.length} change{result.applied.length === 1 ? '' : 's'} ·{' '}
              <span className="font-mono text-xs">{result.commit}</span>
            </div>
            <ul className="rounded-lg border">
              {result.applied.map((a, i) => (
                <ActionRow key={i} a={a} />
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={onClose}>done</Button>
            </DialogFooter>
          </div>
        ) : planQ.isPending ? (
          <Loading label="planning…" />
        ) : planQ.isError ? (
          <ErrorBanner message={errorMessage(planQ.error)} onRetry={() => void planQ.refetch()} />
        ) : planQ.data.clean ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 rounded-lg border border-green-600/40 bg-green-500/10 px-3 py-3 text-sm font-medium text-green-700">
              <CircleCheck size={14} />
              Everything is in sync. Links match routing on every target.
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                close
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              {planQ.data.actions.length} change{planQ.data.actions.length === 1 ? '' : 's'} needed
              to make every harness match the manifest routing.
            </p>
            <ul className="max-h-[46vh] overflow-y-auto rounded-lg border">
              {planQ.data.actions.map((a, i) => (
                <ActionRow key={i} a={a} />
              ))}
            </ul>
            {applyM.isError && <ErrorBanner message={errorMessage(applyM.error)} />}
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                cancel
              </Button>
              <Button disabled={applyM.isPending} onClick={() => applyM.mutate()}>
                {applyM.isPending
                  ? 'applying…'
                  : `apply ${planQ.data.actions.length} change${planQ.data.actions.length === 1 ? '' : 's'}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ table

type SkillRow = SkillSummaryWithProvenance

const SOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: 'internal', label: 'internal' },
  { value: 'github', label: 'github' },
  { value: 'unset', label: 'unset' },
]

function sourceKey(s: SkillSource | null): string {
  return s ?? 'unset'
}

/** Column definitions are static — cells that need queries read them via table meta. */
const columns: ColumnDef<SkillRow>[] = [
  {
    id: 'name',
    accessorFn: (s) => s.name.toLowerCase(),
    header: 'skill',
    sortingFn: 'alphanumeric',
  },
  {
    id: 'description',
    accessorFn: (s) => s.description.toLowerCase(),
    header: 'description',
  },
  {
    id: 'tags',
    accessorFn: (s) => s.tags,
    header: 'tags',
    filterFn: 'arrIncludesSome',
    sortingFn: (a, b) => a.original.tags.join(',').localeCompare(b.original.tags.join(',')),
  },
  {
    id: 'sync',
    accessorFn: (s) => s.routing.length,
    header: 'sync',
  },
  {
    id: 'lint',
    accessorFn: (s) => (s.descriptionLint.ok ? 0 : 1) + s.routingLint.length,
    header: 'lint',
  },
  {
    id: 'source',
    accessorFn: (s) => sourceKey(s.source),
    header: 'source',
    filterFn: 'arrIncludesSome',
  },
  {
    id: 'author',
    accessorFn: (s) => (s.author ?? '').toLowerCase(),
    header: 'author',
  },
  {
    id: 'link',
    accessorFn: (s) => (s.link ? 1 : 0),
    header: 'link',
    enableSorting: false,
  },
  {
    id: 'files',
    accessorFn: (s) => s.fileCount,
    header: 'files',
  },
  {
    id: 'updated',
    accessorFn: (s) => s.updatedAt ?? '',
    header: 'updated',
  },
]

/** Free-text match over the fields a person would search by. */
function globalMatch(row: Row<SkillRow>, _columnId: string, value: string): boolean {
  const q = value.trim().toLowerCase()
  if (q.length === 0) return true
  const s = row.original
  return (
    s.name.toLowerCase().includes(q) ||
    s.description.toLowerCase().includes(q) ||
    s.slug.includes(q) ||
    (s.author ?? '').toLowerCase().includes(q) ||
    (s.source ?? '').includes(q) ||
    s.tags.some((t) => t.includes(q)) ||
    s.uses.some((u) => u.includes(q))
  )
}

function LintCell({ s }: { s: SkillRow }) {
  const problems: string[] = []
  if (!s.descriptionLint.ok) problems.push(s.descriptionLint.message)
  for (const r of s.routingLint) {
    problems.push(`routed to ${r.target} but ${r.missing.join(', ')} ${r.missing.length === 1 ? 'is' : 'are'} not`)
  }
  if (problems.length === 0) return <span className="text-xs text-muted-foreground">·</span>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-help items-center gap-1">
          <TriangleAlert size={13} className="text-amber-600" />
          {problems.length > 1 && (
            <span className="text-[10px] tabular-nums text-amber-700">{problems.length}</span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-80">
        <ul className="list-disc pl-3">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

/** Tag chips (click = filter) plus a picker that saves straight to the skill's frontmatter. */
function TagCell({ s, onPick }: { s: SkillRow; onPick: (tag: string) => void }) {
  const qc = useQueryClient()
  const setM = useMutation({
    mutationFn: (tags: string[]) => api.post<{ tags: string[] }>(`/api/skills/${s.slug}/tags`, { tags }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.tags })
      void qc.invalidateQueries({ queryKey: qk.skill(s.slug) })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  // optimistic: show the pending set while the save is in flight
  const tags = setM.isPending && setM.variables ? setM.variables : s.tags
  return (
    <span className="group/tags flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <button
          key={t}
          type="button"
          title={`filter by ${t}`}
          onClick={() => onPick(t)}
          className="rounded-full border bg-muted/40 px-1.5 py-px text-[11px] leading-4 text-muted-foreground hover:border-foreground/40 hover:text-foreground"
        >
          {t}
        </button>
      ))}
      <TagPicker
        value={tags}
        onChange={(next) => setM.mutate(next)}
        trigger={
          <button
            type="button"
            aria-label={`edit tags for ${s.name}`}
            title="add or remove tags"
            disabled={setM.isPending}
            className={cn(
              'rounded-full border border-dashed px-1.5 py-px text-[11px] leading-4 text-muted-foreground hover:border-foreground/40 hover:text-foreground',
              tags.length > 0 && 'opacity-0 focus-visible:opacity-100 group-hover/tags:opacity-100',
            )}
          >
            +
          </button>
        }
      />
    </span>
  )
}

/** Expandable workflow steps under a skill row. */
function WorkflowSteps({ s, all }: { s: SkillRow; all: SkillRow[] }) {
  const bySlug = new Map(all.map((x) => [x.slug, x]))
  return (
    <ol className="flex flex-col gap-1 py-1 pl-6 text-sm">
      {s.uses.map((dep, i) => {
        const d = bySlug.get(dep)
        const missingOn = s.routing.filter((t) => !(d?.routing ?? []).includes(t))
        return (
          <li key={dep} className="flex items-center gap-2">
            <span className="w-4 text-right text-[10px] tabular-nums text-muted-foreground">{i + 1}</span>
            <Link to="/skill/$slug" params={{ slug: dep }} className="font-medium hover:underline">
              {d?.name ?? dep}
            </Link>
            <span className="font-mono text-[11px] text-muted-foreground">{dep}</span>
            {missingOn.length > 0 && (
              <span className="flex items-center gap-1 text-[11px] text-amber-700">
                <TriangleAlert size={11} />
                not on {missingOn.join(', ')}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function SkillCells({
  s,
  expanded,
  onToggle,
  onPickTag,
  targets,
  targetsLoading,
}: {
  s: SkillRow
  expanded: boolean
  onToggle: () => void
  onPickTag: (t: string) => void
  targets: ComponentProps<typeof TargetChips>['targets']
  targetsLoading: boolean
}) {
  const isWorkflow = s.uses.length > 0
  return (
    <>
      <TableCell className="max-w-[200px] pr-4 whitespace-normal">
        <span className="flex items-start gap-1">
          {isWorkflow ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? 'hide steps' : 'show steps'}
              onClick={onToggle}
              className="-ml-1 mt-0.5 shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="w-2 shrink-0" />
          )}
          <span className="min-w-0">
            <Link
              to="/skill/$slug"
              params={{ slug: s.slug }}
              className="block break-words font-medium text-foreground hover:underline"
            >
              {s.name}
            </Link>
            <span className="flex flex-wrap items-center gap-1.5">
              {s.slug !== slugify(s.name) && (
                <span className="text-xs text-muted-foreground">{s.slug}</span>
              )}
              {isWorkflow && (
                <Badge variant="outline" className="h-4 gap-1 px-1.5 text-[10px]">
                  <Workflow className="size-2.5" />
                  workflow · {s.uses.length}
                </Badge>
              )}
            </span>
          </span>
        </span>
      </TableCell>
      <TableCell className="min-w-[200px] pr-3 whitespace-normal">
        {s.description.trim().length > 0 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="line-clamp-2 text-muted-foreground">{excerpt(s.description, 180)}</span>
            </TooltipTrigger>
            <TooltipContent className="max-w-80">{s.description}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="max-w-[160px] pr-3 whitespace-normal">
        <TagCell s={s} onPick={onPickTag} />
      </TableCell>
      <TableCell className="pr-3">
        {targetsLoading ? (
          <span className="text-xs text-muted-foreground">…</span>
        ) : (
          <TargetChips slug={s.slug} routing={s.routing} targets={targets} />
        )}
      </TableCell>
      <TableCell className="pr-3">
        <LintCell s={s} />
      </TableCell>
      <TableCell className="pr-3">
        <SourceBadge source={s.source} />
      </TableCell>
      <TableCell className="max-w-[160px] pr-3">
        {s.author ? (
          <span className="block truncate text-sm text-muted-foreground" title={s.author}>
            {s.author}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="pr-3">
        {s.link && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="ghost" size="icon-xs" aria-label="open link">
                <a href={s.link} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-96 break-all">{s.link}</TooltipContent>
          </Tooltip>
        )}
      </TableCell>
      <TableCell className="pr-3 text-right text-sm tabular-nums text-muted-foreground">
        {s.fileCount}
      </TableCell>
      <TableCell className="pr-3 text-xs text-muted-foreground">{fmtDate(s.updatedAt)}</TableCell>
    </>
  )
}

// ------------------------------------------------------------------ page

const UNTAGGED = '(untagged)'
const EMPTY: SkillRow[] = []

export function LibraryPage() {
  const skillsQ = useSkills()
  const scanQ = useScan()
  const planQ = useSyncPlan(true)
  const tagsQ = useTags()
  const search = useSearch({ from: '/' })
  const navigate = useNavigate({ from: '/' })
  const [showNew, setShowNew] = useState(false)
  const [showSync, setShowSync] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const drift = planQ.data && !planQ.data.clean ? planQ.data.actions.length : 0

  const setSearch = (patch: Partial<LibrarySearch>) =>
    void navigate({
      search: (prev: LibrarySearch) => {
        const next: LibrarySearch = { ...prev, ...patch }
        // drop empties so the URL stays clean
        for (const k of Object.keys(next) as (keyof LibrarySearch)[]) {
          const v = next[k]
          if (v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)) delete next[k]
        }
        return next
      },
      replace: true,
    })

  const all = skillsQ.data ?? EMPTY
  const q = search.q ?? ''
  // table state must keep its identity between renders: a fresh array each
  // time would invalidate the row-model memos, whose onChange resets
  // pagination through setState -> rerender -> fresh array -> loop
  const sorting = useMemo<SortingState>(
    () => (search.sort ? [{ id: search.sort, desc: search.dir === 'desc' }] : []),
    [search.sort, search.dir],
  )
  const tagsKey = (search.tags ?? []).join('\u0000')
  const sourceKey_ = (search.source ?? []).join('\u0000')
  const columnFilters = useMemo<ColumnFiltersState>(
    () => [
      ...(tagsKey ? [{ id: 'tags', value: tagsKey.split('\u0000') }] : []),
      ...(sourceKey_ ? [{ id: 'source', value: sourceKey_.split('\u0000') }] : []),
    ],
    [tagsKey, sourceKey_],
  )

  const table = useReactTable({
    data: all,
    columns,
    state: { sorting, columnFilters, globalFilter: q },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      const first = next[0]
      setSearch({ sort: first?.id, dir: first ? (first.desc ? 'desc' : 'asc') : undefined })
    },
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnFilters) : updater
      const pick = (id: string) => {
        const v = next.find((f) => f.id === id)?.value
        return Array.isArray(v) && v.length > 0 ? (v as string[]) : undefined
      }
      setSearch({ tags: pick('tags'), source: pick('source') })
    },
    onGlobalFilterChange: (v) => setSearch({ q: typeof v === 'string' ? v : '' }),
    globalFilterFn: globalMatch,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    enableSortingRemoval: true,
    autoResetPageIndex: false,
    autoResetExpanded: false,
  })

  const rows = table.getRowModel().rows
  const filtering = q.length > 0 || columnFilters.length > 0
  const grouped = search.group === true

  const sourceCounts = new Map<string, number>()
  for (const s of all) sourceCounts.set(sourceKey(s.source), (sourceCounts.get(sourceKey(s.source)) ?? 0) + 1)
  const tagOptions = (tagsQ.data ?? []).map((t) => ({ value: t.tag, count: t.count }))
  const selectedTags = search.tags ?? []
  const selectedSource = search.source ?? []

  const pickTag = (t: string) =>
    table.getColumn('tags')?.setFilterValue(selectedTags.includes(t) ? selectedTags : [...selectedTags, t])

  // group-by tag: one section per tag over the filtered+sorted rows. A skill
  // with N tags appears N times; untagged ones collect at the end.
  const groups: { tag: string; rows: Row<SkillRow>[] }[] = []
  if (grouped) {
    const byTag = new Map<string, Row<SkillRow>[]>()
    for (const r of rows) {
      const tags = r.original.tags.length > 0 ? r.original.tags : [UNTAGGED]
      for (const t of tags) byTag.set(t, [...(byTag.get(t) ?? []), r])
    }
    for (const tag of [...byTag.keys()].sort((a, b) => (a === UNTAGGED ? 1 : b === UNTAGGED ? -1 : a.localeCompare(b)))) {
      groups.push({ tag, rows: byTag.get(tag)! })
    }
  }

  const targets = scanQ.data?.targets ?? []

  const renderRow = (r: Row<SkillRow>, keyPrefix = '') => {
    const s = r.original
    const isOpen = expanded[s.slug] === true
    return (
      <Fragment key={`${keyPrefix}${s.slug}`}>
        <TableRow>
          <SkillCells
            s={s}
            expanded={isOpen}
            onToggle={() => setExpanded((e) => ({ ...e, [s.slug]: !isOpen }))}
            onPickTag={pickTag}
            targets={targets}
            targetsLoading={scanQ.isPending}
          />
        </TableRow>
        {isOpen && s.uses.length > 0 && (
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableCell colSpan={columns.length} className="py-1">
              <WorkflowSteps s={s} all={all} />
            </TableCell>
          </TableRow>
        )}
      </Fragment>
    )
  }

  const headerGroup = table.getHeaderGroups()[0]!
  const col = (id: string) => headerGroup.headers.find((h) => h.column.id === id)!.column

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={
          <span className="flex items-baseline gap-3">
            Library
            <span className="text-2xl font-semibold leading-none tabular-nums text-foreground">
              {skillsQ.isPending ? '—' : all.length}
            </span>
            <span className="text-xs font-normal uppercase tracking-widest text-muted-foreground">
              skills
            </span>
          </span>
        }
        sub="Click a harness mark to sync that skill. Click a column to sort."
      >
        <Button
          variant={drift > 0 ? 'default' : 'outline'}
          title={drift > 0 ? `${drift} target change${drift === 1 ? '' : 's'} need syncing` : 'Repair drift: orphans and stale links'}
          onClick={() => setShowSync(true)}
        >
          <ListChecks size={13} />
          force sync
          {drift > 0 && (
            <span className="ml-1 rounded-full bg-primary-foreground/20 px-1.5 py-px text-[10px] font-semibold leading-none tabular-nums">
              {drift}
            </span>
          )}
        </Button>
        <Button onClick={() => setShowNew(true)}>
          <Plus size={13} />
          new skill
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search
            size={14}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            className="pl-8"
            placeholder="Filter by name, description, tag, author…"
            value={q}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
          />
          {q.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Clear filter"
              className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
              onClick={() => table.setGlobalFilter('')}
            >
              <X size={12} />
            </Button>
          )}
        </div>
        {selectedTags.map((t) => (
          <Badge key={t} variant="secondary" className="gap-1 pr-1">
            <Tag className="size-2.5" />
            {t}
            <button
              type="button"
              aria-label={`remove ${t} filter`}
              className="rounded-full p-0.5 hover:bg-foreground/10"
              onClick={() => table.getColumn('tags')?.setFilterValue(selectedTags.filter((x) => x !== t))}
            >
              <X size={10} />
            </button>
          </Badge>
        ))}
        {filtering && (
          <span className="text-xs text-muted-foreground">
            {rows.length} of {all.length} match
          </span>
        )}
        {filtering && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => {
              table.resetColumnFilters()
              table.setGlobalFilter('')
            }}
          >
            clear filters
          </Button>
        )}
        <div className="ml-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={grouped}
            className={cn(
              grouped &&
                'bg-accent text-accent-foreground shadow-[inset_0_2px_4px_rgba(0,0,0,0.12)] hover:bg-accent',
            )}
            onClick={() => setSearch({ group: !grouped })}
          >
            <Group size={13} />
            group by tag
          </Button>
        </div>
      </div>

      {skillsQ.isPending ? (
        <Loading />
      ) : skillsQ.isError ? (
        <ErrorBanner message={errorMessage(skillsQ.error)} onRetry={() => void skillsQ.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="The library is empty"
          hint="Create the first canonical skill. Routing to your harnesses follows the manifest defaults."
        >
          <Button onClick={() => setShowNew(true)}>
            <Plus size={13} />
            new skill
          </Button>
        </EmptyState>
      ) : (
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortHead column={col('name')} className="w-[200px]">
                skill
              </SortHead>
              <SortHead column={col('description')} className="min-w-[200px]">
                description
              </SortHead>
              <SortHead
                column={col('tags')}
                className="w-[160px]"
                filter={
                  <FacetFilter
                    title="tags"
                    options={tagOptions}
                    selected={selectedTags}
                    onChange={(v) => table.getColumn('tags')?.setFilterValue(v)}
                    emptyLabel="no tags yet"
                  />
                }
              >
                tags
              </SortHead>
              <SortHead column={col('sync')} className="min-w-[150px]">
                sync
              </SortHead>
              <SortHead column={col('lint')} className="w-12">
                lint
              </SortHead>
              <SortHead
                column={col('source')}
                className="w-[112px]"
                filter={
                  <FacetFilter
                    title="source"
                    options={SOURCE_OPTIONS.map((o) => ({ ...o, count: sourceCounts.get(o.value) ?? 0 }))}
                    selected={selectedSource}
                    onChange={(v) => table.getColumn('source')?.setFilterValue(v)}
                  />
                }
              >
                source
              </SortHead>
              <SortHead column={col('author')} className="w-28">
                author
              </SortHead>
              <SortHead column={col('link')} className="w-12">
                link
              </SortHead>
              <SortHead column={col('files')} className="w-14" align="right">
                files
              </SortHead>
              <SortHead column={col('updated')} className="w-28">
                updated
              </SortHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grouped
              ? groups.map((g) => (
                  <Fragment key={g.tag}>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell colSpan={columns.length} className="py-1.5">
                        <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-widest text-muted-foreground">
                          <Tag className={cn('size-3', g.tag === UNTAGGED && 'opacity-40')} />
                          {g.tag}
                          <span className="tabular-nums">{g.rows.length}</span>
                        </span>
                      </TableCell>
                    </TableRow>
                    {g.rows.map((r) => renderRow(r, `${g.tag}/`))}
                  </Fragment>
                ))
              : rows.map((r) => renderRow(r))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns.length} className="py-10 text-center text-sm text-muted-foreground">
                  No skills match the current filters.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}

      {showNew && <NewSkillModal onClose={() => setShowNew(false)} />}
      {showSync && <SyncModal onClose={() => setShowSync(false)} />}
    </div>
  )
}
