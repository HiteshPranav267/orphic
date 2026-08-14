import type { RawReference } from "./jsTsAnalyzer";

/** background-image: url(...) and @import "..."/url(...) in CSS/SCSS/LESS. */
export function extractCssReferences(sourceText: string): RawReference[] {
  const refs: RawReference[] = [];
  const lines = sourceText.split("\n");

  const urlRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  const importRe = /@import\s+(?:url\()?['"]([^'")]+)['"]\)?/g;

  lines.forEach((line, idx) => {
    let m: RegExpExecArray | null;
    urlRe.lastIndex = 0;
    while ((m = urlRe.exec(line))) {
      if (m[2].startsWith("data:")) continue;
      refs.push({
        specifier: m[2],
        kind: "asset-reference",
        resolvedStatically: true,
        line: idx + 1,
        column: m.index + 1,
      });
    }
    importRe.lastIndex = 0;
    while ((m = importRe.exec(line))) {
      refs.push({
        specifier: m[1],
        kind: "css-import",
        resolvedStatically: true,
        line: idx + 1,
        column: m.index + 1,
      });
    }
  });

  return refs;
}

/** src="...", href="..." in HTML. */
export function extractHtmlReferences(sourceText: string): RawReference[] {
  const refs: RawReference[] = [];
  const lines = sourceText.split("\n");
  const attrRe = /\b(?:src|href)\s*=\s*(['"])([^'"]+)\1/g;

  lines.forEach((line, idx) => {
    let m: RegExpExecArray | null;
    attrRe.lastIndex = 0;
    while ((m = attrRe.exec(line))) {
      const value = m[2];
      if (value.startsWith("http://") || value.startsWith("https://") || value.startsWith("//") || value.startsWith("data:") || value.startsWith("#")) {
        continue;
      }
      refs.push({
        specifier: value,
        kind: "asset-reference",
        resolvedStatically: true,
        line: idx + 1,
        column: m.index + 1,
      });
    }
  });

  return refs;
}

/**
 * Best-effort scan of arbitrary text (JSON configs, YAML, Dockerfiles, docs)
 * for path-like string literals. Intentionally permissive — this is a
 * low-confidence "config-reference" signal, never a hard include/exclude.
 */
export function extractStringPathReferences(sourceText: string): RawReference[] {
  const refs: RawReference[] = [];
  const lines = sourceText.split("\n");
  const pathRe = /(['"`])((?:\.{1,2}\/|\/)?[\w.\-/]+\.[a-zA-Z0-9]{1,8})\1/g;

  lines.forEach((line, idx) => {
    let m: RegExpExecArray | null;
    pathRe.lastIndex = 0;
    while ((m = pathRe.exec(line))) {
      refs.push({
        specifier: m[2],
        kind: "string-match",
        resolvedStatically: false,
        line: idx + 1,
        column: m.index + 1,
      });
    }
  });

  return refs;
}
