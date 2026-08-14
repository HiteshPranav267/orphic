#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import {
  analyzeRepository,
  applyCleanup,
  makeCleanupBranchName,
  restoreToBranch,
  type AnalysisResult,
  type Candidate,
} from "@orphic/core";

function orphicDir(repoRoot: string): string {
  return path.join(repoRoot, ".orphic");
}

function latestResultPath(repoRoot: string): string {
  return path.join(orphicDir(repoRoot), "latest.json");
}

function saveResult(repoRoot: string, result: AnalysisResult): string {
  const dir = orphicDir(repoRoot);
  fs.mkdirSync(dir, { recursive: true });
  const stamped = path.join(dir, `scan-${result.scannedAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(stamped, JSON.stringify(result, null, 2));
  fs.writeFileSync(latestResultPath(repoRoot), JSON.stringify(result, null, 2));
  return stamped;
}

function loadLatestResult(repoRoot: string): AnalysisResult {
  const p = latestResultPath(repoRoot);
  if (!fs.existsSync(p)) {
    throw new Error(`No scan found at ${p}. Run "orphic scan" first.`);
  }
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function fmtPct(n: number): string {
  return `${Math.round(n)}%`;
}

function printSummary(result: AnalysisResult) {
  const high = result.candidates.filter((c) => c.category === "high-confidence").length;
  const review = result.candidates.filter((c) => c.category === "needs-review").length;
  const protectedCount = result.candidates.filter((c) => c.category === "protected").length;
  const required = result.totalFiles - high - review;

  console.log("");
  console.log(`Orphic — ${result.repoPath}`);
  console.log(`${result.totalFiles} files analyzed in ${result.stats.scanDurationMs}ms`);
  console.log(`${result.stats.dependencies} dependencies, ${result.stats.references} references`);
  console.log("");
  console.log(`  ${high}  High Confidence`);
  console.log(`  ${review}  Needs Review`);
  console.log(`  ${protectedCount}  Protected`);
  console.log(`  ${required}  Probably Required`);
  console.log("");
}

function printCandidate(c: Candidate) {
  console.log(`${c.file.path}`);
  console.log(`  Unused confidence: ${fmtPct(c.unusedConfidence)}`);
  console.log(`  Deletion risk: ${c.deletionRisk}`);
  console.log(`  Category: ${c.category}`);
  for (const e of c.evidence) {
    const mark = e.direction === "supports-unused" ? "+" : e.direction === "supports-required" ? "!" : "~";
    console.log(`  ${mark} ${e.signal}`);
  }
  if (c.transitiveImpact && c.transitiveImpact.totalAffectedFiles > 0) {
    console.log(`  Deleting this would orphan ${c.transitiveImpact.totalAffectedFiles} more file(s).`);
  }
  console.log("");
}

function cmdScan(repoPath: string) {
  const target = path.resolve(repoPath);
  console.log(`Scanning ${target} ...`);
  const result = analyzeRepository({
    repoPath: target,
    onProgress: (e) => {
      process.stdout.write(`\r  ${e.stage}${e.totalFiles ? ` (${e.filesProcessed}/${e.totalFiles})` : ""}...   `);
    },
  });
  process.stdout.write("\n");
  const savedTo = saveResult(target, result);
  console.log(`Saved results to ${savedTo}`);
  printSummary(result);
}

function cmdReview(repoPath: string, filterCategory?: string) {
  const target = path.resolve(repoPath);
  const result = loadLatestResult(target);
  printSummary(result);
  const list = result.candidates
    .filter((c) => c.category !== "protected")
    .filter((c) => !filterCategory || c.category === filterCategory)
    .sort((a, b) => b.unusedConfidence - a.unusedConfidence);
  for (const c of list) printCandidate(c);
}

function cmdClean(repoPath: string, minConfidence: number) {
  const target = path.resolve(repoPath);
  const result = loadLatestResult(target);
  const toDelete = result.candidates.filter(
    (c) =>
      c.category !== "protected" &&
      c.deletionRisk === "LOW" &&
      c.unusedConfidence >= minConfidence
  );
  if (toDelete.length === 0) {
    console.log(`No candidates at or above ${minConfidence}% confidence with LOW risk.`);
    return;
  }
  console.log(`About to delete ${toDelete.length} file(s):`);
  for (const c of toDelete) console.log(`  - ${c.file.path} (${fmtPct(c.unusedConfidence)})`);

  const branchName = makeCleanupBranchName();
  const cleanupResult = applyCleanup({
    repoRoot: target,
    branchName,
    filePaths: toDelete.map((c) => c.file.path),
  });
  console.log("");
  if (cleanupResult.method === "git") {
    console.log(`Created branch ${cleanupResult.branchName} from ${cleanupResult.previousBranch}`);
  } else {
    console.log(
      `This folder isn't a Git repository, so Orphic backed up each file instead of using a branch.`
    );
  }
  console.log(`Deleted ${cleanupResult.deletedFiles.length} file(s).`);
  if (cleanupResult.missingFiles.length > 0) {
    console.log(`(${cleanupResult.missingFiles.length} file(s) were already missing.)`);
  }
  console.log("");
  console.log(cleanupResult.diffStat);
  if (cleanupResult.method === "git") {
    console.log(`Review the branch, then merge it yourself. To undo: orphic restore ${cleanupResult.previousBranch}`);
  } else {
    console.log(`To undo: orphic restore ${cleanupResult.branchName}`);
  }
}

function cmdRestore(repoPath: string, id: string) {
  const target = path.resolve(repoPath);
  restoreToBranch(target, id);
  console.log(`Restored using ${id}.`);
}

function main() {
  const [, , command, ...rest] = process.argv;
  const repoArg = rest.find((a) => !a.startsWith("--")) ?? ".";

  switch (command) {
    case "scan":
      cmdScan(repoArg);
      break;
    case "review": {
      const categoryFlag = rest.find((a) => a.startsWith("--category="));
      cmdReview(repoArg, categoryFlag?.split("=")[1]);
      break;
    }
    case "clean": {
      const minFlag = rest.find((a) => a.startsWith("--min-confidence="));
      const min = minFlag ? Number(minFlag.split("=")[1]) : 90;
      cmdClean(repoArg, min);
      break;
    }
    case "restore": {
      const [branchName, restoreRepo] = rest.filter((a) => !a.startsWith("--"));
      if (!branchName) {
        console.error("Usage: orphic restore <branch> [path]");
        process.exitCode = 1;
        break;
      }
      cmdRestore(restoreRepo ?? ".", branchName);
      break;
    }
    default:
      console.log("Orphic — Find what your codebase forgot.");
      console.log("");
      console.log("Usage:");
      console.log("  orphic scan [path]                    Analyze a repository");
      console.log("  orphic review [path] [--category=x]   Show candidates from the last scan");
      console.log("  orphic clean [path] [--min-confidence=90]  Create a cleanup branch and delete high-confidence, low-risk candidates");
      console.log("  orphic restore <branch> [path]        Check out a branch (e.g. to undo a cleanup)");
      break;
  }
}

main();
