# Orphic

**Find what your codebase forgot.**

Orphic scans a JavaScript/TypeScript repository and finds files that are likely safe to delete — old implementations, orphaned modules, deprecated code, duplicates, stale assets — and explains *why* for each one, with a confidence score and a separate risk score, before you ever delete anything.

It is built on one rule: **"not imported" is never treated as "safe to delete."** Every candidate is backed by multiple independent signals (import/dependency graph, non-import references, Git history, naming/content patterns, duplicate detection), and anything referenced by config, build tooling, or framework convention is protected outright, regardless of how confident the import-graph evidence looks.

## Get the app (no build required)

Download the latest release for Windows from the [Releases](../../releases) page. You'll find:

- **`Orphic Setup x.x.x.exe`** — a normal installer (Start Menu entry, optional Desktop shortcut, uninstaller). Recommended.
- **`Orphic x.x.x.exe`** — a portable build that runs with no installation.

No Node.js, npm, or Git knowledge is required to use the app. Git is only needed on the machine if you want to use the **cleanup** feature (it's what makes "delete on a branch" and "undo" possible) — scanning and reviewing work without it.

Windows SmartScreen may warn on first run because this build isn't code-signed yet — click **More info → Run anyway**.

## What it looks like

Repository scanned → dashboard with a health summary and cleanup-candidate breakdown → a filterable candidate table → click a file to see its full evidence, Git history, and deletion impact (which other files would also become orphaned) → select files and create a cleanup branch, never delete on your current branch.

## Project layout

This is an npm-workspaces monorepo:

```
packages/core     — the analysis engine (scanner, AST-based import/reference
                     analyzers, dependency graph + reachability, git history,
                     duplicate detection, scoring, cleanup manager). Pure
                     Node/TypeScript, no UI dependency.
packages/cli       — `orphic scan/review/clean/restore`, built on core.
apps/desktop       — the Electron desktop app (main + preload + renderer),
                     built on core. Packaged into the Windows installer/exe.
test-corpus        — a fixture repository used by core's integration tests,
                     covering known false-positive traps (config files only
                     reachable via a build tool, dynamic imports, duplicates,
                     deprecated markers, HTML/asset references, manifests).
design.html        — the original UI design reference the desktop app's
                     renderer was built from.
```

## Building from source

Requires Node.js 20+ and npm.

```bash
npm install
npm run build          # builds core, cli, and desktop
npm test                # runs core's test suite (node --test)
```

Run the CLI directly:

```bash
node packages/cli/dist/index.js scan <path-to-a-repo>
node packages/cli/dist/index.js review <path-to-a-repo>
node packages/cli/dist/index.js clean <path-to-a-repo> --min-confidence=90
node packages/cli/dist/index.js restore <branch-name> <path-to-a-repo>
```

Run the desktop app in dev mode:

```bash
npm run desktop
```

Package the Windows installer + portable exe (run from PowerShell, not Git Bash — Git Bash's path handling breaks electron-builder's native binary spawn on Windows):

```powershell
cd apps/desktop
npx electron-builder --win nsis portable
```

Output lands in `apps/desktop/release/`.

## How scoring works

Every candidate gets two independent scores, computed from a list of typed evidence records (never a black box — the UI shows exactly which evidence produced the number):

- **Unused confidence** — how strongly the evidence indicates the file is unnecessary (no static imports, unreachable from any entry point, no non-import references, deprecated markers, stale Git history, ...).
- **Deletion risk** — how dangerous removing it would be (blast radius via transitive impact analysis, whether it's an entry point or referenced by config/build tooling, uncertainty from dynamic imports, recent activity), scored from a *disjoint* evidence pool so a low-confidence-but-high-risk file (like a config referenced only by a build tool) is never confused with a high-confidence-and-low-risk one (like a genuinely dead file).

Files referenced by `package.json`, `tsconfig.json`, lockfiles, framework config files, or resolved entry points are hard-protected and never surfaced as deletion candidates, no matter what the import graph says on its own.

## License

TBD.
