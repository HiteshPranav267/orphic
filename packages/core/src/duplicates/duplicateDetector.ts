import * as fs from "node:fs";
import * as crypto from "node:crypto";
import type { DuplicateGroup, FileRecord } from "../types";

const SHINGLE_SIZE = 5;
const SIMILARITY_THRESHOLD = 0.75;
const MAX_FILE_BYTES_FOR_COMPARISON = 512 * 1024;

function tokenize(text: string): string[] {
  return text
    .replace(/\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\s+/)
    .filter(Boolean);
}

function shingleSet(tokens: string[]): Set<string> {
  const shingles = new Set<string>();
  for (let i = 0; i + SHINGLE_SIZE <= tokens.length; i++) {
    shingles.add(tokens.slice(i, i + SHINGLE_SIZE).join(" "));
  }
  return shingles;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of smaller) {
    if (larger.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function contentHash(absPath: string): string | null {
  try {
    const buf = fs.readFileSync(absPath);
    return crypto.createHash("sha1").update(buf).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Groups likely-duplicate files using: (1) exact content hash for identical
 * files, then (2) size-bucketed shingle/Jaccard similarity for
 * near-duplicates among text source files. Purely a reporting signal —
 * never used on its own to recommend deletion.
 */
export function detectDuplicates(files: FileRecord[]): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const eligible = files.filter(
    (f) => !f.isBinary && !f.isSymlink && f.sizeBytes > 0 && f.sizeBytes <= MAX_FILE_BYTES_FOR_COMPARISON
  );

  // Exact duplicates via hash.
  const byHash = new Map<string, FileRecord[]>();
  const hashed = new Set<string>();
  for (const file of eligible) {
    const hash = contentHash(file.absPath);
    if (!hash) continue;
    const bucket = byHash.get(hash) ?? [];
    bucket.push(file);
    byHash.set(hash, bucket);
  }
  for (const [hash, bucket] of byHash) {
    if (bucket.length > 1) {
      groups.push({
        id: `hash-${hash.slice(0, 8)}`,
        members: bucket.map((f) => f.id),
        similarity: 1,
        method: "hash",
      });
      bucket.forEach((f) => hashed.add(f.id));
    }
  }

  // Near-duplicates via shingling, bucketed by extension + rough size band
  // to keep comparisons roughly linear instead of O(n^2) across the repo.
  const remaining = eligible.filter((f) => !hashed.has(f.id));
  const buckets = new Map<string, FileRecord[]>();
  for (const file of remaining) {
    const sizeBand = Math.floor(Math.log2(Math.max(file.sizeBytes, 1)));
    const key = `${file.extension}:${sizeBand}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(file);
    buckets.set(key, bucket);
  }

  let groupCounter = 0;
  for (const bucket of buckets.values()) {
    if (bucket.length < 2 || bucket.length > 200) continue; // skip pathological buckets
    const shingleCache = new Map<string, Set<string>>();
    for (const file of bucket) {
      try {
        const text = fs.readFileSync(file.absPath, "utf8");
        shingleCache.set(file.id, shingleSet(tokenize(text)));
      } catch {
        shingleCache.set(file.id, new Set());
      }
    }

    const assigned = new Set<string>();
    for (let i = 0; i < bucket.length; i++) {
      if (assigned.has(bucket[i].id)) continue;
      const members = [bucket[i].id];
      let maxSim = 0;
      for (let j = i + 1; j < bucket.length; j++) {
        if (assigned.has(bucket[j].id)) continue;
        const sim = jaccard(shingleCache.get(bucket[i].id)!, shingleCache.get(bucket[j].id)!);
        if (sim >= SIMILARITY_THRESHOLD) {
          members.push(bucket[j].id);
          maxSim = Math.max(maxSim, sim);
        }
      }
      if (members.length > 1) {
        members.forEach((id) => assigned.add(id));
        groups.push({
          id: `shingle-${groupCounter++}`,
          members,
          similarity: Math.round(maxSim * 1000) / 1000,
          method: "token-shingle",
        });
      }
    }
  }

  return groups;
}
