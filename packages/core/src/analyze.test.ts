import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { analyzeRepository } from "./analyze";
import type { Candidate } from "./types";

const FIXTURE_ROOT = path.resolve(__dirname, "..", "..", "..", "test-corpus", "fixture-repo");

function candidateFor(candidates: Candidate[], relPath: string): Candidate {
  const found = candidates.find((c) => c.file.path === relPath.replace(/\\/g, "/"));
  assert.ok(found, `expected a candidate for ${relPath}`);
  return found!;
}

test("integration: fixture repo produces the expected candidate verdicts", () => {
  const result = analyzeRepository({ repoPath: FIXTURE_ROOT });

  // 1. Definitely unused file -> flagged with every import/reachability
  // signal firing. This fixture has no .git history, so the git-based
  // evidence that would push it into "high-confidence" never fires —
  // deliberately: Orphic should not manufacture confidence it doesn't have.
  const unused = candidateFor(result.candidates, "src/unused.js");
  assert.ok(unused.unusedConfidence >= 60, `unused.js confidence too low: ${unused.unusedConfidence}`);
  assert.equal(unused.category, "orphaned");
  assert.equal(unused.deletionRisk, "LOW");

  // 2. Statically imported file -> must never be a serious candidate.
  const used = candidateFor(result.candidates, "src/used.js");
  assert.ok(used.unusedConfidence < 50, `used.js should not look unused: ${used.unusedConfidence}`);

  // 3. Dynamically imported (computed specifier) file -> uncertainty must
  // suppress confidence and raise risk, never scored as a clean deletion.
  const pluginA = candidateFor(result.candidates, "src/plugins/pluginA.js");
  assert.notEqual(pluginA.deletionRisk, "LOW");
  assert.ok(pluginA.evidence.some((e) => e.signal === "possible-dynamic-import-target"));

  // 4. Config file (package.json) -> protected outright.
  const pkgJson = candidateFor(result.candidates, "package.json");
  assert.equal(pkgJson.category, "protected");

  // Config file referenced only via require() from a build-tool config
  // (vite.config.js) -> must be protected, this is the design doc's
  // flagship false-positive trap.
  const configReferenced = candidateFor(result.candidates, "src/config-referenced.js");
  assert.equal(configReferenced.category, "protected");

  const viteConfig = candidateFor(result.candidates, "vite.config.js");
  assert.equal(viteConfig.category, "protected");

  // 5. Public asset referenced from HTML -> must not be a candidate.
  const logo = candidateFor(result.candidates, "logo.png");
  assert.ok(logo.unusedConfidence < 50, `logo.png should be reachable via HTML reference: ${logo.unusedConfidence}`);

  // 6. Deprecated + unreferenced file -> flagged, ideally high confidence.
  const deprecated = candidateFor(result.candidates, "src/deprecated-old.js");
  assert.ok(deprecated.evidence.some((e) => e.signal === "deprecated-marker-detected"));
  assert.ok(deprecated.unusedConfidence >= 70);

  // 7. Duplicate pair -> both flagged as possible-duplicate, not silently deleted.
  const api = candidateFor(result.candidates, "src/api.js");
  const apiOld = candidateFor(result.candidates, "src/api-old.js");
  assert.equal(api.category, "possible-duplicate");
  assert.equal(apiOld.category, "possible-duplicate");
  assert.ok(api.duplicateGroup && apiOld.duplicateGroup);
  assert.equal(api.duplicateGroup!.id, apiOld.duplicateGroup!.id);

  // 11. Entry point declared in package.json main -> protected.
  const indexJs = candidateFor(result.candidates, "src/index.js");
  assert.equal(indexJs.category, "protected");

  // 12. HTML file is a framework/entry convention -> protected.
  const html = candidateFor(result.candidates, "index.html");
  assert.equal(html.category, "protected");
});
