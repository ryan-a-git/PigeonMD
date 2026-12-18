import type { ReactNode } from 'react'

export function PageHeader({
  title,
  sub,
  children,
}: {
  title: ReactNode
  sub?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b pb-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold leading-none tracking-tight text-foreground">
          {title}
        </h1>
        {sub && <div className="mt-2 text-sm leading-relaxed text-muted-foreground">{sub}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

/** Uppercase section label with a hairline rule running to the right edge. */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <h2 className="shrink-0 text-xs font-medium uppercase tracking-widest text-muted-foreground">
        {children}
      </h2>
      <div className="h-px min-w-4 flex-1 bg-border" />
      {right && <div className="shrink-0">{right}</div>}
    </div>
  )
}
