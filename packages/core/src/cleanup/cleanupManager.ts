import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export interface CleanupPlan {
  repoRoot: string;
  branchName: string;
  filePaths: string[]; // repo-relative posix paths, user-approved
}

export interface CleanupResult {
  /** Which safety net was used — determines how `restoreToBranch` undoes this. */
  method: "git" | "filesystem-backup";
  branchName: string;
  previousBranch: string;
  deletedFiles: string[];
  missingFiles: string[];
  diffStat: string;
}

/**
 * Non-throwing git call, used only to probe repo state (e.g. "is this even
 * a git repo?"). Anything that should surface a user-facing error goes
 * through `git()` below instead.
 */
function tryGit(repoRoot: string, args: string[]): string | null {
  try {
    // stdio[2]="ignore": a "not a git repository" failure here is an
    // expected, routine outcome (that's exactly what we're probing for),
    // not something that should print "fatal: ..." to the user's terminal.
    return execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function isGitRepo(repoRoot: string): boolean {
  return tryGit(repoRoot, ["rev-parse", "--is-inside-work-tree"]) === "true";
}

/**
 * Wraps raw git invocations with messages a non-technical user can act on.
 * Only reached once we already know we're in a git repo with git installed
 * (see `isGitRepo` gate in `applyCleanup`), so these error paths are for
 * genuinely unexpected git failures, not "no git here" — that case now has
 * its own fallback instead of erroring.
 */
function git(repoRoot: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  } catch (err: any) {
    if (err?.code === "ENOENT") {
      throw new Error(
        "Git is not installed on this computer. Install Git from git-scm.com/downloads, then try again, or continue without Git — Orphic will fall back to its own backup-and-delete safety net."
      );
    }
    const stderr = typeof err?.stderr === "string" ? err.stderr.trim() : "";
    throw new Error(stderr || err?.message || "Git command failed.");
  }
}

export function makeCleanupBranchName(date = new Date()): string {
  const iso = date.toISOString().slice(0, 10);
  return `orphic/cleanup-${iso}`;
}

function backupsDir(repoRoot: string): string {
  return path.join(repoRoot, ".orphic", "backups");
}

/**
 * Fallback for folders that aren't a Git repository (or don't have Git
 * installed): rather than refusing to delete, every targeted file is copied
 * into a timestamped backup folder before being removed, so "undo" is still
 * always possible — `restoreToBranch` reads the manifest written here
 * instead of doing a `git checkout`.
 */
function applyCleanupWithoutGit(plan: CleanupPlan): CleanupResult {
  // plan.branchName is a git-branch-shaped id (e.g. "orphic/cleanup-2026-08-14");
  // flatten it to a single path segment so it doesn't nest backup folders.
  const backupId = plan.branchName.replace(/[\\/]+/g, "-");
  const backupRoot = path.join(backupsDir(plan.repoRoot), backupId);

  const deletedFiles: string[] = [];
  const missingFiles: string[] = [];
  let backedUpBytes = 0;

  for (const relPath of plan.filePaths) {
    const absPath = path.join(plan.repoRoot, relPath);
    if (!fs.existsSync(absPath)) {
      missingFiles.push(relPath);
      continue;
    }
    const backupPath = path.join(backupRoot, relPath);
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(absPath, backupPath);
    backedUpBytes += fs.statSync(absPath).size;
    fs.rmSync(absPath, { force: true });
    deletedFiles.push(relPath);
  }

  if (deletedFiles.length > 0) {
    fs.writeFileSync(
      path.join(backupRoot, "manifest.json"),
      JSON.stringify({ createdAt: new Date().toISOString(), files: deletedFiles }, null, 2)
    );
  }

  return {
    method: "filesystem-backup",
    branchName: backupId,
    previousBranch: "",
    deletedFiles,
    missingFiles,
    diffStat:
      deletedFiles.length > 0
        ? `${deletedFiles.length} file(s) removed, ${backedUpBytes} byte(s) backed up to .orphic/backups/${backupId}/`
        : "No files were deleted.",
  };
}

/**
 * Deletion is conservative by construction: git repos get a fresh branch off
 * the current HEAD (never the branch the user was on, never touches
 * history); non-git folders get a filesystem backup instead. Either way,
 * undo is always available via `restoreToBranch`.
 */
export function applyCleanup(plan: CleanupPlan): CleanupResult {
  if (!isGitRepo(plan.repoRoot)) {
    return applyCleanupWithoutGit(plan);
  }

  const previousBranch = git(plan.repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);

  const status = git(plan.repoRoot, ["status", "--porcelain"]);
  if (status.length > 0) {
    throw new Error(
      "Refusing to start a cleanup with uncommitted changes present. Commit or stash first."
    );
  }

  git(plan.repoRoot, ["checkout", "-b", plan.branchName]);

  const deletedFiles: string[] = [];
  const missingFiles: string[] = [];
  for (const relPath of plan.filePaths) {
    const absPath = path.join(plan.repoRoot, relPath);
    if (!fs.existsSync(absPath)) {
      missingFiles.push(relPath);
      continue;
    }
    fs.rmSync(absPath, { force: true });
    deletedFiles.push(relPath);
  }

  if (deletedFiles.length > 0) {
    git(plan.repoRoot, ["add", "-A", "--", ...deletedFiles]);
    git(plan.repoRoot, [
      "commit",
      "-m",
      `orphic: remove ${deletedFiles.length} file(s) flagged as unused\n\nGenerated by Orphic cleanup on ${new Date().toISOString()}.`,
    ]);
  }

  const diffStat = git(plan.repoRoot, ["diff", "--stat", `${previousBranch}..${plan.branchName}`]);

  return {
    method: "git",
    branchName: plan.branchName,
    previousBranch,
    deletedFiles,
    missingFiles,
    diffStat,
  };
}

/**
 * Undoes a cleanup. For a git-backed cleanup, `id` is the branch name and
 * this just checks it out. For a filesystem-backed cleanup (no git repo),
 * `id` is the backup folder name and this restores every file it lists,
 * back to its original location.
 */
export function restoreToBranch(repoRoot: string, id: string): void {
  const backupRoot = path.join(backupsDir(repoRoot), id);
  const manifestPath = path.join(backupRoot, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    const { files } = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { files: string[] };
    for (const relPath of files) {
      const backupPath = path.join(backupRoot, relPath);
      const absPath = path.join(repoRoot, relPath);
      if (!fs.existsSync(backupPath)) continue;
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.copyFileSync(backupPath, absPath);
    }
    return;
  }
  git(repoRoot, ["checkout", id]);
}

export function deleteCleanupBranch(repoRoot: string, id: string): void {
  const backupRoot = path.join(backupsDir(repoRoot), id);
  if (fs.existsSync(path.join(backupRoot, "manifest.json"))) {
    fs.rmSync(backupRoot, { recursive: true, force: true });
    return;
  }
  git(repoRoot, ["branch", "-D", id]);
}
