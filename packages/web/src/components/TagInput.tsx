import { useState, type ReactNode } from 'react'
import { Check, Plus, X } from 'lucide-react'
import { useTags } from '../queries'
import { cn } from '../lib/utils'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

/** Mirror of core's normalizeTag — tags are lowercase slugs. */
export function normalizeTag(raw: string): string | null {
  const t = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return t.length > 0 ? t : null
}

/**
 * Command picker that suggests every tag already in the library and accepts
 * free entry (Enter on an unknown value adds it). `trigger` is the button.
 */
export function TagPicker({
  value,
  onChange,
  trigger,
}: {
  value: string[]
  onChange: (next: string[]) => void
  trigger: ReactNode
}) {
  const tagsQ = useTags()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const known = (tagsQ.data ?? []).map((t) => t.tag)
  const typed = normalizeTag(query)
  const canCreate = typed !== null && !known.includes(typed) && !value.includes(typed)

  const add = (t: string) => {
    if (!value.includes(t)) onChange([...value, t].sort())
    setQuery('')
  }
  const remove = (t: string) => onChange(value.filter((x) => x !== t))

  return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent className="w-56 p-0" align="start">
          <Command shouldFilter>
            <CommandInput
              placeholder="find or create tag…"
              className="h-8 text-xs"
              value={query}
              onValueChange={setQuery}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canCreate) {
                  e.preventDefault()
                  add(typed!)
                }
              }}
            />
            <CommandList>
              <CommandEmpty>{typed ? 'press enter to create' : 'type a tag'}</CommandEmpty>
              {canCreate && (
                <CommandGroup>
                  <CommandItem value={`__create-${typed}`} onSelect={() => add(typed!)} className="text-xs">
                    <Plus className="size-3" />
                    create <span className="font-medium">{typed}</span>
                  </CommandItem>
                </CommandGroup>
              )}
              {known.length > 0 && (
                <CommandGroup heading="in library">
                  {known.map((t) => {
                    const on = value.includes(t)
                    return (
                      <CommandItem key={t} value={t} onSelect={() => (on ? remove(t) : add(t))} className="text-xs">
                        <span
                          className={cn(
                            'flex size-3.5 items-center justify-center rounded-[3px] border',
                            on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                          )}
                        >
                          {on && <Check className="size-2.5" strokeWidth={3} />}
                        </span>
                        {t}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
  )
}

/** Tag chips (with remove) + the picker — the form-field flavour. */
export function TagInput({
  id,
  value,
  onChange,
  disabled,
}: {
  id?: string
  value: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((t) => (
        <Badge key={t} variant="secondary" className="gap-1 pr-1">
          {t}
          {!disabled && (
            <button
              type="button"
              aria-label={`remove tag ${t}`}
              className="rounded-full p-0.5 hover:bg-foreground/10"
              onClick={() => onChange(value.filter((x) => x !== t))}
            >
              <X size={10} />
            </button>
          )}
        </Badge>
      ))}
      <TagPicker
        value={value}
        onChange={onChange}
        trigger={
          <Button id={id} type="button" variant="outline" size="xs" disabled={disabled} className="text-muted-foreground">
            <Plus size={11} />
            {value.length === 0 ? 'add tag' : 'tag'}
          </Button>
        }
      />
    </div>
  )
}
