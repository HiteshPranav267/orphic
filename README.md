# Orphic

**Find what your codebase forgot.**

Orphic scans a JavaScript/TypeScript repository and finds files that are likely safe to delete — old implementations, orphaned modules, deprecated code, duplicates, stale assets — and explains *why* for each one, with a confidence score and a separate risk score, before you ever delete anything.

It is built on one rule: **"not imported" is never treated as "safe to delete."** Every candidate is backed by multiple independent signals (import/dependency graph, non-import references, Git history, naming/content patterns, duplicate detection), and anything referenced by config, build tooling, or framework convention is protected outright, regardless of how confident the import-graph evidence looks.

## Install & run

There's no pre-built download — Orphic runs straight from this source repo, the same way on Windows, macOS, and Linux.

Requires [Node.js](https://nodejs.org) 20+ and npm.

```bash
git clone https://github.com/HiteshPranav267/Orphic
cd orphic
npm install
npm run build      # builds core, cli, and desktop
npm run desktop     # launches the app
```

On Windows, run these from PowerShell, not Git Bash — Git Bash's path handling can break Electron's native binary spawn.

Orphic opens in its own window. Nothing is installed system-wide or uploaded anywhere; scanning a repo writes only a small `.orphic/` cache inside that repo.

### Packaging a standalone installer (optional)

If you'd rather have a normal installed app instead of running `npm run desktop` each time, package one for your own OS:

```bash
npm run dist:win     # -> apps/desktop/release/Orphic Setup x.x.x.exe
npm run dist:mac     # -> apps/desktop/release/Orphic-x.x.x.dmg
npm run dist:linux   # -> apps/desktop/release/Orphic-x.x.x.AppImage
```

Build on the OS you want to target — electron-builder can cross-compile Windows and Linux from any host, but macOS `.dmg` packaging needs an actual macOS host (`dist:mac --mac zip` works cross-platform if you just want the unsigned `.zip`). None of these builds are code-signed, so the OS will warn on first run:

- **Windows** — SmartScreen: click **More info → Run anyway**.
- **macOS** — Gatekeeper will say the app "cannot be opened"; right-click the app → **Open** → **Open** to bypass it once, or run `xattr -cr /Applications/Orphic.app` if it was quarantined.
- **Linux** — AppImage may need the executable bit set first: `chmod +x Orphic-*.AppImage`.

## What it looks like

Repository scanned → dashboard with a health summary and cleanup-candidate breakdown → a filterable candidate table → click a file to see its full evidence, Git history, and deletion impact (which other files would also become orphaned) → select files and delete, always with an undo path.

### Cleanup's safety net, with or without Git

Cleanup never deletes a file with no way back — which safety net it uses depends on whether the folder is a Git repository:

- **Git repository** — deletion happens on a fresh branch (`orphic/cleanup-<date>`) off your current branch, which is never touched. Undo is `git checkout <your-previous-branch>`.
- **Not a Git repository** (or Git isn't installed) — Orphic copies every targeted file into `.orphic/backups/<id>/` before deleting it. Undo is `orphic restore <id> <path-to-repo>` (the desktop app shows the exact command in its confirmation toast), which copies the backed-up files back to their original locations.

`.orphic/` (scan cache and backups) is never itself scanned as candidate content.

## Project layout

This is an npm-workspaces monorepo:

```
packages/core     — the analysis engine (scanner, AST-based import/reference
                     analyzers, dependency graph + reachability, git history,
                     duplicate detection, scoring, cleanup manager). Pure
                     Node/TypeScript, no UI dependency.
packages/cli       — `orphic scan/review/clean/restore`, built on core.
apps/desktop       — the Electron desktop app (main + preload + renderer),
                     built on core. Packaged into installers for Windows,
                     macOS, and Linux.
test-corpus        — a fixture repository used by core's integration tests,
                     covering known false-positive traps (config files only
                     reachable via a build tool, dynamic imports, duplicates,
                     deprecated markers, HTML/asset references, manifests).
design.html        — the original UI design reference the desktop app's
                     renderer was built from.
```

## Using the CLI

After `npm install && npm run build` (see [Install & run](#install--run) above):

```bash
npm test                                                            # runs core's test suite (node --test)
node packages/cli/dist/index.js scan <path-to-a-repo>
node packages/cli/dist/index.js review <path-to-a-repo>
node packages/cli/dist/index.js clean <path-to-a-repo> --min-confidence=90
node packages/cli/dist/index.js restore <branch-name> <path-to-a-repo>
```

## How scoring works

Every candidate gets two independent scores, computed from a list of typed evidence records (never a black box — the UI shows exactly which evidence produced the number):

- **Unused confidence** — how strongly the evidence indicates the file is unnecessary (no static imports, unreachable from any entry point, no non-import references, deprecated markers, stale Git history, ...).
- **Deletion risk** — how dangerous removing it would be (blast radius via transitive impact analysis, whether it's an entry point or referenced by config/build tooling, uncertainty from dynamic imports, recent activity), scored from a *disjoint* evidence pool so a low-confidence-but-high-risk file (like a config referenced only by a build tool) is never confused with a high-confidence-and-low-risk one (like a genuinely dead file).

Files referenced by `package.json`, `tsconfig.json`, lockfiles, framework config files, or resolved entry points are hard-protected and never surfaced as deletion candidates, no matter what the import graph says on its own.

### What counts as a "file" to Orphic

Two things keep the file count and orphan verdicts honest in real-world (often polyglot) repos:

- **Scanning follows Git, not a hardcoded ignore list.** In a Git repo, Orphic enumerates exactly the files `git` would show you (tracked + untracked-but-not-`.gitignore`d) instead of walking the whole filesystem — so a virtualenv, `__pycache__`, build caches, or other gitignored tooling output sitting on disk never inflates the count or shows up as a deletion candidate. (Folders with no `.git` fall back to a plain filesystem walk using a hardcoded ignore list — `node_modules`, `dist`, `build`, etc.)
- **Import-graph evidence only applies to languages Orphic actually parses** (JS/TS/JSX/TSX, CSS/SCSS/LESS, HTML, JSON). A Python, Go, Ruby, SQL, YAML, or Markdown file gets an explicit `file-type-not-analyzed-for-references` note instead of being scored as if "no imports found" meant something — Orphic never claims a file is unused in a language it never actually checked, and such files can't land in `orphaned` or `high-confidence`.

## License
MIT
