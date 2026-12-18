import { useEffect } from 'react'

/**
 * The ONLY allowed useEffect wrapper in this repo (see AGENTS.md).
 * Use it exclusively for external-system sync on mount — never for
 * fetching (TanStack Query), deriving state, or reacting to events.
 */
export function useMountEffect(fn: () => void): void {
  // eslint-disable-next-line no-restricted-syntax -- the sanctioned escape hatch
  useEffect(fn, [])
}
