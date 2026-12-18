import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from './ui/button'

/**
 * Two-step inline confirm: first click arms, second click fires.
 * Disarms on pointer-leave / blur — no timers, no effects.
 */
export function ConfirmButton({
  label,
  confirmLabel = 'sure?',
  onConfirm,
  danger = false,
  disabled = false,
  className = '',
  title,
}: {
  label: ReactNode
  confirmLabel?: string
  onConfirm: () => void
  danger?: boolean
  disabled?: boolean
  className?: string
  title?: string
}) {
  const [armed, setArmed] = useState(false)

  return (
    <Button
      type="button"
      variant={armed ? (danger ? 'destructive' : 'default') : 'outline'}
      size="xs"
      title={title}
      disabled={disabled}
      onMouseLeave={() => setArmed(false)}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false)
          onConfirm()
        } else {
          setArmed(true)
        }
      }}
      className={className}
    >
      {armed ? confirmLabel : label}
    </Button>
  )
}
