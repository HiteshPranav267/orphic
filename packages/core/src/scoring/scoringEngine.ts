import {
  DEPRECATED_MARKERS,
  GRAPH_ANALYZED_EXTENSIONS,
  RECENT_MODIFICATION_DAYS,
  STALE_GIT_DAYS,
  STALE_NAME_PATTERNS,
  WELL_KNOWN_PROTECTED_NAME_PATTERNS,
  WEIGHTS,
} from "../constants";
import type {
  CandidateCategory,
  DeletionRisk,
  DuplicateGroup,
  Evidence,
  FileRecord,
  GitFileHistory,
} from "../types";

export interface ScoringInput {
  file: FileRecord;
  isReachable: boolean;
  hasIncomingResolvedEdge: boolean;
  hasIncomingConfigOrConfigOverrideEdge: boolean;
  isEntryPoint: boolean;
  entryPointReason?: string;
  isUncertainDynamicTarget: boolean;
  gitHistory: GitFileHistory | null;
  duplicateGroup: DuplicateGroup | null;
  duplicateOfPaths: string[];
  deprecatedMarkerFound: string | null;
  fileText: string | null;
}

export interface ScoringOutput {
  evidence: Evidence[];
  unusedConfidence: number;
  deletionRisk: DeletionRisk;
  category: CandidateCategory;
}

function matchesStaleNamePattern(fileName: string): boolean {
  return STALE_NAME_PATTERNS.some((re) => re.test(fileName));
}

