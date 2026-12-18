# AGENTS.md — pigeonmd app

Monorepo (pnpm workspaces): `packages/core` (framework-free domain logic), `packages/server`
(Express API + CLI), `packages/web` (TanStack Router SPA). The SSOT data lives in `~/.pigeonmd`
(skills, manifest.yaml) — never commit data inside this repo.

## No `useEffect` — hard rule

`useEffect` is banned in this codebase. Use the decision tree instead:

- Derive values during render, never in effects.
- Fetch with TanStack Query hooks (`useQuery`/`useMutation`), never fetch-in-effect.
- React to events in event handlers.
- External-system sync on mount only → `useMountEffect` in `src/hooks/useMountEffect.ts`
  (the single allowed wrapper, with an inline comment explaining why).

ESLint enforces the ban (`no-restricted-syntax` in `eslint.config.js`). Do not disable it.

## Conventions

- All mutating core operations run under the `state/.lock` advisory lock.
- Never delete/replace a real skill directory without the `.bak` cutover
  (`<name>.bak/SKILL.md.bak` — both renamed, so harnesses ignore it).
- Domain logic goes in `packages/core`; server handlers and web components stay thin.
- Validate all external input (manifest, frontmatter, request bodies) with Zod.
