export const PROTECTED_DIR_PATTERNS = [".git", ".hg", ".svn"];

export const GENERATED_DIR_PATTERNS = [
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  ".cache",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".vercel",
  ".output",
  ".parcel-cache",
  // Orphic's own scan results + cleanup backups — never part of the
  // repo's actual source, and cleanup backups in particular would
  // otherwise get rescanned as candidates on every subsequent run.
  ".orphic",
];

export const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
]);

export const STYLE_EXTENSIONS = new Set([".css", ".scss", ".sass", ".less"]);

export const MARKUP_EXTENSIONS = new Set([".html", ".htm"]);

export const JSON_EXTENSIONS = new Set([".json"]);

/**
 * Extensions the dependency graph actually builds edges for/into (see
 * graphBuilder.ts). Anything outside this set — Python, Go, Ruby, shell,
 * SQL migrations, YAML, Markdown, etc. — never gets its imports parsed and
 * never gets targeted by a resolved edge either, so "no static imports
 * found" / "not reachable from entry point" would be trivially true of
 * every such file regardless of whether it's actually used. Scoring must
 * not treat that structural blind spot as unused evidence — see
 * scoringEngine.ts's isGraphAnalyzedFileType gate.
 */
export const GRAPH_ANALYZED_EXTENSIONS = new Set([
  ...SOURCE_EXTENSIONS,
  ...STYLE_EXTENSIONS,
  ...MARKUP_EXTENSIONS,
  ...JSON_EXTENSIONS,
]);

export const ASSET_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp4",
  ".mp3",
  ".pdf",
]);

/**
 * Files matched by these are auto-discovered by a test runner's glob
 * (Vitest/Jest/Playwright/Cypress) and executed with no static import from
 * application code — "not reachable from the entry point" is the normal,
 * expected state for a test file, not a sign it's unused.
 */
export const TEST_FILE_PATTERNS: RegExp[] = [
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)__tests__\//i,
  /(^|\/)__mocks__\//i,
  /(^|\/)(tests?|e2e|cypress|playwright)\//i,
];

export const DEPRECATED_MARKERS = [
  "@deprecated",
  "deprecated",
  "legacy",
  "obsolete",
  "old implementation",
  "do not use",
  "remove later",
  "todo: remove",
  "fixme",
];

export const STALE_NAME_PATTERNS: RegExp[] = [
  /^old[-_.]/i,
  /[-_.]old$/i,
  /[-_.]old[-_.]/i,
  /[-_.]backup$/i,
  /[-_.]bak$/i,
  /\.bak$/i,
  /[-_.]deprecated$/i,
  /[-_.]legacy$/i,
  /[-_.]copy$/i,
  /[-_.]final$/i,
  /[-_.]final[-_.]?\d*$/i,
  /[-_.]v\d+$/i,
];

export const SUSPICIOUS_COMMIT_WORDS = [
  "remove",
  "removed",
  "removing",
  "deprecated",
  "deprecate",
  "replace",
  "replaced",
  "migrate",
  "migrated",
  "migration",
  "old",
  "legacy",
  "cleanup",
  "clean up",
  "unused",
  "delete",
  "deleted",
];

/** Scoring weights. Every weight below is a documented, tunable constant —
 * never a magic number buried in logic. See design doc "Step 5". */
export const WEIGHTS = {
  noStaticImports: 25,
  notReachableFromEntryPoint: 25,
  noNonImportReferences: 15,
  deprecatedMarkerOrNaming: 10,
  noGitActivitySixMonths: 10,
  suspiciousCommitMessageNearby: 5,
  matchesGeneratedPattern: 5,

  hardOverrideConfidenceCap: 25,
  frameworkEntryPointConfidenceCap: 5,

  uncertainDynamicEdgePenalty: 20,
  modifiedRecentlyPenalty: 15,
  workspaceConsumerOverride: true,
} as const;

export const RECENT_MODIFICATION_DAYS = 30;
export const STALE_GIT_DAYS = 180;

/**
 * Filenames that are load-bearing by convention even though nothing in the
 * source graph imports them. These never get scored as candidates —
 * config.ts in the design doc's own false-positive example is exactly this
 * category (a build tool reads it, not a JS import).
 */
export const WELL_KNOWN_PROTECTED_NAME_PATTERNS: RegExp[] = [
  /^package\.json$/,
  /^package-lock\.json$/,
  /^pnpm-lock\.yaml$/,
  /^yarn\.lock$/,
  /^npm-shrinkwrap\.json$/,
  /^tsconfig.*\.json$/,
  /^jsconfig.*\.json$/,
  /^\.eslintrc(\..*)?$/,
  /^\.prettierrc(\..*)?$/,
  /^\.editorconfig$/,
  /^\.gitignore$/,
  /^\.gitattributes$/,
  /^\.npmignore$/,
  /^\.nvmrc$/,
  /^\.env(\..*)?$/,
  /^LICENSE(\..*)?$/i,
  /^README(\..*)?$/i,
  /^CHANGELOG(\..*)?$/i,
  /^Dockerfile(\..*)?$/,
  /^docker-compose.*\.ya?ml$/,
  /\.config\.(js|ts|mjs|cjs)$/,
];
