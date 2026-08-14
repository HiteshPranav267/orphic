import { test } from "node:test";
import * as assert from "node:assert/strict";
import { resolveSpecifier } from "./resolver";

test("resolves a relative import with an implicit extension", () => {
  const known = new Set(["src/utils/api.ts", "src/App.tsx"]);
  const resolved = resolveSpecifier("./utils/api", "src/App.tsx", known);
  assert.equal(resolved, "src/utils/api.ts");
});

test("resolves a relative import to an index file", () => {
  const known = new Set(["src/components/Navbar/index.tsx"]);
  const resolved = resolveSpecifier("./components/Navbar", "src/App.tsx", known);
  assert.equal(resolved, "src/components/Navbar/index.tsx");
});

test("returns null for a bare (external package) specifier", () => {
  const known = new Set(["src/App.tsx"]);
  const resolved = resolveSpecifier("react", "src/App.tsx", known);
  assert.equal(resolved, null);
});

test("resolves via a tsconfig-style alias", () => {
  const known = new Set(["src/lib/auth.ts"]);
  const resolved = resolveSpecifier("@lib/auth", "src/App.tsx", known, { "@lib": "src/lib" });
  assert.equal(resolved, "src/lib/auth.ts");
});

test("returns null when the target genuinely does not exist", () => {
  const known = new Set(["src/App.tsx"]);
  const resolved = resolveSpecifier("./does-not-exist", "src/App.tsx", known);
  assert.equal(resolved, null);
});
