import * as ts from "typescript";
import type { EdgeKind } from "../types";

export interface RawReference {
  specifier: string;
  kind: EdgeKind;
  resolvedStatically: boolean;
  line: number;
  column: number;
}

function scriptKindFor(extension: string): ts.ScriptKind {
  switch (extension) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".ts":
    case ".mts":
    case ".cts":
      return ts.ScriptKind.TS;
    default:
      return ts.ScriptKind.JS;
  }
}

/**
 * AST-based extraction of static/dynamic imports and CommonJS requires.
 * Falls back gracefully: a parse error yields zero edges rather than
 * throwing, so one malformed file never aborts the whole scan.
 */
export function extractJsTsReferences(
  sourceText: string,
  extension: string,
  filePath: string
): RawReference[] {
  const refs: RawReference[] = [];
  let sourceFile: ts.SourceFile;
  try {
    sourceFile = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ true,
      scriptKindFor(extension)
    );
  } catch {
    return refs;
  }

  function posOf(node: ts.Node): { line: number; column: number } {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return { line: line + 1, column: character + 1 };
  }

  function visit(node: ts.Node) {
    // import x from "y"; import "y"; export * from "y";
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const { line, column } = posOf(node);
      refs.push({
        specifier: node.moduleSpecifier.text,
        kind: "es-import",
        resolvedStatically: true,
        line,
        column,
      });
    }

    // import("y") — static string dynamic import vs computed
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      const { line, column } = posOf(node);
      if (arg && ts.isStringLiteral(arg)) {
        refs.push({
          specifier: arg.text,
          kind: "dynamic-import-static",
          resolvedStatically: true,
          line,
          column,
        });
      } else if (arg) {
        refs.push({
          specifier: arg.getText(sourceFile),
          kind: "dynamic-import-computed",
          resolvedStatically: false,
          line,
          column,
        });
      }
    }

    // require("y") / require(someExpr)
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "require"
    ) {
      const arg = node.arguments[0];
      const { line, column } = posOf(node);
      if (arg && ts.isStringLiteral(arg)) {
        refs.push({
          specifier: arg.text,
          kind: "commonjs-require",
          resolvedStatically: true,
          line,
          column,
        });
      } else if (arg) {
        refs.push({
          specifier: arg.getText(sourceFile),
          kind: "dynamic-import-computed",
          resolvedStatically: false,
          line,
          column,
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return refs;
}

/**
 * Pulls out // and /* *\/ comment text, first stripping string/template
 * literals so words that only appear inside a string (e.g. a test
 * description like "falls back to legacy localStorage") never get treated
 * as a comment. Regex-based rather than a full parse, so it's shared across
 * both JS/TS and CSS/SCSS without needing a per-language grammar.
 */
function extractCommentText(sourceText: string): string {
  const withoutStrings = sourceText.replace(
    /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    " "
  );
  const comments: string[] = [];
  const blockCommentRe = /\/\*[\s\S]*?\*\//g;
  const lineCommentRe = /\/\/.*$/gm;
  let match: RegExpExecArray | null;
  while ((match = blockCommentRe.exec(withoutStrings))) comments.push(match[0]);
  while ((match = lineCommentRe.exec(withoutStrings))) comments.push(match[0]);
  return comments.join("\n");
}

/**
 * Only flags a marker found inside a comment, with word boundaries on both
 * sides — so "legacy" inside `it("falls back to legacy localStorage", ...)`
 * (a string, not a comment) or inside an identifier like `LegacyFormatter`
 * doesn't trip this, but an actual `// deprecated, remove after Q3` note does.
 */
export function containsDeprecatedMarker(sourceText: string, markers: string[]): string | null {
  const commentText = extractCommentText(sourceText).toLowerCase();
  if (!commentText) return null;
  for (const marker of markers) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = /^[a-z0-9]/i.test(marker) ? "[a-z0-9]" : "";
    const before = boundary ? `(?<![a-z0-9])` : "";
    const after = boundary ? `(?![a-z0-9])` : "";
    const re = new RegExp(`${before}${escaped}${after}`, "i");
    if (re.test(commentText)) return marker;
  }
  return null;
}
