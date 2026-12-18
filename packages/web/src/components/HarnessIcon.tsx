import { Network } from 'lucide-react'
import { siClaudecode, siCursor, siGooglegemini, siOpencode } from 'simple-icons'
import { cn } from '../lib/utils'

/**
 * Brand mark for a harness key, drawn inside a rounded square.
 *
 * Active   → the brand color fills the square and the mark is white.
 * Inactive → muted chip with a border, mark in the brand color dimmed —
 *            visibly "off" next to any active mark, at any size.
 *
 * Sources: simple-icons v16 for Claude Code / Cursor / Gemini / OpenCode;
 * the OpenAI knot is pinned from simple-icons v13 (v14+ dropped the brand);
 */

// OpenAI knot (24x24) — simple-icons v13, MIT-rendered brand path
const OPENAI_PATH =
  'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z'

type HarnessMark =
  | { kind: 'brand'; path: string }
  | { kind: 'letter'; letter: string }
  | { kind: 'network' }

interface HarnessMeta {
  mark: HarnessMark
  color: string
}

const HARNESSES: Record<string, HarnessMeta> = {
  claude: { mark: { kind: 'brand', path: siClaudecode.path }, color: '#D97757' },
  codex: { mark: { kind: 'brand', path: OPENAI_PATH }, color: '#000000' },
  cursor: { mark: { kind: 'brand', path: siCursor.path }, color: '#18181B' },
  gemini: { mark: { kind: 'brand', path: siGooglegemini.path }, color: '#4285F4' },
  zcode: { mark: { kind: 'letter', letter: 'Z' }, color: '#B45309' },
  opencode: { mark: { kind: 'brand', path: siOpencode.path }, color: '#000000' },
  agents: { mark: { kind: 'network' }, color: '#52525B' },
  t3code: { mark: { kind: 'letter', letter: 'T3' }, color: '#18181B' },
}

function harnessMeta(harness: string): HarnessMeta {
  const known = HARNESSES[harness]
  if (known) return known
  return {
    mark: { kind: 'letter', letter: harness.charAt(0).toUpperCase() || '?' },
    color: '#71717A',
  }
}

/** Brand hex for a harness key (neutral grey for unknown keys). */
export function harnessColor(harness: string): string {
  return harnessMeta(harness).color
}

export function HarnessIcon({
  harness,
  size = 18,
  active = false,
}: {
  harness: string
  size?: number
  active?: boolean
}) {
  const { mark, color } = harnessMeta(harness)
  const markColor = active ? '#FFFFFF' : color
  const markOpacity = active ? 1 : 0.5

  return (
    <span
      role="img"
      aria-label={harness}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md overflow-hidden',
        !active && 'border border-border bg-muted',
      )}
      style={{
        width: size,
        height: size,
        backgroundColor: active ? color : undefined,
      }}
    >
      {mark.kind === 'brand' && (
        <svg
          viewBox="0 0 24 24"
          width={Math.round(size * 0.72)}
          height={Math.round(size * 0.72)}
          aria-hidden="true"
          style={{ fill: markColor, opacity: markOpacity }}
        >
          <path d={mark.path} />
        </svg>
      )}
      {mark.kind === 'letter' && (
        <span
          aria-hidden="true"
          className="font-sans font-bold leading-none"
          style={{
            color: markColor,
            opacity: markOpacity,
            fontSize: Math.max(9, Math.round(size * (mark.letter.length > 1 ? 0.42 : 0.5))),
          }}
        >
          {mark.letter}
        </span>
      )}
      {mark.kind === 'network' && (
        <Network
          size={Math.round(size * 0.72)}
          strokeWidth={2}
          aria-hidden="true"
          style={{ color: markColor, opacity: markOpacity }}
        />
      )}
    </span>
  )
}
