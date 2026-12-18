/**
 * Browser stub for the node builtins referenced by `@pigeonmd/core`'s
 * skillfs helpers. `parseSkillDoc` / `serializeSkillDoc` are pure yaml+zod,
 * but sibling exports in the same module import node:crypto / node:fs/promises
 * / node:path — Rollup binds those names before tree-shaking, so the browser
 * build needs them to exist (aliased here from vite.config.ts). The stubbed
 * functions are never called in the browser; reaching one throws loudly.
 */

function unavailable(): never {
  throw new Error('node builtin is not available in the browser')
}

export const createHash = unavailable
export const readFile = unavailable
export const readdir = unavailable
export const stat = unavailable

export default unavailable
