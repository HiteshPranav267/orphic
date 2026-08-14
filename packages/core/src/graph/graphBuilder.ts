import * as fs from "node:fs";
import * as path from "node:path";
import {
  SOURCE_EXTENSIONS,
  STYLE_EXTENSIONS,
  MARKUP_EXTENSIONS,
  JSON_EXTENSIONS,
} from "../constants";
import { extractJsTsReferences } from "../analyzers/jsTsAnalyzer";
import {
  extractCssReferences,
  extractHtmlReferences,
  extractStringPathReferences,
} from "../analyzers/assetAnalyzer";
import { resolveToFileId, type AliasMap } from "./resolver";
import { detectEntryPoints, readTsconfigAliases } from "./entryPoints";
import type { DependencyGraph, FileRecord, GraphEdge, GraphNode } from "../types";

export interface BuiltGraph {
  graph: DependencyGraph;
  entryPointIds: string[];
  entryPointDetails: { fileId: string; path: string; reason: string }[];
  /** File ids that *might* be targeted by a dynamic import/require whose
   * specifier could not be statically resolved (e.g. `import(\`./plugins/${name}\`)`).
   * Scoring must never treat these as confidently unused. */
  uncertainDynamicTargets: Set<string>;
}

/** Best-effort: given an unresolved computed specifier like
 * `./plugins/${name}` or `path.join(dir, x)`, extract the longest static
 * leading path segment so we can flag files under that directory as
 * plausible dynamic-import targets. Returns null if nothing usable is found. */
function staticPrefixOf(rawSpecifierText: string): string | null {
  const quoted = rawSpecifierText.match(/^[`'"]([^`'"$]*)/);
  if (!quoted) return null;
  const prefix = quoted[1];
  if (!prefix || !prefix.includes("/")) return null;
  const dir = prefix.slice(0, prefix.lastIndexOf("/"));
  return dir || null;
}

function addEdge(graph: DependencyGraph, edge: GraphEdge) {
  const outgoing = graph.edgesByFrom.get(edge.from) ?? [];
  outgoing.push(edge);
  graph.edgesByFrom.set(edge.from, outgoing);

  const incoming = graph.edgesByTo.get(edge.to) ?? [];
  incoming.push(edge);
  graph.edgesByTo.set(edge.to, incoming);
}

export function buildDependencyGraph(repoRoot: string, files: FileRecord[]): BuiltGraph {
  const knownPaths = new Set(files.map((f) => f.path));
  const aliases: AliasMap = readTsconfigAliases(repoRoot);

  const graph: DependencyGraph = {
    nodes: new Map(),
    edgesByFrom: new Map(),
    edgesByTo: new Map(),
  };

  for (const file of files) {
    graph.nodes.set(file.id, { fileId: file.id, isEntryPoint: false });
  }

  const uncertainDynamicTargets = new Set<string>();

  for (const file of files) {
    if (file.isBinary || file.directoryCategory !== "source") continue;
    if (file.sizeBytes > 5 * 1024 * 1024) continue; // skip pathologically large files

    let text: string;
    try {
      text = fs.readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }

    let refs: ReturnType<typeof extractJsTsReferences> = [];
    if (SOURCE_EXTENSIONS.has(file.extension)) {
      refs = extractJsTsReferences(text, file.extension, file.path);
    } else if (STYLE_EXTENSIONS.has(file.extension)) {
      refs = extractCssReferences(text);
    } else if (MARKUP_EXTENSIONS.has(file.extension)) {
      refs = extractHtmlReferences(text);
    } else if (JSON_EXTENSIONS.has(file.extension)) {
      refs = extractStringPathReferences(text).map((r) => ({ ...r, kind: "config-reference" as const }));
    }

    for (const ref of refs) {
      if (!ref.resolvedStatically) {
        const prefixDir = staticPrefixOf(ref.specifier);
        if (prefixDir) {
          const baseDir = prefixDir.startsWith(".")
            ? path.posix.normalize(path.posix.join(path.posix.dirname(file.path), prefixDir))
            : prefixDir;
          for (const candidate of files) {
            if (candidate.path.startsWith(baseDir + "/")) {
              uncertainDynamicTargets.add(candidate.id);
            }
          }
        }
        continue;
      }
      const targetId = resolveToFileId(ref.specifier, file.path, knownPaths, aliases);
      if (!targetId || targetId === file.id) continue;
      if (!graph.nodes.has(targetId)) continue;

      addEdge(graph, {
        from: file.id,
        to: targetId,
        kind: ref.kind,
        resolvedStatically: ref.resolvedStatically,
        location: { line: ref.line, column: ref.column },
        rawSpecifier: ref.specifier,
      });
    }
  }

  const entryPoints = detectEntryPoints(repoRoot, files, (relPath) => {
    const match = files.find((f) => f.path === relPath);
    return match?.id ?? "";
  });

  const entryPointIds = new Set<string>();
  for (const ep of entryPoints) {
    entryPointIds.add(ep.fileId);
    const node = graph.nodes.get(ep.fileId);
    if (node) {
      node.isEntryPoint = true;
      node.entryPointReason = ep.reason as GraphNode["entryPointReason"];
    }
  }

  return {
    graph,
    entryPointIds: Array.from(entryPointIds),
    entryPointDetails: entryPoints,
    uncertainDynamicTargets,
  };
}

/** BFS from all entry points. Returns the set of reachable file ids. */
export function computeReachability(graph: DependencyGraph, entryPointIds: string[]): Set<string> {
  const visited = new Set<string>();
  const queue = [...entryPointIds];
  for (const id of entryPointIds) visited.add(id);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const outgoing = graph.edgesByFrom.get(current) ?? [];
    for (const edge of outgoing) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }

  return visited;
}

/**
 * Recomputes reachability as if `removedIds` were deleted from the graph,
 * and returns the file ids that were reachable before but are not after —
 * i.e. the transitive orphan set for a hypothetical deletion.
 */
export function computeDeletionImpact(
  graph: DependencyGraph,
  entryPointIds: string[],
  removedIds: string[]
): string[] {
  const removedSet = new Set(removedIds);
  const before = computeReachability(graph, entryPointIds);

  const remainingEntryPoints = entryPointIds.filter((id) => !removedSet.has(id));
  const visited = new Set<string>();
  const queue = [...remainingEntryPoints];
  for (const id of remainingEntryPoints) visited.add(id);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const outgoing = graph.edgesByFrom.get(current) ?? [];
    for (const edge of outgoing) {
      if (removedSet.has(edge.to) || visited.has(edge.to)) continue;
      visited.add(edge.to);
      queue.push(edge.to);
    }
  }

  const orphaned: string[] = [];
  for (const id of before) {
    if (removedSet.has(id)) continue;
    if (!visited.has(id)) orphaned.push(id);
  }
  return orphaned;
}
