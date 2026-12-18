import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Manifest, TargetMode } from '@pigeonmd/core'
import { Plug, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { useSettings } from '../queries'
import { ErrorBanner, Loading } from '../components/Banners'
import { PageHeader, SectionTitle } from '../components/PageHeader'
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
import { Switch } from '../components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table'
import { Textarea } from '../components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

const KEY_RE = /^[a-z][a-z0-9-]*$/

function AddTargetModal({
  suggestions,
  onAdd,
  onClose,
}: {
  suggestions: { key: string; path: string; mode?: TargetMode }[]
  onAdd: (key: string, path: string, mode?: TargetMode) => void
  onClose: () => void
}) {
  const [key, setKey] = useState('')
  const [path, setPath] = useState('')
  // set by a suggestion (t3code → copy); a hand-typed target is a plain symlink dir
  const [mode, setMode] = useState<TargetMode | undefined>(undefined)
  const valid = KEY_RE.test(key) && path.trim().length > 0

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>add target</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            onAdd(key.trim(), path.trim(), mode)
            onClose()
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="nt-key">key (lowercase letters, digits, dashes)</Label>
            <Input
              id="nt-key"
              autoFocus
              value={key}
              placeholder="zcode"
              onChange={(e) => setKey(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="nt-path">skills directory</Label>
            <Input
              id="nt-path"
              value={path}
              placeholder="~/.zcode/skills"
              onChange={(e) => setPath(e.target.value)}
            />
          </div>
          {suggestions.length > 0 && (
            <div>
              <Label className="mb-1.5">detected on this machine</Label>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <Button
                    key={s.key}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setKey(s.key)
                      setPath(s.path)
                      setMode(s.mode)
                    }}
                  >
                    <Plus size={11} />
                    {s.key}
                    <span className="text-muted-foreground">{s.path}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              cancel
            </Button>
            <Button type="submit" disabled={!valid}>
              add target
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function SettingsPage() {
  const settingsQ = useSettings()
  const qc = useQueryClient()

  const [draft, setDraft] = useState<Manifest | null>(null)
  const [showAddTarget, setShowAddTarget] = useState(false)

  const saveM = useMutation({
    mutationFn: (manifest: Manifest) => api.put<void>('/api/settings', manifest),
    onSuccess: () => {
      // the manifest drives scan / routing / discovery — refresh everything
      void qc.invalidateQueries()
      setDraft(null)
      toast.success('Manifest saved')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (settingsQ.isPending) return <Loading />
  if (settingsQ.isError) {
    return <ErrorBanner message={errorMessage(settingsQ.error)} onRetry={() => void settingsQ.refetch()} />
  }

  const base = settingsQ.data.manifest
  const m = draft ?? base
  const dirty = draft !== null

  const update = (fn: (cur: Manifest) => Manifest) => setDraft(fn(m))

  const removeTarget = (key: string) =>
    update((cur) => {
      const targets = { ...cur.targets }
      delete targets[key]
      const routing = Object.fromEntries(
        Object.entries(cur.routing).map(([slug, ts]) => [slug, ts.filter((t) => t !== key)]),
      )
      return { ...cur, targets, routing }
    })

  const devRootsClean = m.defaults.dev_roots.filter((r) => r.trim().length > 0)

  const buildSaveBody = (): Manifest => ({
    ...m,
    defaults: { ...m.defaults, dev_roots: devRootsClean },
  })

  const targets = Object.entries(m.targets)
  const aliases = Object.entries(m.aliases)
  const suggestions = settingsQ.data.discoveredTargets.filter((d) => !(d.key in m.targets))

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Settings"
        sub={
          <>
            The manifest is the single source of truth for targets, aliases and defaults.
            {dirty && <span className="ml-2 font-medium text-amber-700">· unsaved changes</span>}
          </>
        }
      >
        {dirty && (
          <Button variant="outline" onClick={() => setDraft(null)}>
            <RotateCcw size={12} />
            reset
          </Button>
        )}
        <Button
          disabled={!dirty || saveM.isPending || devRootsClean.length === 0}
          onClick={() => saveM.mutate(buildSaveBody())}
        >
          <Save size={13} />
          {saveM.isPending ? 'saving…' : 'save manifest'}
        </Button>
      </PageHeader>

      {saveM.isError && <ErrorBanner message={errorMessage(saveM.error)} />}

      <section>
        <SectionTitle
          right={
            <Button variant="outline" size="xs" onClick={() => setShowAddTarget(true)}>
              <Plus size={11} />
              add target
            </Button>
          }
        >
          targets
        </SectionTitle>
        {targets.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No targets. Add one to start routing skills.
          </p>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-32">key</TableHead>
                  <TableHead>skills dir</TableHead>
                  <TableHead className="w-64" title="user-level instructions file compiled from instructions/user.md">
                    instructions file
                  </TableHead>
                  <TableHead className="w-20">enabled</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map(([key, def]) => (
                  <TableRow key={key}>
                    <TableCell className="pr-4">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <Plug size={12} className="text-muted-foreground" />
                        {key}
                      </span>
                    </TableCell>
                    <TableCell className="pr-4 font-mono text-xs text-muted-foreground">
                      {def.path}
                    </TableCell>
                    <TableCell className="pr-4">
                      <Input
                        className="h-7 font-mono text-xs"
                        placeholder="not managed"
                        value={def.instructions ?? ''}
                        onChange={(e) =>
                          update((cur) => {
                            const next = { ...def }
                            const v = e.target.value
                            if (v.trim().length === 0) delete next.instructions
                            else next.instructions = v
                            return { ...cur, targets: { ...cur.targets, [key]: next } }
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="pr-4">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                        <Switch
                          checked={def.enabled}
                          onCheckedChange={() =>
                            update((cur) => ({
                              ...cur,
                              targets: {
                                ...cur.targets,
                                [key]: { ...def, enabled: !def.enabled },
                              },
                            }))
                          }
                        />
                        {def.enabled ? 'on' : 'off'}
                      </label>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        title={`remove ${key} (unroutes it everywhere)`}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => removeTarget(key)}
                      >
                        <X size={13} />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {suggestions.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Untracked harness dirs found: {suggestions.map((s) => s.key).join(', ')}. Add a target
            to manage them.
          </p>
        )}
      </section>

      <AliasesEditor aliases={aliases} onChange={(next) => update((cur) => ({ ...cur, aliases: next }))} />

      <section>
        <SectionTitle>defaults</SectionTitle>
        <div className="grid gap-x-8 gap-y-4 rounded-lg border p-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="d-newskills" className="mb-1.5">
              route new skills to
            </Label>
            <Select
              value={m.defaults.new_skills}
              onValueChange={(v) =>
                update((cur) => ({
                  ...cur,
                  defaults: { ...cur.defaults, new_skills: v as 'all' | 'none' },
                }))
              }
            >
              <SelectTrigger id="d-newskills" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">all enabled targets</SelectItem>
                <SelectItem value="none">no targets (route manually)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="d-retention" className="mb-1.5">
              backup retention (days, 0 = keep forever)
            </Label>
            <Input
              id="d-retention"
              type="number"
              min={0}
              value={m.defaults.backup_retention_days}
              onChange={(e) =>
                update((cur) => ({
                  ...cur,
                  defaults: {
                    ...cur.defaults,
                    backup_retention_days: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                  },
                }))
              }
            />
          </div>
          <div className="flex items-center gap-2.5 pt-1">
            <Switch
              id="d-autopush"
              checked={m.defaults.auto_push}
              onCheckedChange={(checked) =>
                update((cur) => ({
                  ...cur,
                  defaults: { ...cur.defaults, auto_push: checked },
                }))
              }
            />
            <Label htmlFor="d-autopush" className="cursor-pointer text-muted-foreground">
              Push to remote after every commit
            </Label>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="d-roots" className="mb-1.5">
              dev roots: one path per line (project discovery starts here)
            </Label>
            <Textarea
              id="d-roots"
              className="min-h-24 resize-y font-mono text-xs"
              value={m.defaults.dev_roots.join('\n')}
              onChange={(e) =>
                update((cur) => ({
                  ...cur,
                  defaults: { ...cur.defaults, dev_roots: e.target.value.split('\n') },
                }))
              }
            />
          </div>
        </div>
      </section>

      {showAddTarget && (
        <AddTargetModal
          suggestions={suggestions}
          onClose={() => setShowAddTarget(false)}
          onAdd={(key, path, mode) =>
            update((cur) => ({
              ...cur,
              targets: { ...cur.targets, [key]: { path, enabled: true, mode: mode ?? 'symlink' } },
            }))
          }
        />
      )}
    </div>
  )
}

function AliasesEditor({
  aliases,
  onChange,
}: {
  aliases: [string, string][]
  onChange: (next: Record<string, string>) => void
}) {
  const [alias, setAlias] = useState('')
  const [canonical, setCanonical] = useState('')
  const valid = alias.trim().length > 0 && canonical.trim().length > 0

  return (
    <section>
      <SectionTitle right={<span className="text-xs text-muted-foreground">{aliases.length}</span>}>
        aliases: dir name → canonical slug
      </SectionTitle>
      <div className="rounded-lg border px-3">
        {aliases.length === 0 && (
          <p className="py-4 text-center text-sm text-muted-foreground">
            No aliases yet. Promoting a skill under an old directory name records one here.
          </p>
        )}
        {aliases.map(([a, c]) => (
          <div
            key={a}
            className="flex items-center gap-2 border-b py-2 last:border-b-0"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="w-44 shrink-0 truncate font-mono text-sm text-muted-foreground">
                  {a}
                </span>
              </TooltipTrigger>
              <TooltipContent>{a}</TooltipContent>
            </Tooltip>
            <span className="shrink-0 text-muted-foreground">→</span>
            <Input
              className="h-8 flex-1 py-0.5 font-mono text-xs"
              value={c}
              onChange={(e) => onChange({ ...Object.fromEntries(aliases), [a]: e.target.value })}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              title={`remove alias ${a}`}
              className="shrink-0 text-muted-foreground hover:text-destructive"
              onClick={() => {
                const next = Object.fromEntries(aliases)
                delete next[a]
                onChange(next)
              }}
            >
              <Trash2 size={12} />
            </Button>
          </div>
        ))}
        <form
          className="flex items-center gap-2 border-t py-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            onChange({ ...Object.fromEntries(aliases), [alias.trim()]: canonical.trim() })
            setAlias('')
            setCanonical('')
          }}
        >
          <Input
            className="h-8 w-44 shrink-0 py-0.5 font-mono text-xs"
            placeholder="dir-name"
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
          />
          <span className="shrink-0 text-muted-foreground">→</span>
          <Input
            className="h-8 flex-1 py-0.5 font-mono text-xs"
            placeholder="canonical-slug"
            value={canonical}
            onChange={(e) => setCanonical(e.target.value)}
          />
          <Button type="submit" variant="outline" size="xs" className="shrink-0" disabled={!valid}>
            <Plus size={11} />
            add
          </Button>
        </form>
      </div>
    </section>
  )
}
