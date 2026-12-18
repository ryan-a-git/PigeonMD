import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CommitResult } from '@pigeonmd/core'
import { GitBranch, GitCommitHorizontal, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { qk, useGitStatus } from '../queries'
import { fmtDateTime } from '../format'
import { ErrorBanner, Loading } from '../components/Banners'
import { PageHeader, SectionTitle } from '../components/PageHeader'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Switch } from '../components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

const rowCls =
  'flex items-baseline justify-between gap-4 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0'

const rowLabelCls =
  'shrink-0 text-xs font-medium uppercase tracking-widest text-muted-foreground'

export function BackupPage() {
  const gitQ = useGitStatus()
  const qc = useQueryClient()

  const [message, setMessage] = useState('')
  const [push, setPush] = useState(false)
  const [action, setAction] = useState<'connect' | 'restore' | null>(null)
  const [url, setUrl] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [backup, setBackup] = useState('')
  const git = gitQ.data
  const commitM = useMutation({
    mutationFn: () => api.post<CommitResult>('/api/git/commit', { message: message.trim(), push: !!git?.remote && push }),
    onSuccess: (res) => {
      pushM.reset()
      setMessage('')
      if (res.pushError) toast.error(res.pushError)
      else toast.success(res.message)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.gitStatus }),
  })
  const pushM = useMutation({
    mutationFn: () => api.post<void>('/api/git/push', {}),
    onSuccess: () => { toast.success('Pushed all local commits.') },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.gitStatus }),
  })
  const remoteM = useMutation({
    mutationFn: async () => {
      if (action === 'restore') {
        return api.post<{ backup: string }>('/api/git/restore', { url, confirm: confirmed })
      }
      await api.put('/api/git/remote', { url })
      return null
    },
    onSuccess: async (res) => {
      setAction(null)
      setPush(false)
      if (res) {
        setBackup(res.backup)
        setMessage('')
        await qc.invalidateQueries()
      } else {
        toast.success('Repository connected. No files were pushed.')
        await qc.invalidateQueries({ queryKey: qk.gitStatus })
      }
    },
  })
  const busy = commitM.isPending || pushM.isPending || remoteM.isPending
  function openDialog(mode: 'connect' | 'restore') {
    setUrl(git?.remote?.includes('github.com') ? git.remote : '')
    setConfirmed(false)
    pushM.reset()
    commitM.reset()
    remoteM.reset()
    setAction(mode)
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Backup"
        sub="Keep a private copy of your skills, instructions and settings on GitHub."
      >
        <Button variant="outline" disabled={busy || !git?.isRepo} onClick={() => openDialog('restore')}>
          Restore from GitHub
        </Button>
        <Button disabled={busy || !git?.isRepo} onClick={() => openDialog('connect')}>
          {git?.remote ? 'Change repository' : 'Connect GitHub'}
        </Button>
      </PageHeader>
      {backup && <p role="status" className="break-all text-sm">
        Library restored. Review Settings before syncing. Your previous library is saved at {backup}.
      </p>}
      <Dialog open={action !== null} onOpenChange={open => { if (!open && !busy) setAction(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action === 'restore' ? 'Restore from GitHub' : 'Connect a GitHub repository'}</DialogTitle>
            <DialogDescription>
              {action === 'restore'
                ? 'Use a trusted PigeonMD backup. The default branch will replace your library and Git history. PigeonMD keeps a local copy of your previous library. Existing agent links will point to the restored files.'
                : 'Use an existing private repository. For a first backup, start with an empty one. PigeonMD uses your local Git credentials.'}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={event => {
            event.preventDefault()
            if (!busy && url.trim() && (action !== 'restore' || confirmed)) remoteM.mutate()
          }}>
            <label className="grid gap-2 text-sm">GitHub repository URL
              <Input required value={url} disabled={busy} onChange={e => { setUrl(e.target.value); setConfirmed(false) }}
                placeholder="https://github.com/owner/repo.git" />
            </label>
            <p className="text-xs text-muted-foreground">Use HTTPS or git@github.com:owner/repo.git. Never paste a token.</p>
            {action === 'restore' ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />
                I trust this backup and want to replace my local library.
              </label>
            ) : git?.autoPush && <p className="text-sm">Automatic push is on. Future commits will go to this repository.</p>}
            {remoteM.isError && <ErrorBanner message={errorMessage(remoteM.error)} />}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setAction(null)}>Cancel</Button>
              <Button type="submit" variant={action === 'restore' ? 'destructive' : 'default'}
                disabled={busy || !url.trim() || (action === 'restore' && !confirmed)}>
                {action === 'restore' ? (busy ? 'Restoring…' : 'Restore library') : (busy ? 'Connecting…' : 'Connect repository')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {gitQ.isPending ? (
        <Loading label="Checking git…" />
      ) : gitQ.isError ? (
        <ErrorBanner message={errorMessage(gitQ.error)} onRetry={() => void gitQ.refetch()} />
      ) : (
        <>
          <section>
            <SectionTitle>repo status</SectionTitle>
            {!gitQ.data.isRepo ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-600/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-900">
                <TriangleAlert size={13} className="mt-0.5 shrink-0" />
                <span>
                  The skills directory is not a git repo, so changes are saved but never
                  committed. Run `git init` there to get history and backups.
                </span>
              </div>
            ) : (
              <Card className="gap-0 py-0">
                <CardHeader className="grid-cols-[1fr_auto] grid-rows-[auto] border-b py-4 [.border-b]:pb-4">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <GitBranch size={13} className="shrink-0" />
                    {gitQ.data.branch ?? '—'}
                  </CardTitle>
                  {gitQ.data.remote && (
                    <Button size="sm" className="justify-self-end" disabled={busy || !gitQ.data.recent.length}
                      onClick={() => pushM.mutate()}>
                      {pushM.isPending ? 'Pushing…' : 'Push commits'}
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="py-4">
                  <div className={rowCls}>
                    <span className={rowLabelCls}>remote</span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                          {gitQ.data.remote ?? 'no remote configured'}
                        </span>
                      </TooltipTrigger>
                      {gitQ.data.remote && (
                        <TooltipContent className="max-w-96">{gitQ.data.remote}</TooltipContent>
                      )}
                    </Tooltip>
                  </div>
                  <div className={rowCls}>
                    <span className={rowLabelCls}>uncommitted changes</span>
                    <span
                      className={`shrink-0 text-sm tabular-nums ${
                        gitQ.data.dirty > 0 ? 'font-medium text-amber-700' : 'text-green-700'
                      }`}
                    >
                      {gitQ.data.dirty > 0
                        ? `${gitQ.data.dirty} file${gitQ.data.dirty === 1 ? '' : 's'} changed`
                        : 'clean'}
                    </span>
                  </div>
                  <div className={rowCls}>
                    <span className={rowLabelCls}>Automatic push</span>
                    <span className="text-sm">{gitQ.data.autoPush ? (gitQ.data.remote ? 'On' : 'Waiting for a repository') : 'Off'} · Change in Settings</span>
                  </div>
                </CardContent>
              </Card>
            )}
          </section>

          {(gitQ.data.pushError || pushM.isError) && <ErrorBanner message={gitQ.data.pushError ?? errorMessage(pushM.error)} />}
          <section>
            <SectionTitle>manual snapshot</SectionTitle>
            <form
              className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (message.trim().length > 0 && !busy) commitM.mutate()
              }}
            >
              <Input
                className="min-w-52 flex-1"
                placeholder="Commit message: what changed?"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              {gitQ.data.remote && !gitQ.data.autoPush && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Switch checked={push} onCheckedChange={setPush} />
                  push after commit
                </label>
              )}
              <Button
                type="submit"
                disabled={busy || message.trim().length === 0 || !gitQ.data.isRepo}
              >
                <GitCommitHorizontal size={13} />
                {commitM.isPending ? 'Saving…' : gitQ.data.remote && (gitQ.data.autoPush || push) ? 'Commit and push' : 'Commit locally'}
              </Button>
            </form>
            {commitM.isError && (
              <div className="mt-2">
                <ErrorBanner message={errorMessage(commitM.error)} />
              </div>
            )}
          </section>

          <section>
            <SectionTitle right={<span className="text-xs text-muted-foreground">last {gitQ.data.recent.length}</span>}>
              recent commits
            </SectionTitle>
            {gitQ.data.recent.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                No commits yet.
              </p>
            ) : (
              <ul className="rounded-lg border px-3">
                {gitQ.data.recent.map((c) => (
                  <li
                    key={`${c.hash}-${c.date}`}
                    className="flex items-baseline gap-3 border-b py-2 last:border-b-0"
                  >
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{c.hash}</span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                          {c.subject}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-96">{c.subject}</TooltipContent>
                    </Tooltip>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {fmtDateTime(c.date)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
