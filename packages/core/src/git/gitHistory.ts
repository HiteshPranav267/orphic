import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { SUSPICIOUS_COMMIT_WORDS } from "../constants";
import type { GitFileHistory } from "../types";

interface RawCommit {
  hash: string;
  authorName: string;
  isoDate: string;
  subject: string;
  paths: string[];
}

const RECORD_SEP = "\x1e";
const FIELD_SEP = "\x1f";

function isGitRepo(repoRoot: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Single `git log --name-only` walk of the whole repo, parsed into a
 * per-path commit history. Avoids one `git log` invocation per file, which
 * does not scale past a few hundred files.
 */
export function buildGitHistoryIndex(repoRoot: string): Map<string, GitFileHistory> {
  const index = new Map<string, GitFileHistory>();
  if (!isGitRepo(repoRoot)) return index;

  let raw: string;
  try {
    raw = execFileSync(
      "git",
      [
        "log",
        "--no-renames",
        `--pretty=format:${RECORD_SEP}%H${FIELD_SEP}%an${FIELD_SEP}%aI${FIELD_SEP}%s`,
        "--name-only",
      ],
      { cwd: repoRoot, maxBuffer: 1024 * 1024 * 256, encoding: "utf8" }
    );
  } catch {
    return index;
  }

  const commits: RawCommit[] = [];
  const records = raw.split(RECORD_SEP).filter(Boolean);
  for (const record of records) {
    const lines = record.split("\n");
    const header = lines[0];
    const [hash, authorName, isoDate, subject] = header.split(FIELD_SEP);
    const paths = lines.slice(1).map((l) => l.trim()).filter(Boolean);
    commits.push({ hash, authorName, isoDate, subject, paths });
  }

  const now = Date.now();
  const perPath = new Map<
    string,
    { count: number; lastDate: string; lastAuthor: string; suspicious: string[] }
  >();

  for (const commit of commits) {
    const isSuspicious = SUSPICIOUS_COMMIT_WORDS.some((word) =>
      commit.subject.toLowerCase().includes(word)
    );
    for (const rawPath of commit.paths) {
      const posixPath = rawPath.replace(/\\/g, "/");
      const existing = perPath.get(posixPath);
      if (existing) {
        existing.count += 1;
        if (isSuspicious && existing.suspicious.length < 5) {
          existing.suspicious.push(commit.subject);
        }
      } else {
        perPath.set(posixPath, {
          count: 1,
          lastDate: commit.isoDate,
          lastAuthor: commit.authorName,
          suspicious: isSuspicious ? [commit.subject] : [],
        });
      }
    }
  }

  for (const [posixPath, agg] of perPath) {
    const ageInDays = Math.floor((now - new Date(agg.lastDate).getTime()) / 86_400_000);
    index.set(posixPath, {
      commitCount: agg.count,
      lastModified: agg.lastDate,
      lastAuthor: agg.lastAuthor,
      ageInDays,
      suspiciousCommitMessages: agg.suspicious,
      isTracked: true,
    });
  }

  return index;
}

export function lookupGitHistory(
  index: Map<string, GitFileHistory>,
  relPath: string
): GitFileHistory {
  const posixPath = relPath.replace(/\\/g, "/");
  return (
    index.get(posixPath) ?? {
      commitCount: 0,
      lastModified: null,
      lastAuthor: null,
      ageInDays: null,
      suspiciousCommitMessages: [],
      isTracked: false,
    }
  );
}

export function normalizeRepoPath(repoRoot: string): string {
  return path.resolve(repoRoot);
}
