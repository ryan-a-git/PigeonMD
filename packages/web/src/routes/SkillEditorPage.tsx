import { useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useParams } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { ArrowLeft, FilePlus2, FileText, Save, Trash2, TriangleAlert, Workflow } from 'lucide-react'
import { toast } from 'sonner'
// deep import — the core barrel re-exports node-only modules (fs/os), while
// skillfs.ts is pure yaml+zod and safe to bundle for the browser
import { parseSkillDoc, serializeSkillDoc } from '../../../core/src/skillfs.ts'
import type { SkillFrontmatter } from '@pigeonmd/core'
import { api, errorMessage } from '../api'
import { qk, useSkill, useSkillFile, useSkills } from '../queries'
import { fmtBytes } from '../format'
import { skillCompletion } from '../lib/skillCompletion'
import { cn } from '../lib/utils'
import { ConfirmButton } from '../components/ConfirmButton'
import { TagInput, normalizeTag } from '../components/TagInput'
import { EmptyState } from '../components/EmptyState'
import { ErrorBanner, Loading } from '../components/Banners'
import { PageHeader } from '../components/PageHeader'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../components/ui/alert-dialog'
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

const DESC_SOFT_LIMIT = 800

function lintLocal(description: string | undefined): { ok: boolean; message: string } {
  const d = description ?? ''
  if (d.trim().length === 0) return { ok: false, message: 'Description is empty. Skills trigger off this text.' }
  if (d.length > DESC_SOFT_LIMIT)
    return { ok: false, message: `Description is ${d.length} chars (over ${DESC_SOFT_LIMIT}) and hurts trigger reliability.` }
  return { ok: true, message: '' }
}

// ------------------------------------------------------------ metadata panel

/**
 * Provenance fields on the frontmatter. Core owns the schema; these are the
 * additive fields from the server contract (absent = unset).
 */
type EditorFm = SkillFrontmatter & {
  author?: string
  source?: string
  link?: string
  tags?: string[]
  uses?: string[]
}

function isValidHttpUrl(s: string): boolean {
  try {
    new URL(s)
    return true
  } catch {
    return false
  }
}

interface MetaEdit {
  name?: string
  description?: string
  author?: string
  source?: string
  link?: string
  tags?: string[]
}

/**
 * Editable frontmatter for the current SKILL.md draft. Field values are
 * derived by parsing the draft on every render; edits re-serialize the whole
 * doc back into the draft (the raw editor stays the source of truth).
 */
