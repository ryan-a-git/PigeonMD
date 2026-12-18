import { useState } from 'react'
import { Folder } from 'lucide-react'
import { cn } from '../lib/utils'

/**
 * Project avatar — the favicon served by `GET /api/projects/icon?path=…`,
 * with a lucide Folder fallback. The `failed` flag is set purely by the
 * img onError event handler (no effects): a 404 or broken image swaps
 * the row to Folder for good.
 */
export function ProjectIcon({
  path,
  size = 20,
  className,
}: {
  path: string
  size?: number
  className?: string
}) {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <span
        aria-hidden="true"
        className={cn('flex shrink-0 items-center justify-center', className)}
        style={{ width: size, height: size }}
      >
        <Folder
          size={Math.max(12, Math.round(size * 0.75))}
          strokeWidth={1.75}
          className="text-muted-foreground"
        />
      </span>
    )
  }

  return (
    <img
      src={`/api/projects/icon?path=${encodeURIComponent(path)}`}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className={cn('shrink-0 rounded-sm border border-border object-cover', className)}
    />
  )
}
