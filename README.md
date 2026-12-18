<p align="center">
  <a href="https://github.com/ryan-a-git/PigeonMD/releases"><img alt="Alpha 0.0.1" src="https://img.shields.io/badge/alpha-0.0.1-b45309?style=flat-square"></a>
  <img alt="macOS · Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-24292f?style=flat-square&amp;logo=apple">
  <a href="#cli"><img alt="CLI · Node.js 20.11+" src="https://img.shields.io/badge/CLI-Node.js%2020.11%2B-24704e?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="AGPL v3 only" src="https://img.shields.io/badge/license-AGPLv3%20only-6554aa?style=flat-square"></a>
</p>

![PigeonMD · One skill library for your coding agents. Choose which skills to share with Claude Code, Codex, Cursor and Gemini CLI.](docs/pigeonmd.png)

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#share-a-skill">Share a skill</a> ·
  <a href="#instructions">Instructions</a> ·
  <a href="#cli">CLI</a> ·
  <a href="#backups-and-recovery">Recovery</a>
</p>

**Edit a skill once and use it in Claude Code, Codex, Cursor and Gemini CLI.** PigeonMD keeps your skills on your Mac and links each one to the agents you choose. You can also share instructions across `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`.

> [!WARNING]
> **PigeonMD is in alpha.** Updates may break compatibility with existing commands, configuration files and library formats. Back up your skills and agent instructions before your first sync and before upgrading.

## Quick start

[**Download PigeonMD Alpha 0.0.1 for Apple Silicon**](https://github.com/ryan-a-git/PigeonMD/releases/download/v0.0.1-alpha.1/PigeonMD-0.0.1-alpha.1-arm64.dmg)

Open the disk image, drag **PigeonMD** into **Applications** and launch it. The Mac app includes the web interface and local server. For local history and GitHub backups, install Git and configure your name and email.

<details>
<summary>Run from source</summary>

Install Node.js 22 and pnpm, then run the following commands.

```sh
git clone https://github.com/ryan-a-git/PigeonMD.git
cd PigeonMD
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:5173](http://localhost:5173). The web app talks to a local API on port 4747. To use the Mac app, leave the development server running and run `pnpm desktop` in a second terminal.

</details>

On first launch PigeonMD creates a library in `~/.pigeonmd`. Open **Settings** and review the enabled folders before sharing a skill. The defaults cover Claude Code, Codex, Cursor, Gemini CLI, OpenCode, ZCode and the shared `~/.agents/skills` folder. All seven start enabled. You choose where each skill goes.

## Share a skill

1. Select an agent in the sidebar and find a skill you want to reuse.
2. Choose **Promote to shared** and review the destinations.
3. Open **Library** to edit the skill, tag it or change which agents use it.

For example, sharing a skill called `code-review` with Claude Code and Codex gives you two links to the same folder.

```text
~/.claude/skills/code-review  →  ~/.pigeonmd/skills/code-review
~/.codex/skills/code-review   →  ~/.pigeonmd/skills/code-review
```

For tools that expect individual Markdown files, configure a target in copy mode. PigeonMD writes a separate `code-review.md` file there. Edit the library copy and sync again to update it.

Use **Projects** to bring a project skill into your library or copy a library skill into a repository for your team.

## Instructions

Open **Global AGENTS.md** to edit shared instructions. PigeonMD stores the source in `instructions/user.md` and generates files such as `~/.codex/AGENTS.md` and `~/.claude/CLAUDE.md`. You can keep some instructions specific to one agent.

If an existing file has changes you want to keep, pull them into the shared source before overwriting it. You can also manage project-level `AGENTS.md` and `CLAUDE.md` files from **Projects**.

## CLI

From the repository root, run the CLI directly with pnpm.

```sh
pnpm exec tsx packages/server/src/cli.ts doctor
pnpm exec tsx packages/server/src/cli.ts sync
pnpm exec tsx packages/server/src/cli.ts sync --yes
```

| Command | What it does |
| --- | --- |
| `init` | Creates the library if needed. Other commands do this automatically. |
| `doctor` | Reports missing folders, broken links and duplicate skills with different contents. |
| `sync` | Previews pending skill changes. |
| `sync --yes` | Applies skill changes and regenerates managed instruction files. |
| `serve` | Serves the bundled web app on `127.0.0.1:4747`. Set `PORT` to change the port. |

The preview covers skills only. Review instruction changes in the app before applying them. The repository shortcut `pnpm sync` applies changes immediately.

## Backups and recovery

When promotion replaces a real skill directory, PigeonMD keeps the original beside it as `<name>.bak/SKILL.md.bak`. Restore it from the agent's page to put the original directory back and stop sharing that skill with that agent. Replacing an external symlink does not back up its destination.

### Back up to GitHub

1. Create an empty private GitHub repository. Make sure Git on your Mac can access it over HTTPS or SSH.
2. Open **Backup → Connect GitHub** and paste the repository URL. Connecting checks read access without uploading your files.
3. Review your library and Git history for sensitive information. Use **Commit and push** for unsaved changes or **Push commits** to upload existing commits.
4. For automatic backups, enable **Push to remote after every commit** in Settings and save the manifest. This applies to future commits made by PigeonMD. If a push fails, the commit stays on your Mac. Check Backup and retry with **Push commits**.

Git backs up files in your library, including skills, shared instructions, agent settings and project paths. It excludes local state. Files outside the library, including project folders and original agent backups, need their own backup.

### Restore a library

In **Backup → Restore from GitHub**, enter a trusted repository URL and confirm the replacement. PigeonMD checks the default branch before replacing your library and Git history. It keeps the previous library in a sibling folder named `.pigeonmd.bak-…` and shows its location when the restore finishes.

Existing links immediately read the restored skills. Review the restored agent paths, project settings and automatic push preference before syncing. Restore does not rewrite agent instructions or create new links on its own.

Before removing the library, restore any originals you need and copy out any skills you want to keep. Deleting the library while agents still link to it leaves broken links.

<details>
<summary>Library location</summary>

```text
~/.pigeonmd/
├── skills/               Shared skill directories
├── instructions/user.md  Shared instructions, once saved
├── manifest.yaml         Agent folders and skill destinations
├── projects.yaml         Additional and ignored projects
└── state/                Local sync records and lock
```

Set `PIGEONMD_HOME` to choose another library. This changes the library location only. Agent and project paths can still point to real files in your home directory.


</details>

## Issues and pull requests

I built PigeonMD for my own use. Issues and pull requests are welcome, though I can't promise a response, a fix or ongoing maintenance. Please [open an issue](https://github.com/ryan-a-git/PigeonMD/issues) before starting a large change.

See [Contributing](CONTRIBUTING.md) for local checks and what to include in a bug report.

## License

[Third-party notices](docs/ThirdPartyNotices.txt)

Copyright © 2026 PigeonMD contributors. Licensed under the [GNU Affero General Public License v3.0 only](LICENSE).
