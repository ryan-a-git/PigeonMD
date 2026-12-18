import { useState, type ReactNode } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { CircleCheck, FileWarning, Link2, Link2Off, Lock, Save } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { qk, useProjectInstructions } from '../queries'
import { ErrorBanner, Loading } from './Banners'
import { Badge } from './ui/badge'
import { Button } from './ui/button'

function FileEditor({
  title,
  path,
  value,
  onChange,
  dirty,
  onSave,
  saving,
  locked,
  placeholder,
}: {
  title: string
  path: string
  value: string
  onChange: (v: string) => void
  dirty: boolean
  onSave: () => void
  saving: boolean
  locked?: ReactNode
  placeholder?: string
}) {
  return (
    <div className="flex h-[60vh] min-h-[440px] flex-col rounded-lg border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-sm font-medium">{title}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground" title={path}>
            {path.replace(/^\/Users\/[^/]+/, '~')}
          </span>
          {dirty && <Badge variant="secondary">modified</Badge>}
        </div>
        <Button size="xs" disabled={!dirty || saving} onClick={onSave}>
          <Save size={12} />
          {saving ? 'saving…' : 'save'}
        </Button>
      </div>
      {locked}
      <div className="min-h-0 flex-1 overflow-hidden">
        <CodeMirror
          className="skillcm h-full"
          height="100%"
          theme="light"
          extensions={[markdown()]}
          value={value}
          placeholder={placeholder}
          basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true }}
          onChange={onChange}
        />
      </div>
    </div>
  )
}

/** AGENTS.md + CLAUDE.md editors for one project; CLAUDE.md is linked to AGENTS.md via `@AGENTS.md`. */
export function ProjectInstructionsEditor({ path }: { path: string }) {
  const q = useProjectInstructions(path)
  const qc = useQueryClient()
  const [drafts, setDrafts] = useState<{ agents?: string; claude?: string }>({})
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.projectInstructions(path) })

  const saveM = useMutation({
    mutationFn: (args: { file: 'AGENTS.md' | 'CLAUDE.md'; text: string }) =>
      api.put<void>('/api/instructions/project', { projectPath: path, file: args.file, text: args.text }),
    onSuccess: (_r, args) => {
      refresh()
      toast.success(`Saved ${args.file}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const linkM = useMutation({
    mutationFn: (base: 'AGENTS.md' | 'CLAUDE.md') =>
      api.post<{ backups: string[] }>('/api/instructions/project/link', { projectPath: path, base }),
    onSuccess: ({ backups }) => {
      setDrafts({})
      refresh()
      toast.success(
        backups.length > 0 ? `Linked CLAUDE.md → AGENTS.md (kept ${backups.length} .bak)` : 'Linked CLAUDE.md → AGENTS.md',
      )
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const info = q.data
  const linked = info?.status === 'linked'
  const agentsLoaded = info?.agents ?? ''
  const claudeLoaded = linked ? (info?.claudeTail ?? '') : (info?.claude ?? '')
  const agentsText = drafts.agents ?? agentsLoaded
  const claudeText = drafts.claude ?? claudeLoaded
  const agentsDirty = drafts.agents !== undefined && drafts.agents !== agentsLoaded
  const claudeDirty = drafts.claude !== undefined && drafts.claude !== claudeLoaded

  useBlocker({
    shouldBlockFn: () =>
      agentsDirty || claudeDirty ? !window.confirm('Unsaved instruction changes. Discard and leave?') : false,
    enableBeforeUnload: true,
  })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorBanner message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
  if (!info) return null

  const banner = (() => {
    switch (info.status) {
      case 'linked':
        return (
          <div className="flex items-center gap-2 rounded-lg border border-green-600/40 bg-green-500/10 px-4 py-2.5 text-sm text-green-800">
            <CircleCheck size={14} className="shrink-0" />
            CLAUDE.md imports AGENTS.md. Shared rules live in AGENTS.md; Claude-only additions go in the tail.
          </div>
        )
      case 'unlinked':
        return (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-600/50 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-900">
            <Link2Off size={14} className="shrink-0" />
            <span className="flex-1">
              Both files exist but CLAUDE.md does not import AGENTS.md. Pick which one is the shared truth.
            </span>
            <Button size="xs" variant="outline" disabled={linkM.isPending} onClick={() => linkM.mutate('AGENTS.md')} title="CLAUDE.md's extra lines become the Claude-only tail">
              <Link2 size={11} />
              link, AGENTS.md is base
            </Button>
            <Button size="xs" variant="outline" disabled={linkM.isPending} onClick={() => linkM.mutate('CLAUDE.md')} title="CLAUDE.md's content moves into AGENTS.md">
              <Link2 size={11} />
              link, CLAUDE.md is base
            </Button>
          </div>
        )
      case 'missing-claude':
        return (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5 text-sm text-muted-foreground">
            <FileWarning size={14} className="shrink-0" />
            <span className="flex-1">No CLAUDE.md. Create one that imports AGENTS.md.</span>
            <Button size="xs" variant="outline" disabled={linkM.isPending} onClick={() => linkM.mutate('AGENTS.md')}>
              <Link2 size={11} />
              create linked CLAUDE.md
            </Button>
          </div>
        )
      case 'missing-agents':
        return (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-2.5 text-sm text-muted-foreground">
            <FileWarning size={14} className="shrink-0" />
            <span className="flex-1">Only CLAUDE.md exists. Move it to AGENTS.md so every harness reads it, and link.</span>
            <Button size="xs" variant="outline" disabled={linkM.isPending} onClick={() => linkM.mutate('AGENTS.md')}>
              <Link2 size={11} />
              move to AGENTS.md + link
            </Button>
          </div>
        )
      case 'missing-both':
        return (
          <div className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-2.5 text-sm text-muted-foreground">
            <FileWarning size={14} className="shrink-0" />
            No instructions files. Write AGENTS.md and save; then create the linked CLAUDE.md.
          </div>
        )
    }
  })()

  return (
    <div
      className="flex flex-col gap-4"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (saveM.isPending) return
          if (agentsDirty) saveM.mutate({ file: 'AGENTS.md', text: agentsText })
          else if (claudeDirty) saveM.mutate({ file: 'CLAUDE.md', text: claudeText })
        }
      }}
    >
      {banner}
      <div className="grid grid-cols-2 gap-4">
        <FileEditor
          title="AGENTS.md"
          path={`${info.path}/AGENTS.md`}
          value={agentsText}
          onChange={(v) => setDrafts((d) => ({ ...d, agents: v }))}
          dirty={agentsDirty}
          saving={saveM.isPending}
          onSave={() => saveM.mutate({ file: 'AGENTS.md', text: agentsText })}
          placeholder="# Project instructions — read by codex, zcode, opencode, and (via import) Claude"
        />
        <FileEditor
          title="CLAUDE.md"
          path={`${info.path}/CLAUDE.md`}
          value={claudeText}
          onChange={(v) => setDrafts((d) => ({ ...d, claude: v }))}
          dirty={claudeDirty}
          saving={saveM.isPending}
          onSave={() => saveM.mutate({ file: 'CLAUDE.md', text: claudeText })}
          placeholder={linked ? 'Claude-only additions (optional)' : undefined}
          locked={
            linked ? (
              <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-1.5 font-mono text-xs text-muted-foreground">
                <Lock size={11} />
                @AGENTS.md
                <span className="font-sans text-[11px]">— import line kept on save; edit the tail below</span>
              </div>
            ) : undefined
          }
        />
      </div>
    </div>
  )
}
