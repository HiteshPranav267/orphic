import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  GENERATED_DIR_PATTERNS,
  PROTECTED_DIR_PATTERNS,
} from "../constants";
import type { DirectoryCategory, FileRecord } from "../types";

const IGNORED_DIR_NAMES = new Set([
  ...PROTECTED_DIR_PATTERNS,
  ...GENERATED_DIR_PATTERNS,
]);

/** Binary sniff: read first 8KB, look for a NUL byte. Cheap and reliable enough for V1. */
function isBinaryFile(absPath: string): boolean {
  try {
    const fd = fs.openSync(absPath, "r");
    const buf = Buffer.alloc(8192);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function classifyDirectory(relPath: string): DirectoryCategory {
  const segments = relPath.split(/[\\/]/);
  for (const seg of segments) {
    if (PROTECTED_DIR_PATTERNS.includes(seg)) return "protected";
  }
  for (const seg of segments) {
    if (GENERATED_DIR_PATTERNS.includes(seg)) return "generated";
  }
  if (segments.includes("vendor") || segments.includes("third_party")) {
    return "vendor";
  }
  return "source";
}

export function fileIdFor(relPath: string): string {
  return crypto.createHash("sha1").update(relPath.replace(/\\/g, "/")).digest("hex").slice(0, 16);
}

export interface ScanFsResult {
  files: FileRecord[];
  skippedDirs: string[];
}

function isUnderIgnoredDir(posixRelPath: string): string | null {
  const segments = posixRelPath.split("/");
  segments.pop(); // last segment is the filename, not a directory
  let acc = "";
  for (const seg of segments) {
    acc = acc ? `${acc}/${seg}` : seg;
    if (IGNORED_DIR_NAMES.has(seg)) return acc;
  }
  return null;
}

function buildRecord(repoRoot: string, posixRel: string): FileRecord | null {
  const absPath = path.join(repoRoot, ...posixRel.split("/"));
  let stat: fs.Stats;
  let isSymlink = false;
  try {
    const lstat = fs.lstatSync(absPath);
    isSymlink = lstat.isSymbolicLink();
    stat = isSymlink ? lstat : fs.statSync(absPath);
  } catch {
    return null; // e.g. listed by git but deleted/renamed on disk since
  }
  if (!stat.isFile() && !isSymlink) return null;

  return {
    id: fileIdFor(posixRel),
    path: posixRel,
    absPath,
    extension: path.extname(posixRel).toLowerCase(),
    sizeBytes: stat.size,
    isBinary: isSymlink ? false : isBinaryFile(absPath),
    isSymlink,
    directoryCategory: classifyDirectory(posixRel),
    modifiedAt: stat.mtime.toISOString(),
  };
}

/**
 * Asks Git for the file list — tracked files plus untracked-but-not-ignored
 * ones (`--others --exclude-standard`) — instead of Orphic re-deriving "what
 * belongs to this project" from a hardcoded directory blocklist. This is
 * what makes Orphic's file count match `git ls-files | wc -l`-style counts
 * instead of ballooning with virtualenvs, caches, and other .gitignore'd
 * build/tooling output that happens to still be sitting on disk. Returns
 * null (not an error) for a folder that isn't a Git repo, or has no Git
 * installed, so the caller can fall back to a plain filesystem walk.
 */
function listGitVisiblePaths(repoRoot: string): string[] | null {
  try {
    const out = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."],
      { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    return out.split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

function scanViaGit(repoRoot: string, gitPaths: string[]): ScanFsResult {
  const files: FileRecord[] = [];
  const skippedDirs = new Set<string>();

  for (const relPath of gitPaths) {
    const posixRel = relPath.replace(/\\/g, "/");
    const ignoredDir = isUnderIgnoredDir(posixRel);
    if (ignoredDir) {
      skippedDirs.add(ignoredDir);
      continue;
    }
    const record = buildRecord(repoRoot, posixRel);
    if (record) files.push(record);
  }

  return { files, skippedDirs: Array.from(skippedDirs) };
}

function scanViaWalk(repoRoot: string): ScanFsResult {
  const files: FileRecord[] = [];
  const skippedDirs: string[] = [];

  function walk(absDir: string, relDir: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const absPath = path.join(absDir, entry.name);
      const relPath = relDir ? path.join(relDir, entry.name) : entry.name;

      if (entry.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(entry.name)) {
          skippedDirs.push(relPath.replace(/\\/g, "/"));
          continue;
        }
        walk(absPath, relPath);
        continue;
      }

      const isSymlink = entry.isSymbolicLink();
      let stat: fs.Stats;
      try {
        stat = isSymlink ? fs.lstatSync(absPath) : fs.statSync(absPath);
      } catch {
        continue;
      }
      if (!entry.isFile() && !isSymlink) continue;

      const posixRel = relPath.replace(/\\/g, "/");
      const record: FileRecord = {
        id: fileIdFor(posixRel),
        path: posixRel,
        absPath,
        extension: path.extname(entry.name).toLowerCase(),
        sizeBytes: stat.size,
        isBinary: isSymlink ? false : isBinaryFile(absPath),
        isSymlink,
        directoryCategory: classifyDirectory(relPath),
        modifiedAt: stat.mtime.toISOString(),
      };
      files.push(record);
    }
  }

  walk(repoRoot, "");
  return { files, skippedDirs };
}

export function scanFileSystem(repoRoot: string): ScanFsResult {
  const gitPaths = listGitVisiblePaths(repoRoot);
  if (gitPaths) return scanViaGit(repoRoot, gitPaths);
  return scanViaWalk(repoRoot);
}
