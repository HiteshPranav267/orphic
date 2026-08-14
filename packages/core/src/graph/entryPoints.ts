import * as fs from "node:fs";
import * as path from "node:path";
import { TEST_FILE_PATTERNS } from "../constants";
import type { EntryPointReason, FileRecord } from "../types";
import type { AliasMap } from "./resolver";

export interface EntryPointResult {
  fileId: string;
  path: string;
  reason: EntryPointReason;
}

const FRAMEWORK_CONVENTION_DIRS = [
  "pages",
  "src/pages",
  "app",
  "src/app",
  "routes",
  "src/routes",
];

const FRAMEWORK_CONFIG_FILES = [
  "vite.config.js",
  "vite.config.ts",
  "next.config.js",
  "next.config.ts",
  "next.config.mjs",
  "webpack.config.js",
  "rollup.config.js",
  "svelte.config.js",
  "nuxt.config.js",
  "nuxt.config.ts",
  "astro.config.mjs",
  "astro.config.ts",
  "tailwind.config.js",
  "tailwind.config.ts",
  "jest.config.js",
  "jest.config.ts",
  "jest.config.mjs",
  "jest.config.cjs",
  "vitest.config.ts",
  "vitest.config.js",
  "vitest.config.mjs",
  "playwright.config.ts",
  "playwright.config.js",
  "playwright.config.mjs",
  "cypress.config.ts",
  "cypress.config.js",
  "eslint.config.js",
  "babel.config.js",
  "postcss.config.js",
];

function readJsonSafe(absPath: string): any | null {
  try {
    return JSON.parse(fs.readFileSync(absPath, "utf8"));
  } catch {
    return null;
  }
}

export function readTsconfigAliases(repoRoot: string): AliasMap {
  const aliases: AliasMap = {};
  const tsconfigPath = path.join(repoRoot, "tsconfig.json");
  const config = readJsonSafe(tsconfigPath);
  const paths = config?.compilerOptions?.paths;
  const baseUrl = config?.compilerOptions?.baseUrl ?? ".";
  if (!paths) return aliases;

  for (const [alias, targets] of Object.entries(paths as Record<string, string[]>)) {
    const first = targets[0];
    if (!first) continue;
    const cleanAlias = alias.replace(/\/\*$/, "");
    const cleanTarget = path.posix
      .normalize(path.posix.join(baseUrl, first.replace(/\/\*$/, "")))
      .replace(/^\.\//, "");
    aliases[cleanAlias] = cleanTarget;
  }
  return aliases;
}

const COMMON_ENTRY_BASENAMES = [
  "index.js",
  "index.ts",
  "index.mjs",
  "index.cjs",
  "src/index.js",
  "src/index.ts",
  "src/main.js",
  "src/main.ts",
  "main.js",
  "main.ts",
];

/**
 * Resolves a package.json field (main/module/types/bin) which may point at
 * a compiled output path (e.g. "dist/index.js") that doesn't exist in a
 * source-only scan. Falls back to the equivalent source file under the same
 * package root using COMMON_ENTRY_BASENAMES, so a package whose build
 * output isn't checked in still gets its real source entry recognized.
 */
function resolvePackageEntryFile(
  pkgDirRel: string,
  fieldValue: string | undefined,
  byPath: Map<string, FileRecord>
): FileRecord | null {
  if (!fieldValue) return null;
  const normalized = fieldValue.replace(/^\.\//, "").replace(/\\/g, "/");
  const direct = path.posix.normalize(path.posix.join(pkgDirRel, normalized));
  const directFile = byPath.get(direct);
  if (directFile) return directFile;

  for (const candidate of COMMON_ENTRY_BASENAMES) {
    const rel = path.posix.normalize(path.posix.join(pkgDirRel, candidate));
    const file = byPath.get(rel);
    if (file) return file;
  }
  return null;
}

export function detectEntryPoints(
  repoRoot: string,
  files: FileRecord[],
  fileIdOf: (relPath: string) => string
): EntryPointResult[] {
  const entryPoints: EntryPointResult[] = [];
  const byPath = new Map(files.map((f) => [f.path, f]));

  const push = (file: FileRecord | null | undefined, reason: EntryPointReason) => {
    if (file) entryPoints.push({ fileId: file.id, path: file.path, reason });
  };

  // Monorepo-aware: every package.json in the tree defines its own package
  // root, and main/bin/scripts are resolved relative to *that* directory,
  // not just the repo root. A workspace root package.json alone would miss
  // every sub-package's real entry point.
  const packageJsonFiles = files.filter((f) => f.path === "package.json" || f.path.endsWith("/package.json"));

  for (const pkgFile of packageJsonFiles) {
    const pkg = readJsonSafe(pkgFile.absPath);
    if (!pkg) continue;
    const pkgDirRel = path.posix.dirname(pkgFile.path);

    push(resolvePackageEntryFile(pkgDirRel, pkg.main, byPath), "package-json-main");
    push(resolvePackageEntryFile(pkgDirRel, pkg.module, byPath), "package-json-main");
    push(resolvePackageEntryFile(pkgDirRel, pkg.types, byPath), "package-json-main");

    if (typeof pkg.bin === "string") {
      push(resolvePackageEntryFile(pkgDirRel, pkg.bin, byPath), "package-json-bin");
    }
    if (pkg.bin && typeof pkg.bin === "object") {
      for (const binPath of Object.values(pkg.bin) as string[]) {
        push(resolvePackageEntryFile(pkgDirRel, binPath, byPath), "package-json-bin");
      }
    }

    if (pkg.scripts && typeof pkg.scripts === "object") {
      for (const scriptCmd of Object.values(pkg.scripts) as string[]) {
        for (const file of files) {
          if (file.path.startsWith(pkgDirRel === "." ? "" : pkgDirRel) && scriptCmd.includes(file.path)) {
            push(file, "package-json-script");
          }
        }
      }
    }

    // If no main/bin resolved to a real file, fall back to this package's
    // own conventional source entry so a source-only package isn't orphaned.
    if (!entryPoints.some((ep) => ep.path.startsWith(pkgDirRel))) {
      for (const candidate of COMMON_ENTRY_BASENAMES) {
        const rel = path.posix.normalize(path.posix.join(pkgDirRel, candidate));
        push(byPath.get(rel), "framework-convention");
      }
    }
  }

  for (const configName of FRAMEWORK_CONFIG_FILES) {
    push(byPath.get(configName), "framework-convention");
  }

  for (const conventionDir of FRAMEWORK_CONVENTION_DIRS) {
    for (const file of files) {
      if (file.path.startsWith(conventionDir + "/")) {
        push(file, "framework-convention");
      }
    }
  }

  for (const file of files) {
    if (file.extension === ".html") {
      push(file, "html-entry");
    }
    if (TEST_FILE_PATTERNS.some((re) => re.test(file.path))) {
      push(file, "test-runner-config");
    }
  }

  const seen = new Set<string>();
  return entryPoints.filter((ep) => {
    if (seen.has(ep.fileId)) return false;
    seen.add(ep.fileId);
    return true;
  });
}
