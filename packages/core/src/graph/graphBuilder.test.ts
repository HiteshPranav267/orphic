import { test } from "node:test";
import * as assert from "node:assert/strict";
import { computeReachability, computeDeletionImpact } from "./graphBuilder";
import type { DependencyGraph, GraphEdge, GraphNode } from "../types";

function makeGraph(edges: [string, string][], entryPoints: string[]): DependencyGraph {
  const nodes = new Map<string, GraphNode>();
  const edgesByFrom = new Map<string, GraphEdge[]>();
  const edgesByTo = new Map<string, GraphEdge[]>();

  const allIds = new Set<string>();
  for (const [from, to] of edges) {
    allIds.add(from);
    allIds.add(to);
  }
  for (const id of entryPoints) allIds.add(id);
  for (const id of allIds) nodes.set(id, { fileId: id, isEntryPoint: entryPoints.includes(id) });

  for (const [from, to] of edges) {
    const edge: GraphEdge = { from, to, kind: "es-import", resolvedStatically: true };
    edgesByFrom.set(from, [...(edgesByFrom.get(from) ?? []), edge]);
    edgesByTo.set(to, [...(edgesByTo.get(to) ?? []), edge]);
  }

  return { nodes, edgesByFrom, edgesByTo };
}

test("computeReachability finds all transitively reachable nodes from entry points", () => {
  // A -> B -> C, D is disconnected
  const graph = makeGraph([["A", "B"], ["B", "C"]], ["A"]);
  const reachable = computeReachability(graph, ["A"]);
  assert.deepEqual([...reachable].sort(), ["A", "B", "C"]);
});

test("computeReachability does not include disconnected subtrees", () => {
  const graph = makeGraph([["A", "B"], ["D", "E"]], ["A"]);
  const reachable = computeReachability(graph, ["A"]);
  assert.equal(reachable.has("D"), false);
  assert.equal(reachable.has("E"), false);
});

test("computeDeletionImpact detects transitive orphaning: deleting B orphans C and D", () => {
  // A -> B -> C
  //      B -> D
  //      A -> E (E stays reachable independently)
  const graph = makeGraph(
    [
      ["A", "B"],
      ["B", "C"],
      ["B", "D"],
      ["A", "E"],
    ],
    ["A"]
  );
  const orphaned = computeDeletionImpact(graph, ["A"], ["B"]);
  assert.deepEqual(orphaned.sort(), ["C", "D"]);
});

test("computeDeletionImpact does not orphan a node reachable via another path", () => {
  // A -> B -> C
  // A -> C  (C has a second path in, so deleting B must not orphan C)
  const graph = makeGraph(
    [
      ["A", "B"],
      ["B", "C"],
      ["A", "C"],
    ],
    ["A"]
  );
  const orphaned = computeDeletionImpact(graph, ["A"], ["B"]);
  assert.deepEqual(orphaned, []);
});

test("computeDeletionImpact returns nothing when deleting an already-unreachable file", () => {
  const graph = makeGraph([["A", "B"], ["X", "Y"]], ["A"]);
  const orphaned = computeDeletionImpact(graph, ["A"], ["X"]);
  assert.deepEqual(orphaned, []);
});
