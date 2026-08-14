import { test } from "node:test";
import * as assert from "node:assert/strict";
import { scoreCandidate, type ScoringInput } from "./scoringEngine";
import type { FileRecord } from "../types";

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    id: "abc123",
    path: "src/example.ts",
    absPath: "/repo/src/example.ts",
    extension: ".ts",
    sizeBytes: 500,
    isBinary: false,
    isSymlink: false,
    directoryCategory: "source",
    modifiedAt: new Date().toISOString(),
    ...overrides,
  };
}

function baseInput(overrides: Partial<ScoringInput> = {}): ScoringInput {
  return {
    file: makeFile(),
    isReachable: false,
    hasIncomingResolvedEdge: false,
    hasIncomingConfigOrConfigOverrideEdge: false,
    isEntryPoint: false,
    isUncertainDynamicTarget: false,
    gitHistory: null,
    duplicateGroup: null,
    duplicateOfPaths: [],
    deprecatedMarkerFound: null,
    fileText: null,
    ...overrides,
  };
}

test("a fully orphaned, deprecated, stale file scores as high-confidence + low risk", () => {
  const result = scoreCandidate(
    baseInput({
      gitHistory: {
        commitCount: 3,
        lastModified: new Date(Date.now() - 400 * 86_400_000).toISOString(),
        lastAuthor: "someone",
        ageInDays: 400,
        suspiciousCommitMessages: ["remove old navbar"],
        isTracked: true,
      },
      deprecatedMarkerFound: "@deprecated",
    })
  );

  assert.ok(result.unusedConfidence >= 90, `expected >=90, got ${result.unusedConfidence}`);
  assert.equal(result.deletionRisk, "LOW");
  assert.equal(result.category, "high-confidence");
});

test("a config file referenced only by a build tool is never a deletion candidate, even with low import evidence", () => {
  // Mirrors the design doc's config.ts example: no static imports, but a
  // build-config edge must hard-cap confidence and force category=protected.
  const result = scoreCandidate(
    baseInput({
      file: makeFile({ path: "config.ts" }),
      hasIncomingResolvedEdge: false,
      hasIncomingConfigOrConfigOverrideEdge: true,
      gitHistory: {
        commitCount: 10,
        lastModified: new Date().toISOString(),
        lastAuthor: "dev",
        ageInDays: 2,
        suspiciousCommitMessages: [],
        isTracked: true,
      },
    })
  );

  assert.ok(result.unusedConfidence <= 25, `expected <=25, got ${result.unusedConfidence}`);
  assert.equal(result.category, "protected");
});

test("a well-known manifest file (package.json) is always protected regardless of graph position", () => {
  const result = scoreCandidate(
    baseInput({
      file: makeFile({ path: "package.json", extension: ".json" }),
    })
  );
  assert.equal(result.category, "protected");
});

test("a resolved framework entry point is capped to a low confidence and protected category", () => {
  const result = scoreCandidate(
    baseInput({
      isEntryPoint: true,
      entryPointReason: "framework-convention",
    })
  );
  assert.ok(result.unusedConfidence <= 5);
  assert.equal(result.category, "protected");
});

test("a possible dynamic-import target is never scored as confidently unused", () => {
  const withoutUncertainty = scoreCandidate(baseInput());
  const withUncertainty = scoreCandidate(baseInput({ isUncertainDynamicTarget: true }));

  assert.ok(withUncertainty.unusedConfidence < withoutUncertainty.unusedConfidence);
  assert.notEqual(withUncertainty.deletionRisk, "LOW");
});

test("a recently modified file gets a confidence penalty and risk bump", () => {
  const stale = scoreCandidate(
    baseInput({
      gitHistory: {
        commitCount: 1,
        lastModified: new Date(Date.now() - 300 * 86_400_000).toISOString(),
        lastAuthor: "dev",
        ageInDays: 300,
        suspiciousCommitMessages: [],
        isTracked: true,
      },
    })
  );
  const recent = scoreCandidate(
    baseInput({
      gitHistory: {
        commitCount: 1,
        lastModified: new Date().toISOString(),
        lastAuthor: "dev",
        ageInDays: 2,
        suspiciousCommitMessages: [],
        isTracked: true,
      },
    })
  );

  assert.ok(recent.unusedConfidence < stale.unusedConfidence);
});

test("a duplicate group is reported but does not by itself force high confidence", () => {
  const result = scoreCandidate(
    baseInput({
      duplicateGroup: { id: "g1", members: ["a", "b"], similarity: 0.97, method: "token-shingle" },
      duplicateOfPaths: ["src/other-copy.ts"],
    })
  );
  assert.equal(result.category, "possible-duplicate");
  const dupEvidence = result.evidence.find((e) => e.signal === "possible-duplicate-of-other-files");
  assert.ok(dupEvidence);
  assert.deepEqual(dupEvidence?.detail?.duplicateOf, ["src/other-copy.ts"]);
});

test("a language Orphic doesn't parse (e.g. Python) never gets import-graph evidence held against it", () => {
  const result = scoreCandidate(
    baseInput({
      file: makeFile({ path: "backend/app/main.py", extension: ".py" }),
      isReachable: false,
      hasIncomingResolvedEdge: false,
      hasIncomingConfigOrConfigOverrideEdge: false,
    })
  );

  assert.ok(!result.evidence.some((e) => e.signal === "no-static-imports-found"));
  assert.ok(!result.evidence.some((e) => e.signal === "not-reachable-from-entry-point"));
  assert.ok(!result.evidence.some((e) => e.signal === "no-non-import-references-found"));
  assert.ok(result.evidence.some((e) => e.signal === "file-type-not-analyzed-for-references"));
  assert.notEqual(result.category, "orphaned");
  assert.notEqual(result.category, "high-confidence");
});

test("a JS file with genuinely no imports/references still gets the normal orphan evidence", () => {
  const result = scoreCandidate(
    baseInput({
      file: makeFile({ path: "src/example.ts", extension: ".ts" }),
      isReachable: false,
      hasIncomingResolvedEdge: false,
      hasIncomingConfigOrConfigOverrideEdge: false,
    })
  );

  assert.ok(result.evidence.some((e) => e.signal === "no-static-imports-found"));
  assert.ok(result.evidence.some((e) => e.signal === "not-reachable-from-entry-point"));
  assert.equal(result.category, "orphaned");
});

test("protected/vendor directories are always excluded", () => {
  const result = scoreCandidate(
    baseInput({ file: makeFile({ directoryCategory: "vendor" }) })
  );
  assert.equal(result.category, "protected");
  assert.equal(result.deletionRisk, "HIGH");
});
