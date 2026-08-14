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

export function containsDeprecatedMarker(sourceText: string, markers: string[]): string | null {
  const lower = sourceText.toLowerCase();
  for (const marker of markers) {
    if (lower.includes(marker)) return marker;
  }
  return null;
}