function MetadataPanel({
  text,
  routing,
  onChange,
}: {
  text: string
  routing: string[]
  onChange: (next: string) => void
}) {
  // cheap parse per render — yaml of a few frontmatter keys
  const parsed = parseSkillDoc(text)
  const fm = (parsed?.frontmatter ?? null) as EditorFm | null
  const lint = lintLocal(fm?.description)
  const link = fm?.link ?? ''
  const linkInvalid = link.trim().length > 0 && !isValidHttpUrl(link.trim())

  const setField = (edit: MetaEdit) => {
    if (!parsed) return
    // spread the parsed frontmatter first — extra passthrough keys survive
    const next: Record<string, unknown> = { ...parsed.frontmatter }
    if (edit.name !== undefined) next.name = edit.name
    if (edit.description !== undefined) next.description = edit.description
    // provenance keys: empty string means unset — omit the key entirely
    for (const key of ['author', 'source', 'link'] as const) {
      const v = edit[key]
      if (v === undefined) continue
      if (v.trim().length === 0) delete next[key]
      else next[key] = v
    }
    if (edit.tags !== undefined) {
      if (edit.tags.length === 0) delete next.tags
      else next.tags = edit.tags
    }
    onChange(
      serializeSkillDoc({ frontmatter: next as SkillFrontmatter, body: parsed.body }),
    )
  }

  return (
    <Card className="gap-3 rounded-lg py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            metadata
          </span>
          <span className="text-xs text-muted-foreground">
            routing: {routing.length > 0 ? routing.join(', ') : 'nowhere'}
          </span>
        </div>

        {!parsed && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <TriangleAlert size={13} className="shrink-0 text-amber-600" />
            Frontmatter unparsable. Fix the frontmatter block below.
          </p>
        )}

        <fieldset
          disabled={!parsed}
          className={cn('grid grid-cols-2 gap-x-4 gap-y-3', !parsed && 'opacity-60')}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="md-name">name</Label>
            <Input
              id="md-name"
              value={fm?.name ?? ''}
              placeholder="Skill name"
              onChange={(e) => setField({ name: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="md-author">author</Label>
            <Input
              id="md-author"
              value={fm?.author ?? ''}
              placeholder="unset"
              onChange={(e) => setField({ author: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="md-source">source</Label>
            <Select
              value={fm?.source === 'internal' || fm?.source === 'github' ? fm.source : 'unset'}
              onValueChange={(v) => setField({ source: v === 'unset' ? '' : v })}
            >
              <SelectTrigger id="md-source" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">unset</SelectItem>
                <SelectItem value="internal">internal</SelectItem>
                <SelectItem value="github">github</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="md-link">link</Label>
            <Input
              id="md-link"
              value={link}
              placeholder="https://…"
              onChange={(e) => setField({ link: e.target.value })}
            />
            {linkInvalid && (
              <p className="text-xs text-muted-foreground">link is not a valid URL</p>
            )}
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="md-tags">tags</Label>
            <TagInput
              id="md-tags"
              value={(fm?.tags ?? []).map((t) => normalizeTag(t)).filter((t): t is string => t !== null)}
              onChange={(tags) => setField({ tags })}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="md-desc">description</Label>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {(fm?.description ?? '').length} chars
                {!lint.ok && (
                  <span title={lint.message}>
                    <TriangleAlert size={11} className="text-amber-600" />
                  </span>
                )}
              </span>
            </div>
            <Textarea
              id="md-desc"
              className="min-h-20 resize-y"
              rows={4}
              value={fm?.description ?? ''}
              placeholder="Describe when an agent should use this skill"
              onChange={(e) => setField({ description: e.target.value })}
            />
          </div>
        </fieldset>
      </CardContent>
    </Card>
  )
}

/**
 * Derived workflow facts: which library skills this body calls (written to
 * `uses` on save, never hand-edited) and which skills call this one.
 */
function WorkflowPanel({
  uses,
  usedBy,
  unknownRefs,
  routing,
  names,
  routingOf,
}: {
  uses: string[]
  usedBy: string[]
  unknownRefs: string[]
  routing: string[]
  names: Map<string, string>
  routingOf: (slug: string) => string[]
}) {
  if (uses.length === 0 && usedBy.length === 0 && unknownRefs.length === 0) return null
  return (
    <Card className="gap-3 rounded-lg py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-widest text-muted-foreground">
            <Workflow size={12} />
            workflow
          </span>
          <span className="text-xs text-muted-foreground">
            derived from the body on save — type <span className="font-mono">/</span> to reference a skill
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <div className="flex flex-col gap-1.5">
            <Label>uses ({uses.length})</Label>
            {uses.length === 0 ? (
              <span className="text-sm text-muted-foreground">no library skills referenced</span>
            ) : (
              <ol className="flex flex-col gap-1">
                {uses.map((dep, i) => {
                  const missing = routing.filter((t) => !routingOf(dep).includes(t))
                  return (
                    <li key={dep} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="w-4 text-right text-[10px] tabular-nums text-muted-foreground">{i + 1}</span>
                      <Link to="/skill/$slug" params={{ slug: dep }} className="font-medium hover:underline">
                        {names.get(dep) ?? dep}
                      </Link>
                      <span className="font-mono text-[11px] text-muted-foreground">{dep}</span>
                      {missing.length > 0 && (
                        <span className="flex items-center gap-1 text-[11px] text-amber-700">
                          <TriangleAlert size={11} />
                          not routed to {missing.join(', ')}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
            {unknownRefs.length > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-amber-700">
                <TriangleAlert size={11} className="mt-0.5 shrink-0" />
                <span>
                  Skill({unknownRefs.join('), Skill(')}) {unknownRefs.length === 1 ? 'is' : 'are'} not in the library
                </span>
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>used by ({usedBy.length})</Label>
            {usedBy.length === 0 ? (
              <span className="text-sm text-muted-foreground">no workflow calls this skill</span>
            ) : (
              <ul className="flex flex-col gap-1">
                {usedBy.map((w) => (
                  <li key={w} className="flex items-center gap-2 text-sm">
                    <Workflow size={11} className="text-muted-foreground" />
                    <Link to="/skill/$slug" params={{ slug: w }} className="font-medium hover:underline">
                      {names.get(w) ?? w}
                    </Link>
                    <span className="font-mono text-[11px] text-muted-foreground">{w}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function AddFileModal({ slug, onClose }: { slug: string; onClose: () => void }) {
  const [path, setPath] = useState('')
  const qc = useQueryClient()
  const createM = useMutation({
    mutationFn: () => api.post<void>(`/api/skills/${slug}/file`, { path: path.trim(), content: '' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.skill(slug) })
      toast.success(`Created ${slug}/${path.trim()}`)
      onClose()
    },
  })
  const invalid =
    path.trim().length === 0 ||
    path.trim() === 'SKILL.md' ||
    path.startsWith('/') ||
    path.includes('..')

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>add support file</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid && !createM.isPending) createM.mutate()
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="nf-path">path (relative to the skill directory)</Label>
            <Input
              id="nf-path"
              autoFocus
              value={path}
              placeholder="reference/example.md"
              onChange={(e) => setPath(e.target.value)}
            />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Created empty. Type below and save. SKILL.md cannot be duplicated.
          </p>
          {createM.isError && <ErrorBanner message={errorMessage(createM.error)} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              cancel
            </Button>
            <Button type="submit" disabled={createM.isPending || invalid}>
              {createM.isPending ? 'creating…' : 'create file'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function SkillEditorPage() {
  const { slug } = useParams({ from: '/skill/$slug' })
  const navigate = useNavigate()
  const detailQ = useSkill(slug)
  const skillsQ = useSkills()
  const qc = useQueryClient()
  const library = skillsQ.data ?? []
  const names = new Map(library.map((s) => [s.slug, s.name]))
  const routingOf = (dep: string) => library.find((s) => s.slug === dep)?.routing ?? []
  // the extension must keep its identity across renders (a new one would
  // reconfigure CodeMirror on every keystroke and close the popup), so it
  // reads the live library through a ref
  const libraryRef = useRef(library)
  libraryRef.current = library
  const [completion] = useState(() =>
    skillCompletion(() =>
      libraryRef.current
        .filter((s) => s.slug !== slug)
        .map((s) => ({ slug: s.slug, name: s.name, description: s.description })),
    ),
  )

  const [selected, setSelected] = useState('SKILL.md')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [showAdd, setShowAdd] = useState(false)

  const isSkillMd = selected === 'SKILL.md'
  const fileQ = useSkillFile(slug, isSkillMd ? null : selected)

  const loaded: string | undefined = isSkillMd
    ? detailQ.data?.raw
    : fileQ.data?.content
  const draft = drafts[selected]
  const dirty = draft !== undefined && loaded !== undefined && draft !== loaded

  // unsaved-changes guard: blocks internal nav behind a confirm, and native
  // beforeunload for tab closes / external navigation — no effects needed
  useBlocker({
    shouldBlockFn: () =>
      dirty ? !window.confirm(`“${selected}” has unsaved changes. Discard and leave?`) : false,
    enableBeforeUnload: true,
  })

  const clearDraft = (path: string) =>
    setDrafts((d) => {
      if (!(path in d)) return d
      const next = { ...d }
      delete next[path]
      return next
    })

  const saveM = useMutation({
    mutationFn: () =>
      isSkillMd
        ? api.put<void>(`/api/skills/${slug}`, { text: draft! })
        : api.post<void>(`/api/skills/${slug}/file`, { path: selected, content: draft! }),
    onSuccess: () => {
      // keep the draft — "dirty" resolves itself when the refetched content
      // equals it; clearing early would flash the pre-save text
      void qc.invalidateQueries({ queryKey: qk.skill(slug) })
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.tags })
      toast.success(`Saved ${slug}/${selected}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const deleteFileM = useMutation({
    mutationFn: (path: string) =>
      api.del<void>(`/api/skills/${slug}/file?path=${encodeURIComponent(path)}`),
    onSuccess: (_r, path) => {
      void qc.invalidateQueries({ queryKey: qk.skill(slug) })
      clearDraft(path)
      if (selected === path) setSelected('SKILL.md')
      toast.success(`Deleted ${slug}/${path}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const deleteSkillM = useMutation({
    mutationFn: () => api.del<{ removed: string[] }>(`/api/skills/${slug}`),
    onSuccess: ({ removed }) => {
      // drop drafts before navigating so the unsaved-changes blocker stays quiet
      setDrafts({})
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.scan })
      void qc.invalidateQueries({ queryKey: qk.syncPlan })
      toast.success(
        removed.length > 0
          ? `Deleted ${slug} and removed ${removed.length} link${removed.length === 1 ? '' : 's'}`
          : `Deleted ${slug}`,
      )
      void navigate({ to: '/' })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (detailQ.isPending) return <Loading />
  if (detailQ.isError) {
    const notFound = errorMessage(detailQ.error).toLowerCase().includes('not found')
    return notFound ? (
      <EmptyState
        icon={FileText}
        title={`no skill named “${slug}”`}
        hint="It may have been deleted from the library."
      >
        <Button asChild variant="outline">
          <Link to="/">back to library</Link>
        </Button>
      </EmptyState>
    ) : (
      <ErrorBanner message={errorMessage(detailQ.error)} onRetry={() => void detailQ.refetch()} />
    )
  }

  const detail = detailQ.data
  const fm = detail.frontmatter
  const supportFiles = detail.files.filter((f) => f.path !== 'SKILL.md')
  const selectedSize = detail.files.find((f) => f.path === selected)?.size
  const supportLoading = !isSkillMd && fileQ.isPending
  const supportError = !isSkillMd && fileQ.isError ? errorMessage(fileQ.error) : null

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit text-muted-foreground hover:text-foreground"
          onClick={() => void navigate({ to: '/' })}
        >
          <ArrowLeft size={14} />
          back
        </Button>
        <PageHeader
          title={fm?.name ?? slug}
          sub={
            <>
              <span className="font-mono text-xs text-muted-foreground">{slug}</span>
              <span className="mx-2 text-muted-foreground">·</span>
              {detail.files.length} files · routed to{' '}
              {detail.routing.length > 0 ? detail.routing.join(', ') : 'no targets'}
            </>
          }
        >
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm" disabled={deleteSkillM.isPending}>
                <Trash2 size={12} />
                delete skill
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete "{fm?.name ?? slug}"?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes the skill from the library and unlinks it from every
                  harness{detail.routing.length > 0 ? ` (${detail.routing.join(', ')})` : ''}.
                  Existing .bak backups stay on disk, and the deletion is a git commit, so the
                  content stays recoverable from history.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={deleteSkillM.isPending}
                  onClick={() => deleteSkillM.mutate()}
                >
                  {deleteSkillM.isPending ? 'deleting…' : 'delete skill'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </PageHeader>
      </div>

      {/* ⌘S anywhere in the editor region — panel fields included */}
      <div
        className="flex flex-col gap-4"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            if (dirty && !saveM.isPending) saveM.mutate()
          }
        }}
      >
        {isSkillMd && (
          <MetadataPanel
            text={draft ?? detail.raw}
            routing={detail.routing}
            onChange={(next) => setDrafts((d) => ({ ...d, ['SKILL.md']: next }))}
          />
        )}
        {isSkillMd && (
          <WorkflowPanel
            uses={detail.uses}
            usedBy={detail.usedBy}
            unknownRefs={detail.unknownRefs}
            routing={detail.routing}
            names={names}
            routingOf={routingOf}
          />
        )}
        <div className="flex h-[62vh] min-h-[430px] rounded-lg border bg-card shadow-sm">
          {/* -------------------------------------------------- file list */}
          <div className="flex w-60 shrink-0 flex-col border-r">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
                files
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                title="add support file"
                aria-label="Add support file"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setShowAdd(true)}
              >
                <FilePlus2 size={13} />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto py-1">
              <button
                type="button"
                onClick={() => setSelected('SKILL.md')}
                className={`flex w-full items-center gap-2 rounded-sm py-1.5 pr-2 pl-2 text-left text-sm ${
                  isSkillMd
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <FileText size={12} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">SKILL.md</span>
                {drafts['SKILL.md'] !== undefined &&
                  drafts['SKILL.md'] !== detail.raw && (
                    <span className="h-[6px] w-[6px] shrink-0 rounded-full bg-amber-600" />
                  )}
              </button>
              {supportFiles.map((f) => {
                const active = selected === f.path
                const fileDirty = drafts[f.path] !== undefined
                return (
                  <div
                    key={f.path}
                    className={`group flex items-center pr-1 ${
                      active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(f.path)}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-sm py-1.5 pl-2 text-left text-sm ${
                        active ? 'font-medium' : 'hover:text-foreground'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate" title={f.path}>
                        {f.path}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {fmtBytes(f.size)}
                      </span>
                      {fileDirty && (
                        <span className="h-[6px] w-[6px] shrink-0 rounded-full bg-amber-600" />
                      )}
                    </button>
                    <ConfirmButton
                      danger
                      label={<Trash2 size={11} />}
                      confirmLabel="rm?"
                      title={`delete ${f.path}`}
                      className="mr-1 border-transparent bg-transparent opacity-0 group-hover:opacity-100"
                      disabled={deleteFileM.isPending}
                      onConfirm={() => deleteFileM.mutate(f.path)}
                    />
                  </div>
                )
              })}
            </div>
            <div className="border-t px-3 py-2">
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Save size={10} />
                ⌘S saves the open file
              </p>
            </div>
          </div>
  
          {/* ---------------------------------------------------- editor */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {slug}/{selected}
                </span>
                {dirty && <Badge variant="secondary">modified</Badge>}
                {selectedSize !== undefined && !dirty && (
                  <span className="text-xs text-muted-foreground">{fmtBytes(selectedSize)}</span>
                )}
              </div>
              <Button size="xs" disabled={!dirty || saveM.isPending} onClick={() => saveM.mutate()}>
                <Save size={12} />
                {saveM.isPending ? 'saving…' : 'save'}
              </Button>
            </div>
  
            {supportError ? (
              <div className="flex-1 p-4">
                <ErrorBanner message={supportError} onRetry={() => void fileQ.refetch()} />
              </div>
            ) : supportLoading ? (
              <Loading label="loading file…" />
            ) : (
              <div className="min-h-0 flex-1 overflow-hidden">
                <CodeMirror
                  className="skillcm h-full"
                  height="100%"
                  theme="light"
                  extensions={isSkillMd ? [markdown(), completion] : [markdown()]}
                  value={draft ?? loaded ?? ''}
                  basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true }}
                  onChange={(v) => setDrafts((d) => ({ ...d, [selected]: v }))}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {showAdd && <AddFileModal slug={slug} onClose={() => setShowAdd(false)} />}
    </div>
  )
}
