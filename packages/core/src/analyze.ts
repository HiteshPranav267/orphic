import * as fs from "node:fs";
import { scanFileSystem } from "./scanner/fileScanner";
import { buildDependencyGraph, computeReachability, computeDeletionImpact } from "./graph/graphBuilder";
import { buildGitHistoryIndex, lookupGitHistory, normalizeRepoPath } from "./git/gitHistory";
import { detectDuplicates } from "./duplicates/duplicateDetector";
import { scoreCandidate } from "./scoring/scoringEngine";
import { containsDeprecatedMarker } from "./analyzers/jsTsAnalyzer";
import { DEPRECATED_MARKERS, SOURCE_EXTENSIONS, STYLE_EXTENSIONS } from "./constants";
import type { AnalysisResult, Candidate, ScanOptions } from "./types";

const TOOL_VERSION = "0.1.0";

export function analyzeRepository(options: ScanOptions): AnalysisResult {
  const startedAt = Date.now();
  const repoRoot = normalizeRepoPath(options.repoPath);
  const emit = options.onProgress ?? (() => {});

  emit({ stage: "scanning-filesystem", filesProcessed: 0, totalFiles: 0 });
  const { files } = scanFileSystem(repoRoot);
  const totalFiles = files.length;

  emit({ stage: "detecting-structure", filesProcessed: 0, totalFiles });

  emit({ stage: "parsing-source", filesProcessed: 0, totalFiles });
  const built = buildDependencyGraph(repoRoot, files);

  emit({ stage: "building-graph", filesProcessed: totalFiles, totalFiles });
  const reachable = computeReachability(built.graph, built.entryPointIds);

  emit({ stage: "analyzing-git-history", filesProcessed: 0, totalFiles });
  const gitIndex = buildGitHistoryIndex(repoRoot);

  emit({ stage: "calculating-candidates", filesProcessed: 0, totalFiles });
  const duplicateGroups = detectDuplicates(files);
  const duplicateByFileId = new Map<string, (typeof duplicateGroups)[number]>();
  for (const group of duplicateGroups) {
    for (const memberId of group.members) duplicateByFileId.set(memberId, group);
  }
  const pathByFileId = new Map(files.map((f) => [f.id, f.path]));

  const candidates: Candidate[] = [];
  let dependencyEdgeCount = 0;
  let referenceEdgeCount = 0;
  for (const edges of built.graph.edgesByFrom.values()) {
    for (const edge of edges) {
      if (edge.kind === "es-import" || edge.kind === "commonjs-require" || edge.kind === "dynamic-import-static") {
        dependencyEdgeCount++;
      } else {
        referenceEdgeCount++;
      }
    }
  }

  let processed = 0;
  for (const file of files) {
    processed++;
    if (processed % 200 === 0) {
      emit({ stage: "calculating-candidates", filesProcessed: processed, totalFiles });
    }

    const node = built.graph.nodes.get(file.id);
    const incoming = built.graph.edgesByTo.get(file.id) ?? [];
    const hasIncomingResolvedEdge = incoming.some(
      (e) => e.kind === "es-import" || e.kind === "commonjs-require" || e.kind === "dynamic-import-static"
    );
    const hasIncomingConfigOrConfigOverrideEdge = incoming.some((e) => {
      if (e.kind === "config-reference" || e.kind === "asset-reference" || e.kind === "css-import") {
        return true;
      }
      // Also covers a resolved import/require *from* a build/framework
      // config file itself (e.g. vite.config.js requiring ./src/config) —
      // the design doc's flagship false-positive trap: the edge kind looks
      // like an ordinary dependency, but its source is load-bearing config.
      const fromNode = built.graph.nodes.get(e.from);
      return fromNode?.isEntryPoint && fromNode.entryPointReason === "framework-convention";
    });

    let deprecatedMarkerFound: string | null = null;
    let fileText: string | null = null;
    if (!file.isBinary && (SOURCE_EXTENSIONS.has(file.extension) || STYLE_EXTENSIONS.has(file.extension))) {
      try {
        fileText = fs.readFileSync(file.absPath, "utf8");
        deprecatedMarkerFound = containsDeprecatedMarker(fileText, DEPRECATED_MARKERS);
      } catch {
        // unreadable file: treat as no content signal, evidence still gathered from other sources
      }
    }

    const duplicateGroup = duplicateByFileId.get(file.id) ?? null;
    const duplicateOfPaths = duplicateGroup
      ? duplicateGroup.members
          .filter((id) => id !== file.id)
          .map((id) => pathByFileId.get(id))
          .filter((p): p is string => Boolean(p))
      : [];

    const scoring = scoreCandidate({
      file,
      isReachable: reachable.has(file.id),
      hasIncomingResolvedEdge,
      hasIncomingConfigOrConfigOverrideEdge,
      isEntryPoint: node?.isEntryPoint ?? false,
      entryPointReason: node?.entryPointReason,
      isUncertainDynamicTarget: built.uncertainDynamicTargets.has(file.id),
      gitHistory: lookupGitHistory(gitIndex, file.path),
      duplicateGroup,
      duplicateOfPaths,
      deprecatedMarkerFound,
      fileText,
    });

    candidates.push({
      file,
      evidence: scoring.evidence,
      gitHistory: lookupGitHistory(gitIndex, file.path),
      duplicateGroup,
      unusedConfidence: scoring.unusedConfidence,
      deletionRisk: scoring.deletionRisk,
      category: scoring.category,
      transitiveImpact: null,
    });
  }

  emit({ stage: "running-impact-analysis", filesProcessed: 0, totalFiles: candidates.length });
  const reviewWorthy = candidates.filter((c) => c.category !== "protected" && c.unusedConfidence >= 40);
  let impactProcessed = 0;
  for (const candidate of reviewWorthy) {
    impactProcessed++;
    if (impactProcessed % 100 === 0) {
      emit({ stage: "running-impact-analysis", filesProcessed: impactProcessed, totalFiles: reviewWorthy.length });
    }
    const orphaned = computeDeletionImpact(built.graph, built.entryPointIds, [candidate.file.id]);
    candidate.transitiveImpact = {
      wouldOrphan: orphaned,
      totalAffectedFiles: orphaned.length,
    };
  }

  emit({ stage: "done", filesProcessed: totalFiles, totalFiles });

  return {
    repoPath: repoRoot,
    scannedAt: new Date().toISOString(),
    toolVersion: TOOL_VERSION,
    totalFiles,
    files,
    candidates,
    entryPoints: built.entryPointIds,
    stats: {
      dependencies: dependencyEdgeCount,
      references: referenceEdgeCount,
      scanDurationMs: Date.now() - startedAt,
    },
  };
}
