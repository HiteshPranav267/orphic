export type DirectoryCategory =
  | "source"
  | "generated"
  | "vendor"
  | "protected"
  | "unknown";

export interface FileRecord {
  id: string;
  path: string;
  absPath: string;
  extension: string;
  sizeBytes: number;
  isBinary: boolean;
  isSymlink: boolean;
  directoryCategory: DirectoryCategory;
  modifiedAt: string;
}

export type EvidenceSource =
  | "filesystem"
  | "import-graph"
  | "reference-scan"
  | "git-history"
  | "naming-pattern"
  | "content-pattern"
  | "duplicate-detection"
  | "framework-convention"
  | "config-reference";

export type EvidenceDirection = "supports-unused" | "supports-required" | "neutral";

export interface Evidence {
  source: EvidenceSource;
  signal: string;
  direction: EvidenceDirection;
  weight: number;
  hardOverride?: boolean;
  detail?: Record<string, unknown>;
}

export type EdgeKind =
  | "es-import"
  | "commonjs-require"
  | "dynamic-import-static"
  | "dynamic-import-computed"
  | "css-import"
  | "asset-reference"
  | "config-reference"
  | "string-match";

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  resolvedStatically: boolean;
  location?: { line: number; column: number };
  rawSpecifier?: string;
}

export type EntryPointReason =
  | "package-json-main"
  | "package-json-bin"
  | "package-json-script"
  | "framework-convention"
  | "test-runner-config"
  | "html-entry"
  | "cli-flag";

export interface GraphNode {
  fileId: string;
  isEntryPoint: boolean;
  entryPointReason?: EntryPointReason;
}

export interface DependencyGraph {
  nodes: Map<string, GraphNode>;
  edgesByFrom: Map<string, GraphEdge[]>;
  edgesByTo: Map<string, GraphEdge[]>;
}

export interface GitFileHistory {
  commitCount: number;
  lastModified: string | null;
  lastAuthor: string | null;
  ageInDays: number | null;
  suspiciousCommitMessages: string[];
  isTracked: boolean;
}

export interface DuplicateGroup {
  id: string;
  members: string[];
  similarity: number;
  method: "hash" | "token-shingle";
}

export type DeletionRisk = "LOW" | "MEDIUM" | "HIGH";

export type CandidateCategory =
  | "high-confidence"
  | "needs-review"
  | "possible-duplicate"
  | "deprecated"
  | "orphaned"
  | "generated-stale"
  | "protected";

export interface ImpactSummary {
  wouldOrphan: string[];
  totalAffectedFiles: number;
}

export interface Candidate {
  file: FileRecord;
  evidence: Evidence[];
  gitHistory: GitFileHistory | null;
  duplicateGroup: DuplicateGroup | null;
  unusedConfidence: number;
  deletionRisk: DeletionRisk;
  category: CandidateCategory;
  transitiveImpact: ImpactSummary | null;
}

export interface AnalysisStats {
  dependencies: number;
  references: number;
  scanDurationMs: number;
}

export interface AnalysisResult {
  repoPath: string;
  scannedAt: string;
  toolVersion: string;
  totalFiles: number;
  files: FileRecord[];
  candidates: Candidate[];
  entryPoints: string[];
  stats: AnalysisStats;
}

export interface ScanProgressEvent {
  stage:
    | "scanning-filesystem"
    | "detecting-structure"
    | "parsing-source"
    | "building-graph"
    | "analyzing-git-history"
    | "calculating-candidates"
    | "running-impact-analysis"
    | "done";
  filesProcessed: number;
  totalFiles: number;
}

export interface ScanOptions {
  repoPath: string;
  onProgress?: (event: ScanProgressEvent) => void;
}
