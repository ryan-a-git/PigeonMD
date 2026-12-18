import {
  acceptCompletion,
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { Prec, type Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'

export interface SkillCompletionItem {
  slug: string
  name: string
  description: string
}

/**
 * CodeMirror extension: typing `/` (or `Skill(`) offers library slugs, Tab or
 * Enter accepts. Matching is on the slug and name; the description shows as
 * detail so a person can tell similar skills apart.
 */
export function skillCompletion(items: () => SkillCompletionItem[]): Extension {
  const source = (ctx: CompletionContext): CompletionResult | null => {
    // `/foo` — the slash must not be part of a path (`a/b`) or a URL (`https://`)
    const slash = ctx.matchBefore(/(?:^|[^\w/.:-])\/[a-z0-9-]*$/)
    // `Skill(foo` / `Skill("foo` / `Skill('foo`
    const call = ctx.matchBefore(/\bSkill\(\s*["']?[a-z0-9-]*$/)
    const m = call ?? slash
    if (m === null) return null
    if (m.from === m.to && !ctx.explicit) return null

    const text = m.text
    // completion replaces only the slug part (after the `/` or the `Skill(` opener)
    const lead = call ? text.length - (/[a-z0-9-]*$/.exec(text)?.[0].length ?? 0) : text.lastIndexOf('/') + 1
    const from = m.from + lead
    const typed = text.slice(lead)
    // when only the trigger has been typed, `/` alone should still open the list
    if (call === null && typed.length === 0 && text.endsWith('/') === false) return null

    return {
      from,
      validFor: /^[a-z0-9-]*$/,
      options: items().map((s) => ({
        label: s.slug,
        detail: s.name !== s.slug ? s.name : undefined,
        info: s.description.length > 0 ? s.description : undefined,
        type: 'function',
      })),
    }
  }
  return [
    autocompletion({
      override: [source],
      activateOnTyping: true,
      icons: false,
      defaultKeymap: true,
    }),
    // Tab accepts the highlighted completion; falls through to indent when the list is closed
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
  ]
}
