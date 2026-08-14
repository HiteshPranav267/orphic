import { test } from "node:test";
import * as assert from "node:assert/strict";
import { detectEntryPoints } from "./entryPoints";
import type { FileRecord } from "../types";

function makeFile(relPath: string): FileRecord {
  return {
    id: relPath,
    path: relPath,
    absPath: `/repo/${relPath}`,
    extension: relPath.includes(".") ? "." + relPath.split(".").pop() : "",
    sizeBytes: 100,
    isBinary: false,
    isSymlink: false,
    directoryCategory: "source",
    modifiedAt: new Date().toISOString(),
  };
}

test("a Vitest/Jest-style *.test.jsx file is treated as an entry point", () => {
  const files = [makeFile("src/components/Login.test.jsx"), makeFile("src/components/Login.jsx")];
  const entryPoints = detectEntryPoints("/repo", files, (p) => p);

  assert.ok(entryPoints.some((ep) => ep.path === "src/components/Login.test.jsx" && ep.reason === "test-runner-config"));
  assert.ok(!entryPoints.some((ep) => ep.path === "src/components/Login.jsx"));
});

test("a Playwright spec under an e2e/ directory is treated as an entry point", () => {
  const files = [makeFile("e2e/login.spec.ts")];
  const entryPoints = detectEntryPoints("/repo", files, (p) => p);

  assert.ok(entryPoints.some((ep) => ep.path === "e2e/login.spec.ts" && ep.reason === "test-runner-config"));
});

test("a file merely named 'test-utils.ts' is not swept up as a test file", () => {
  const files = [makeFile("src/test-utils.ts")];
  const entryPoints = detectEntryPoints("/repo", files, (p) => p);

  assert.equal(entryPoints.length, 0);
});
