/**
 * Bundle the published package: server CLI + embeddable library + built web SPA
 * into dist/. Output is dependency-free (express is bundled in), so the npm
 * package installs with zero runtime deps and Electron can load it directly.
 *
 * Run `pnpm --filter @pigeonmd/web build` first (or use `pnpm build`, which
 * does both).
 */
import { build } from 'esbuild'
import { cp, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const webDist = path.join(root, 'packages/web/dist')

if (!(await stat(webDist).catch(() => null))) {
  console.error('packages/web/dist is missing — run `pnpm --filter @pigeonmd/web build` first')
  process.exit(1)
}

await rm(dist, { recursive: true, force: true })

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node20.11',
  format: 'esm',
  sourcemap: 'linked',
  logLevel: 'info',
  charset: 'utf8',
  // Bundled CJS deps (express -> debug et al.) lazily require() node builtins
  // at runtime; in ESM output esbuild's shim throws unless a real `require`
  // exists — provide one.
  banner: {
    js: "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)",
  },
}

await build({
  ...shared,
  entryPoints: [path.join(root, 'packages/server/src/cli.ts')],
  outfile: path.join(dist, 'cli.mjs'),
  banner: { js: `#!/usr/bin/env node\n${shared.banner.js}` },
})

await build({
  ...shared,
  entryPoints: [path.join(root, 'packages/server/src/lib.ts')],
  outfile: path.join(dist, 'index.mjs'),
})

await cp(webDist, path.join(dist, 'web'), { recursive: true })

console.log('dist/ ready: cli.mjs, index.mjs, web/')
