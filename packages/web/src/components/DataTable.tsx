import { useState, type ReactNode } from 'react'
import type { Column } from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ListFilter } from 'lucide-react'
import { cn } from '../lib/utils'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { TableHead } from './ui/table'

/**
 * Sortable column header for a TanStack column. Click cycles asc → desc →
 * off. An optional `filter` slot (a FacetFilter) sits to the right of the label.
 */
export function SortHead<T>({
  column,
  children,
  className,
  filter,
  align = 'left',
}: {
  column: Column<T, unknown>
  children: ReactNode
  className?: string
  filter?: ReactNode
  align?: 'left' | 'right'
}) {
  const sorted = column.getIsSorted()
  const canSort = column.getCanSort()
  return (
    <TableHead className={cn('px-1', className)}>
      <span className={cn('flex items-center gap-0.5', align === 'right' && 'justify-end')}>
        {canSort ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              '-ml-1 gap-1 px-1 font-medium',
              sorted ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => column.toggleSorting(sorted === 'asc')}
            aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
          >
            {children}
            {sorted === 'asc' ? (
              <ArrowUp className="size-3" />
            ) : sorted === 'desc' ? (
              <ArrowDown className="size-3" />
            ) : (
              <ArrowUpDown className="size-3 opacity-40" />
            )}
          </Button>
        ) : (
          <span className="px-1 font-medium text-muted-foreground">{children}</span>
        )}
        {filter}
      </span>
    </TableHead>
  )
}

export interface FacetOption {
  value: string
  label?: ReactNode
  count?: number
}

/**
 * Multiselect facet filter in a header: a filter icon that opens a Command
 * palette. Selected values show as a count badge on the trigger.
 */
export function FacetFilter({
  title,
  options,
  selected,
  onChange,
  emptyLabel = 'no options',
}: {
  title: string
  options: FacetOption[]
  selected: string[]
  onChange: (next: string[]) => void
  emptyLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const active = selected.length > 0
  const toggle = (v: string) =>
    onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`filter by ${title}`}
          title={`filter by ${title}`}
          className={cn(
            'relative',
            active ? 'text-foreground' : 'text-muted-foreground/60 hover:text-foreground',
          )}
        >
          <ListFilter className="size-3" />
          {active && (
            <Badge
              variant="default"
              className="absolute -top-1 -right-1 h-3.5 min-w-3.5 rounded-full px-1 text-[9px] leading-none tabular-nums"
            >
              {selected.length}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder={`filter ${title}…`} className="h-8 text-xs" />
          <CommandList>
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const on = selected.includes(o.value)
                return (
                  <CommandItem
                    key={o.value}
                    value={o.value}
                    onSelect={() => toggle(o.value)}
                    className="text-xs"
                  >
                    <span
                      className={cn(
                        'flex size-3.5 items-center justify-center rounded-[3px] border',
                        on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                      )}
                    >
                      {on && <Check className="size-2.5" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
                    {o.count !== undefined && (
                      <span className="text-[10px] tabular-nums text-muted-foreground">{o.count}</span>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {active && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value="__clear"
                    onSelect={() => onChange([])}
                    className="justify-center text-xs text-muted-foreground"
                  >
                    clear {title} filter
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
