# Contributing to PigeonMD

For a bug report, include your macOS version, PigeonMD version or commit, affected agents, steps to reproduce, and what you expected to happen. For a sync problem, mention whether the target uses symlinks or copies. Remove personal paths, private instructions, repository URLs and credentials from logs and screenshots.

Discuss large changes in an issue first. I review contributions as time allows and can't guarantee a response or a merge.

## Local development

Use Node.js 22 and pnpm. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The web app runs at [localhost:5173](http://localhost:5173) and proxies API calls to `127.0.0.1:4747`. Run `pnpm desktop` in another terminal to open the Mac app against the same development server.

Keep filesystem operations in `packages/core`, HTTP and CLI handling in `packages/server`, the React interface in `packages/web` and Electron integration in `packages/desktop`. Follow the [repository conventions](AGENTS.md).

## Before opening a pull request

```sh
pnpm typecheck
pnpm lint
pnpm test
```

Use temporary libraries, agent folders and projects in tests. Setting `PIGEONMD_HOME` alone still allows paths in the manifest to point at your real agent files. Never commit a personal library or a recording of private instructions.

For changes to sync or promotion, cover what happens to existing files, links and backups. Include a short description of how you tested the change.

## App icon

The source artwork is `packages/desktop/build/icon.svg`. On macOS, install librsvg with `brew install librsvg`, then run `pnpm --filter @pigeonmd/desktop icon` to regenerate the Mac icon and web PNG.
