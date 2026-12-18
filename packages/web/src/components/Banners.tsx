import { RefreshCw, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

/** Destructive alert for API errors, with retry. */
export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="destructive">
      <TriangleAlert className="size-4" />
      <AlertDescription className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-words">{message}</span>
        {onRetry && (
          <Button variant="outline" size="xs" className="shrink-0" onClick={onRetry}>
            <RefreshCw className="size-3" />
            retry
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function Loading({ label = 'Reading your skills…' }: { label?: string }) {
  return (
    <div className="flex flex-col gap-2 p-6">
      <p className="text-sm text-muted-foreground">{label}</p>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  )
}
