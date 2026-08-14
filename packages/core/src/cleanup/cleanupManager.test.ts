import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { applyCleanup, restoreToBranch, makeCleanupBranchName } from "./cleanupManager";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "orphic-cleanup-test-"));
}

test("applyCleanup on a folder with no .git falls back to a filesystem backup instead of erroring", () => {
  const repoRoot = makeTempDir();
  try {
    fs.writeFileSync(path.join(repoRoot, "dead-code.js"), "module.exports = 1;\n");

    const result = applyCleanup({
      repoRoot,
      branchName: makeCleanupBranchName(new Date("2026-01-01")),
      filePaths: ["dead-code.js"],
    });

    assert.equal(result.method, "filesystem-backup");
    assert.deepEqual(result.deletedFiles, ["dead-code.js"]);
    assert.equal(fs.existsSync(path.join(repoRoot, "dead-code.js")), false);

    const backupPath = path.join(repoRoot, ".orphic", "backups", "orphic-cleanup-2026-01-01", "dead-code.js");
    assert.equal(fs.existsSync(backupPath), true);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test("restoreToBranch undoes a filesystem-backup cleanup by copying files back", () => {
  const repoRoot = makeTempDir();
  try {
    fs.writeFileSync(path.join(repoRoot, "dead-code.js"), "module.exports = 1;\n");

    const result = applyCleanup({
      repoRoot,
      branchName: makeCleanupBranchName(new Date("2026-01-01")),
      filePaths: ["dead-code.js"],
    });
    assert.equal(fs.existsSync(path.join(repoRoot, "dead-code.js")), false);

    restoreToBranch(repoRoot, result.branchName);

    assert.equal(fs.existsSync(path.join(repoRoot, "dead-code.js")), true);
    assert.equal(fs.readFileSync(path.join(repoRoot, "dead-code.js"), "utf8"), "module.exports = 1;\n");
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test("a missing file is reported without erroring the whole cleanup", () => {
  const repoRoot = makeTempDir();
  try {
    const result = applyCleanup({
      repoRoot,
      branchName: makeCleanupBranchName(new Date("2026-01-01")),
      filePaths: ["does-not-exist.js"],
    });
    assert.equal(result.method, "filesystem-backup");
    assert.deepEqual(result.missingFiles, ["does-not-exist.js"]);
    assert.deepEqual(result.deletedFiles, []);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});
