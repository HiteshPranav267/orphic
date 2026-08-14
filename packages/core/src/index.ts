export * from "./types";
export * from "./analyze";
export { scanFileSystem } from "./scanner/fileScanner";
export { buildGitHistoryIndex } from "./git/gitHistory";
export { detectDuplicates } from "./duplicates/duplicateDetector";
export { scoreCandidate } from "./scoring/scoringEngine";
export {
  buildDependencyGraph,
  computeReachability,
  computeDeletionImpact,
} from "./graph/graphBuilder";
export {
  applyCleanup,
  makeCleanupBranchName,
  restoreToBranch,
  deleteCleanupBranch,
} from "./cleanup/cleanupManager";
export type { CleanupPlan, CleanupResult } from "./cleanup/cleanupManager";
