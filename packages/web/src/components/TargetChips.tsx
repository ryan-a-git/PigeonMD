import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SyncAction, SyncResult, TargetScan } from '@pigeonmd/core'
import { Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '../api'
import { qk } from '../queries'
import { HarnessIcon } from './HarnessIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

const CHIP = 30

function describeAction(a: SyncAction): string {
  if (a.kind === 'link') return `synced → ${a.target}`
  if (a.kind === 'cutover') return `synced → ${a.target} (old copy kept as .bak)`
  return `removed from ${a.target}`
}

/**
 * One large toggle per enabled target — filled brand square with a check
 * badge = synced, muted chip = not. Clicking updates routing AND applies the
 * link/unlink on disk in the same request: the toggle IS the sync, there is
 * no second step.
 */
export function TargetChips({
  slug,
  routing,
  targets,
}: {
  slug: string
  routing: string[]
  targets: TargetScan[]
}) {
  const qc = useQueryClient()
  const routeM = useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => {
      const next = on ? routing.filter((k) => k !== key) : [...routing, key]
      return api.post<SyncResult>(`/api/skills/${slug}/routing`, { targets: next })
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: qk.skills })
      void qc.invalidateQueries({ queryKey: qk.scan })
      void qc.invalidateQueries({ queryKey: qk.syncPlan })
      toast.success(
        res.applied.length > 0
          ? res.applied.map(describeAction).join(' · ')
          : `${slug} routing updated`,
      )
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const enabled = targets.filter((t) => t.enabled)

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {enabled.map((t) => {
        const on = routing.includes(t.key)
        const busy = routeM.isPending && routeM.variables?.key === t.key
        return (
          <Tooltip key={t.key}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={on}
                aria-label={
                  on ? `${slug} is synced to ${t.key}, click to remove` : `sync ${slug} to ${t.key}`
                }
                disabled={routeM.isPending}
                onClick={() => routeM.mutate({ key: t.key, on })}
                className="relative rounded-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
              >
                <HarnessIcon harness={t.key} active={on} size={CHIP} />
                {on && (
                  <span className="absolute -right-1.5 -bottom-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white ring-2 ring-background">
                    <Check size={10} strokeWidth={4} />
                  </span>
                )}
                {busy && (
                  <span className="absolute inset-0 flex items-center justify-center rounded-md bg-background/60">
                    <Loader2 size={15} className="animate-spin" />
                  </span>
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <p className="font-medium">{t.key}</p>
              <p className="font-mono text-[10px] opacity-70">{t.path}</p>
              <p className="opacity-70">
                {on ? 'synced, click to remove' : 'not synced, click to sync now'}
              </p>
            </TooltipContent>
          </Tooltip>
        )
      })}
      {enabled.length === 0 && (
        <span className="text-xs text-muted-foreground">no targets</span>
      )}
    </span>
  )
}
