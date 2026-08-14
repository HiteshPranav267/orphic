import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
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
  const segments = relPath.split(path.sep);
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

export function scanFileSystem(repoRoot: string): ScanFsResult {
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