export function scoreCandidate(input: ScoringInput): ScoringOutput {
  const evidence: Evidence[] = [];
  const fileBaseName = input.file.path.split("/").pop() ?? input.file.path;

  // ---- Evidence gathering ----

  if (input.file.directoryCategory === "generated") {
    evidence.push({
      source: "filesystem",
      signal: "matches-generated-pattern",
      direction: "supports-unused",
      weight: WEIGHTS.matchesGeneratedPattern,
      detail: { path: input.file.path },
    });
  }

  if (WELL_KNOWN_PROTECTED_NAME_PATTERNS.some((re) => re.test(fileBaseName))) {
    evidence.push({
      source: "framework-convention",
      signal: "well-known-manifest-or-config-file",
      direction: "supports-required",
      weight: 100,
      hardOverride: true,
      detail: { fileName: fileBaseName },
    });
  }

  if (input.file.directoryCategory === "protected" || input.file.directoryCategory === "vendor") {
    evidence.push({
      source: "filesystem",
      signal: "protected-or-vendor-directory",
      direction: "supports-required",
      weight: 100,
      hardOverride: true,
      detail: { category: input.file.directoryCategory },
    });
  }

  const isGraphAnalyzedFileType = GRAPH_ANALYZED_EXTENSIONS.has(input.file.extension);

  if (isGraphAnalyzedFileType) {
    if (!input.hasIncomingResolvedEdge) {
      evidence.push({
        source: "import-graph",
        signal: "no-static-imports-found",
        direction: "supports-unused",
        weight: WEIGHTS.noStaticImports,
      });
    }

    if (!input.isReachable && !input.isEntryPoint) {
      evidence.push({
        source: "import-graph",
        signal: "not-reachable-from-entry-point",
        direction: "supports-unused",
        weight: WEIGHTS.notReachableFromEntryPoint,
      });
    }

    if (!input.hasIncomingResolvedEdge && !input.hasIncomingConfigOrConfigOverrideEdge) {
      evidence.push({
        source: "reference-scan",
        signal: "no-non-import-references-found",
        direction: "supports-unused",
        weight: WEIGHTS.noNonImportReferences,
      });
    }
  } else {
    // Orphic doesn't parse this language's imports/references at all (e.g.
    // Python, Go, SQL, YAML) — silence would look like "no evidence either
    // way", but the honest statement is stronger: this file's usage was
    // never actually checked, so it must not be scored as if it were.
    evidence.push({
      source: "import-graph",
      signal: "file-type-not-analyzed-for-references",
      direction: "neutral",
      weight: 0,
      detail: { extension: input.file.extension || "(no extension)" },
    });
  }

  if (input.deprecatedMarkerFound) {
    evidence.push({
      source: "content-pattern",
      signal: "deprecated-marker-detected",
      direction: "supports-unused",
      weight: WEIGHTS.deprecatedMarkerOrNaming,
      detail: { marker: input.deprecatedMarkerFound },
    });
  } else if (matchesStaleNamePattern(fileBaseName)) {
    evidence.push({
      source: "naming-pattern",
      signal: "stale-naming-pattern",
      direction: "supports-unused",
      weight: WEIGHTS.deprecatedMarkerOrNaming,
      detail: { fileName: fileBaseName },
    });
  }

  if (input.gitHistory?.isTracked) {
    if (input.gitHistory.ageInDays !== null && input.gitHistory.ageInDays >= STALE_GIT_DAYS) {
      evidence.push({
        source: "git-history",
        signal: "no-git-activity-in-6-months",
        direction: "supports-unused",
        weight: WEIGHTS.noGitActivitySixMonths,
        detail: { ageInDays: input.gitHistory.ageInDays },
      });
    }
    if (input.gitHistory.suspiciousCommitMessages.length > 0) {
      evidence.push({
        source: "git-history",
        signal: "suspicious-commit-message-nearby",
        direction: "supports-unused",
        weight: WEIGHTS.suspiciousCommitMessageNearby,
        detail: { messages: input.gitHistory.suspiciousCommitMessages },
      });
    }
    if (
      input.gitHistory.ageInDays !== null &&
      input.gitHistory.ageInDays <= RECENT_MODIFICATION_DAYS
    ) {
      evidence.push({
        source: "git-history",
        signal: "modified-recently",
        direction: "supports-required",
        weight: WEIGHTS.modifiedRecentlyPenalty,
        detail: { ageInDays: input.gitHistory.ageInDays },
      });
    }
  }

  if (input.hasIncomingConfigOrConfigOverrideEdge) {
    evidence.push({
      source: "config-reference",
      signal: "referenced-by-config-or-build-file",
      direction: "supports-required",
      weight: 100,
      hardOverride: true,
    });
  }

  if (input.isEntryPoint) {
    evidence.push({
      source: "framework-convention",
      signal: "is-resolved-entry-point",
      direction: "supports-required",
      weight: 100,
      hardOverride: true,
      detail: { reason: input.entryPointReason },
    });
  }

  if (input.isUncertainDynamicTarget) {
    evidence.push({
      source: "import-graph",
      signal: "possible-dynamic-import-target",
      direction: "supports-required",
      weight: WEIGHTS.uncertainDynamicEdgePenalty,
    });
  }

  if (input.duplicateGroup) {
    evidence.push({
      source: "duplicate-detection",
      signal: "possible-duplicate-of-other-files",
      direction: "neutral",
      weight: 0,
      detail: {
        groupId: input.duplicateGroup.id,
        similarity: input.duplicateGroup.similarity,
        members: input.duplicateGroup.members,
        duplicateOf: input.duplicateOfPaths,
      },
    });
  }

  // ---- Confidence scoring ----

  const hardOverrides = evidence.filter((e) => e.hardOverride && e.direction === "supports-required");
  const positive = evidence
    .filter((e) => e.direction === "supports-unused")
    .reduce((sum, e) => sum + e.weight, 0);
  const negative = evidence
    .filter((e) => e.direction === "supports-required" && !e.hardOverride)
    .reduce((sum, e) => sum + e.weight, 0);

  let unusedConfidence = Math.max(0, Math.min(100, positive - negative));

  if (hardOverrides.length > 0) {
    const isEntryOverride = hardOverrides.some((e) => e.signal === "is-resolved-entry-point");
    const cap = isEntryOverride
      ? WEIGHTS.frameworkEntryPointConfidenceCap
      : WEIGHTS.hardOverrideConfidenceCap;
    unusedConfidence = Math.min(unusedConfidence, cap);
  }

  // ---- Risk scoring (independent evidence pool: blast radius + reversibility) ----

  let risk: DeletionRisk = "LOW";
  const isProtectedOrEntry =
    input.file.directoryCategory === "protected" ||
    input.file.directoryCategory === "vendor" ||
    input.isEntryPoint ||
    input.hasIncomingConfigOrConfigOverrideEdge;

  const recentlyModified =
    input.gitHistory?.isTracked &&
    input.gitHistory.ageInDays !== null &&
    input.gitHistory.ageInDays <= RECENT_MODIFICATION_DAYS;

  if (isProtectedOrEntry) {
    risk = "HIGH";
  } else if (input.isUncertainDynamicTarget) {
    risk = "MEDIUM";
  } else if (recentlyModified) {
    risk = "MEDIUM";
  } else {
    risk = "LOW";
  }

  // ---- Category ----

  // Precedence: hard facts (protected/duplicate) always win; a candidate
  // that clears the high-confidence bar is surfaced there even if it also
  // happens to carry a deprecated marker or live in a generated-looking
  // path, since "safe to review for deletion" is the more actionable signal.
  let category: CandidateCategory;
  if (hardOverrides.length > 0) {
    category = "protected";
  } else if (input.duplicateGroup) {
    category = "possible-duplicate";
  } else if (unusedConfidence >= 90 && risk === "LOW") {
    category = "high-confidence";
  } else if (input.file.directoryCategory === "generated" && unusedConfidence >= 40) {
    category = "generated-stale";
  } else if (input.deprecatedMarkerFound) {
    category = "deprecated";
  } else if (isGraphAnalyzedFileType && !input.isReachable && !input.hasIncomingResolvedEdge) {
    category = "orphaned";
  } else {
    category = "needs-review";
  }

  return { evidence, unusedConfidence, deletionRisk: risk, category };
}
