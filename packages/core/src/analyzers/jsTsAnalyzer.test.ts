import { test } from "node:test";
import * as assert from "node:assert/strict";
import { containsDeprecatedMarker } from "./jsTsAnalyzer";
import { DEPRECATED_MARKERS } from "../constants";

test("finds a marker written as an actual comment", () => {
  const source = `
    // @deprecated use fetchUser instead
    export function fetchUserLegacy() {}
  `;
  assert.equal(containsDeprecatedMarker(source, DEPRECATED_MARKERS), "@deprecated");
});

test("does not flag a test description string that merely mentions 'legacy'", () => {
  // Real-world false positive: a Vitest test named after the *feature* under
  // test, not a claim that the test file itself is deprecated.
  const source = `
    it("falls back to legacy localStorage when IndexedDB is unavailable", () => {
      expect(readLegacyStorage()).toBe(true);
    });
  `;
  assert.equal(containsDeprecatedMarker(source, DEPRECATED_MARKERS), null);
});

test("does not flag 'legacy' as a substring of an identifier", () => {
  const source = `export class LegacyFormatterAdapter {}`;
  assert.equal(containsDeprecatedMarker(source, DEPRECATED_MARKERS), null);
});

test("still flags a genuine plain-language comment marker", () => {
  const source = `
    /* old implementation, kept only for reference */
    function unused() {}
  `;
  assert.equal(containsDeprecatedMarker(source, DEPRECATED_MARKERS), "old implementation");
});
