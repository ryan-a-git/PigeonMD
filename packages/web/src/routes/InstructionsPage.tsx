import { useState } from 'react'
import { Link, useBlocker } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import type { CompileResult, OutputInfo, OutputStatus, UserInstructions } from '@pigeonmd/core'
import { Download, Plus, RefreshCw, Save, ScrollText, TriangleAlert, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
// deep import — pure text helpers (no fs), safe for the browser
import {
  compileFor,
  decomposeSource,
  extraLines,
  nextPanelKey,
  panelToken,
  parseInstructions,
  recomposeSource,
  tokensIn,
  type EditorView,
  type HarnessPanel,
} from '../../../core/src/instructions-text.ts'
import { api, errorMessage } from '../api'
import { qk, useScan, useUserInstructions } from '../queries'
import { cn } from '../lib/utils'
import { ConfirmButton } from '../components/ConfirmButton'
import { ErrorBanner, Loading } from '../components/Banners'
import { HarnessIcon, harnessColor } from '../components/HarnessIcon'
import { PageHeader, SectionTitle } from '../components/PageHeader'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

const STARTER = `# Instructions

Shared rules every harness gets go here.
`

// -------------------------------------------------------------- statuses

const STATUS_LABEL: Record<OutputStatus, { label: string; tone: 'ok' | 'warn' | 'danger' | 'dim'; hint: string }> = {
  synced: { label: 'synced', tone: 'ok', hint: 'File matches the current compile.' },
  pending: { label: 'pending', tone: 'warn', hint: 'Source changed since the last compile — save or compile to update.' },
  drifted: { label: 'drifted', tone: 'danger', hint: 'File was edited by hand since PigeonMD wrote it. Pull those edits into the source, or overwrite.' },
  unmanaged: { label: 'unmanaged', tone: 'danger', hint: 'A file exists that PigeonMD did not write. Adopt it into the source, or overwrite it.' },
  missing: { label: 'missing', tone: 'warn', hint: 'No file yet — compile creates it.' },
  empty: { label: 'nothing applies', tone: 'dim', hint: 'The source compiles to nothing for this harness, so no file is written.' },
}

function StatusBadge({ status }: { status: OutputStatus }) {
  const s = STATUS_LABEL[status]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn(
            'cursor-help',
            s.tone === 'ok' && 'border-green-600/40 text-green-700',
            s.tone === 'warn' && 'border-amber-600/40 text-amber-700',
            s.tone === 'danger' && 'border-destructive/40 text-destructive',
            s.tone === 'dim' && 'border-dashed text-muted-foreground',
          )}
        >
          {s.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{s.hint}</TooltipContent>
    </Tooltip>
  )
}

function describeCompile(res: CompileResult): string {
  const parts: string[] = []
  if (res.written.length > 0) parts.push(`wrote ${res.written.map((w) => w.target).join(', ')}`)
  if (res.skipped.length > 0) parts.push(`skipped ${res.skipped.map((s) => s.target).join(', ')}`)
  return parts.length > 0 ? parts.join(' · ') : 'every harness file already up to date'
}

// -------------------------------------------------------------- user tab

