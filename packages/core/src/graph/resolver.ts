import * as path from "node:path";
import { fileIdFor } from "../scanner/fileScanner";

const RESOLVABLE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".json",
  ".css",
  ".scss",
];

const INDEX_BASENAMES = RESOLVABLE_EXTENSIONS.filter((e) => e !== "").map(
  (ext) => `index${ext}`
);

export interface AliasMap {
  [aliasPrefix: string]: string; // maps to a repo-relative base dir
}

/**
 * Resolves an import specifier to a repo-relative posix path, given the
 * importing file's own repo-relative path and the set of known file paths.
 * Returns null for bare specifiers (node_modules / external packages) or
 * specifiers that cannot be resolved against a known file.
 */
export function resolveSpecifier(
  specifier: string,
  fromRelPath: string,
  knownPaths: Set<string>,
  aliases: AliasMap = {}
): string | null {
  let baseDir: string;
  let target: string;

  if (specifier.startsWith(".")) {
    baseDir = path.posix.dirname(fromRelPath);
    target = path.posix.normalize(path.posix.join(baseDir, specifier));
  } else if (specifier.startsWith("/")) {
    target = specifier.slice(1);
  } else {
    const aliasMatch = Object.keys(aliases).find(
      (prefix) => specifier === prefix || specifier.startsWith(prefix + "/")
    );
    if (aliasMatch) {
      const rest = specifier.slice(aliasMatch.length).replace(/^\//, "");
      target = path.posix.normalize(path.posix.join(aliases[aliasMatch], rest));
    } else {
      return null; // bare specifier -> external package, not our concern
    }
  }

  target = target.replace(/\\/g, "/").replace(/^\.\//, "");

  for (const ext of RESOLVABLE_EXTENSIONS) {
    const candidate = target + ext;
    if (knownPaths.has(candidate)) return candidate;
  }

  for (const indexName of INDEX_BASENAMES) {
    const candidate = path.posix.join(target, indexName);
    if (knownPaths.has(candidate)) return candidate;
  }

  return null;
}

export function resolveToFileId(
  specifier: string,
  fromRelPath: string,
  knownPaths: Set<string>,
  aliases: AliasMap = {}
): string | null {
  const resolved = resolveSpecifier(specifier, fromRelPath, knownPaths, aliases);
  return resolved ? fileIdFor(resolved) : null;
}