function OutputRow({
  o,
  onAdopt,
  onPull,
}: {
  o: OutputInfo
  onAdopt: () => void
  onPull: (lines: string[]) => void
}) {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.userInstructions })
  const compileM = useMutation({
    mutationFn: () => api.post<CompileResult>('/api/instructions/user/compile'),
    onSuccess: (res) => {
      refresh()
      toast.success(describeCompile(res))
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const overwriteM = useMutation({
    mutationFn: () => api.post<{ path: string; backup: string | null }>('/api/instructions/user/overwrite', { target: o.target }),
    onSuccess: ({ backup }) => {
      refresh()
      toast.success(backup ? `Overwrote ${o.target} (old copy kept as .bak)` : `Overwrote ${o.target}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const extra = o.current !== null ? extraLines(o.current, o.compiled) : []
  const busy = compileM.isPending || overwriteM.isPending

  return (
    <li className="flex flex-col gap-1.5 border-b px-3 py-2 last:border-b-0">
      <div className="flex items-center gap-2.5">
        <HarnessIcon harness={o.target} size={16} />
        <span className="text-sm font-medium">{o.target}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title={o.path}>
          {o.path.replace(/^\/Users\/[^/]+/, '~')}
        </span>
        <StatusBadge status={o.status} />
        <span className="flex shrink-0 items-center gap-1">
          {(o.status === 'pending' || o.status === 'missing') && (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => compileM.mutate()}>
              <RefreshCw size={11} />
              compile
            </Button>
          )}
          {o.status === 'unmanaged' && (
            <Button size="xs" variant="outline" disabled={busy} onClick={onAdopt} title="fold this file into the source as a draft">
              <Download size={11} />
              adopt
            </Button>
          )}
          {o.status === 'drifted' && (
            <Button size="xs" variant="outline" disabled={busy || extra.length === 0} onClick={() => onPull(extra)} title="append the hand-written lines to the source as an only: block">
              <Download size={11} />
              pull into source
            </Button>
          )}
          {(o.status === 'drifted' || o.status === 'unmanaged') && (
            <ConfirmButton
              danger
              label={
                <>
                  <Upload size={11} />
                  overwrite
                </>
              }
              confirmLabel="overwrite file?"
              disabled={busy}
              onConfirm={() => overwriteM.mutate()}
            />
          )}
        </span>
      </div>
      {extra.length > 0 && (o.status === 'drifted' || o.status === 'unmanaged') && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {extra.length} line{extra.length === 1 ? '' : 's'} in the file not in the source
          </summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">
            {extra.join('\n')}
          </pre>
        </details>
      )}
    </li>
  )
}

/** One harness's custom block: tinted header in the brand colour, its own editor. */
function HarnessPanelCard({
  panel,
  placed,
  onChange,
  onRemove,
  onPlace,
}: {
  panel: HarnessPanel
  placed: boolean
  onChange: (body: string) => void
  onRemove: () => void
  onPlace: () => void
}) {
  const color = harnessColor(panel.targets[0] ?? '')
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border bg-card shadow-sm" style={{ borderColor: `${color}66` }}>
      <div className="flex items-center gap-2.5 px-3 py-2" style={{ backgroundColor: `${color}26` }}>
        <span className="flex -space-x-1.5">
          {panel.targets.map((t) => (
            <span key={t} className="rounded-full bg-background p-0.5 ring-1 ring-background">
              <HarnessIcon harness={t} size={18} active />
            </span>
          ))}
        </span>
        <span className="text-sm font-semibold" style={{ color }}>
          {panel.targets.join(' + ')} only
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title="this line in the main editor is where the block lands">
          {panelToken(panel.key)}
        </span>
        {!placed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="xs" variant="outline" onClick={onPlace} className="bg-background/70">
                not placed — append token
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              The token line is missing from the main editor, so this block is appended at the end on save. Click to
              add the token back where you can move it.
            </TooltipContent>
          </Tooltip>
        )}
        <ConfirmButton
          danger
          label={<X size={11} />}
          confirmLabel="remove block?"
          title={`remove the ${panel.targets.join(', ')} block`}
          className="border-transparent bg-transparent"
          onConfirm={onRemove}
        />
      </div>
      <div className="h-44">
        <CodeMirror
          className="skillcm h-full"
          height="100%"
          theme="light"
          extensions={[markdown()]}
          value={panel.body}
          placeholder={`Rules only ${panel.targets.join(' and ')} should see…`}
          basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
          onChange={onChange}
        />
      </div>
    </div>
  )
}

function UserTab({ info }: { info: UserInstructions }) {
  const qc = useQueryClient()
  const scanQ = useScan()
  const known = new Set((scanQ.data?.targets ?? []).map((t) => t.key))
  const managed = info.outputs.map((o) => o.target)

  // the draft is the editor view (main text + panels); the source on disk is
  // its recomposition. null = untouched, derived fresh from info.source
  const [draft, setDraft] = useState<EditorView | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const loaded = info.source ?? ''
  const view = draft ?? decomposeSource(loaded, known)
  const text = recomposeSource(view)
  const dirty = draft !== null && text !== (loaded.length > 0 ? recomposeSource(decomposeSource(loaded, known)) : '')
  const edit = (fn: (v: EditorView) => EditorView) => setDraft(fn(view))

  useBlocker({
    shouldBlockFn: () => (dirty ? !window.confirm('user.md has unsaved changes. Discard and leave?') : false),
    enableBeforeUnload: true,
  })

  const saveM = useMutation({
    mutationFn: () => api.put<CompileResult>('/api/instructions/user', { text }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: qk.userInstructions })
      toast.success(`Saved user.md · ${describeCompile(res)}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const adoptM = useMutation({
    mutationFn: (target: string) => api.post<{ proposed: string }>('/api/instructions/user/adopt', { base: target }),
    onSuccess: ({ proposed }, target) => {
      setDraft(decomposeSource(proposed, known))
      toast.success(`Folded ${target}'s file into the draft — review, then save`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  // live compile: lints + per-harness preview from the current draft
  const { blocks, lints } = parseInstructions(text, known)
  const previewTarget = preview !== null && managed.includes(preview) ? preview : (managed[0] ?? null)
  const compiled = previewTarget !== null ? compileFor(blocks, previewTarget) : ''
  const tokens = new Set(tokensIn(view.main))

  const addPanel = (target: string) =>
    edit((v) => {
      const key = nextPanelKey([target], v.panels)
      const main = v.main.trimEnd().length > 0 ? `${v.main.trimEnd()}\n\n${panelToken(key)}\n` : `${panelToken(key)}\n`
      return { main, panels: [...v.panels, { key, targets: [target], body: '' }] }
    })
  const removePanel = (key: string) =>
    edit((v) => ({
      main: v.main
        .split('\n')
        .filter((l) => !l.includes(panelToken(key)))
        .join('\n'),
      panels: v.panels.filter((p) => p.key !== key),
    }))
  const placePanel = (key: string) =>
    edit((v) => ({ ...v, main: `${v.main.trimEnd()}\n\n${panelToken(key)}\n` }))
  const pull = (target: string, lines: string[]) =>
    edit((v) => {
      const key = nextPanelKey([target], v.panels)
      return {
        main: `${v.main.trimEnd()}\n\n${panelToken(key)}\n`,
        panels: [...v.panels, { key, targets: [target], body: lines.join('\n') }],
      }
    })

  const withoutPanel = managed.filter((t) => !view.panels.some((p) => p.targets.length === 1 && p.targets[0] === t))

  return (
    <div
      className="flex flex-col gap-4"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (dirty && !saveM.isPending) saveM.mutate()
        }
      }}
    >
      {info.source === null && draft === null && (
        <div className="flex items-start gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
          <ScrollText size={14} className="mt-0.5 shrink-0" />
          <span className="flex-1">
            No <span className="font-mono">instructions/user.md</span> yet. Start from a template, or adopt an existing
            harness file below to make it the base.
          </span>
          <Button size="xs" variant="outline" onClick={() => setDraft(decomposeSource(STARTER, known))}>
            start from template
          </Button>
        </div>
      )}

      <div className="grid min-h-[520px] grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* ------------------------------------------------------ editor */}
        <div className="flex h-[64vh] min-h-[480px] flex-col rounded-lg border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="truncate font-mono text-xs text-muted-foreground">{info.sourcePath.replace(/^\/Users\/[^/]+/, '~')}</span>
              {dirty && <Badge variant="secondary">modified</Badge>}
              {lints.length > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex cursor-help items-center gap-1 text-xs text-amber-700">
                      <TriangleAlert size={12} />
                      {lints.length} lint{lints.length === 1 ? '' : 's'}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-80">
                    <ul className="list-disc pl-3">
                      {lints.map((l, i) => (
                        <li key={i}>
                          line {l.line}: {l.message}
                        </li>
                      ))}
                    </ul>
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <Button size="xs" disabled={!dirty || saveM.isPending} onClick={() => saveM.mutate()}>
              <Save size={12} />
              {saveM.isPending ? 'saving…' : 'save + compile'}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <CodeMirror
              className="skillcm h-full"
              height="100%"
              theme="light"
              extensions={[markdown()]}
              value={view.main}
              basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true }}
              onChange={(main) => edit((v) => ({ ...v, main }))}
            />
          </div>
          <div className="border-t px-3 py-2 text-xs text-muted-foreground">
            Shared rules every harness reads. Harness-only blocks live in the panels below and sit here as a{' '}
            <span className="font-mono">{'<!-- claude instructions here -->'}</span> line you can move or copy. ⌘S
            saves and compiles.
          </div>
        </div>

        {/* ----------------------------------------------------- preview */}
        <div className="flex h-[64vh] min-h-[480px] flex-col rounded-lg border bg-card shadow-sm">
          <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
            <span className="mr-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">
              preview
            </span>
            {managed.map((t) => (
              <Button
                key={t}
                size="xs"
                variant={previewTarget === t ? 'secondary' : 'ghost'}
                aria-pressed={previewTarget === t}
                className={previewTarget === t ? '' : 'text-muted-foreground'}
                onClick={() => setPreview(t)}
              >
                <HarnessIcon harness={t} size={13} />
                {t}
              </Button>
            ))}
            {managed.length === 0 && (
              <span className="text-xs text-muted-foreground">
                no harness has an instructions path —{' '}
                <Link to="/settings" className="underline">
                  set one in settings
                </Link>
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {previewTarget === null ? null : compiled.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                Nothing applies to {previewTarget} — no file will be written.
              </p>
            ) : (
              <pre className="p-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-foreground">
                {compiled}
              </pre>
            )}
          </div>
          <div className="border-t px-3 py-1.5 text-xs text-muted-foreground">
            exactly what {previewTarget ?? 'the harness'} reads, from the current draft
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------- harness panels */}
      <section>
        <SectionTitle right={<span className="text-xs text-muted-foreground">{view.panels.length}</span>}>
          harness-specific instructions
        </SectionTitle>
        <div className="flex flex-col gap-3">
          {view.panels.map((p) => (
            <HarnessPanelCard
              key={p.key}
              panel={p}
              placed={tokens.has(p.key)}
              onChange={(body) => edit((v) => ({ ...v, panels: v.panels.map((x) => (x.key === p.key ? { ...x, body } : x)) }))}
              onRemove={() => removePanel(p.key)}
              onPlace={() => placePanel(p.key)}
            />
          ))}
          {withoutPanel.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
              <Plus size={13} className="shrink-0" />
              add custom instructions for
              {withoutPanel.map((t) => (
                <Button key={t} size="xs" variant="outline" onClick={() => addPanel(t)}>
                  <HarnessIcon harness={t} size={13} />
                  {t}
                </Button>
              ))}
            </div>
          )}
          {view.panels.length === 0 && withoutPanel.length === 0 && (
            <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
              No harness has an instructions path. Add one per target in settings.
            </p>
          )}
        </div>
      </section>

      <section>
        <SectionTitle right={<span className="text-xs text-muted-foreground">{info.outputs.length}</span>}>
          compiled files
        </SectionTitle>
        {info.outputs.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
            No enabled harness has an instructions path. Add one per target in settings.
          </p>
        ) : (
          <ul className="rounded-lg border">
            {info.outputs.map((o) => (
              <OutputRow
                key={o.target}
                o={o}
                onAdopt={() => adoptM.mutate(o.target)}
                onPull={(lines) => pull(o.target, lines)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

// ------------------------------------------------------------------ page

export function InstructionsPage() {
  const userQ = useUserInstructions()
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Global AGENTS.md"
        sub="One source, compiled into every harness's user-level instructions file. Project files are edited on each project's page."
      />
      {userQ.isPending ? (
        <Loading />
      ) : userQ.isError ? (
        <ErrorBanner message={errorMessage(userQ.error)} onRetry={() => void userQ.refetch()} />
      ) : (
        <UserTab info={userQ.data} />
      )}
    </div>
  )
}
