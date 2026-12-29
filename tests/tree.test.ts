import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../src/domain/types';
import {
  buildTrie,
  enumerateLineUcis,
  longestTriePrefix,
  nodeAtUciPath,
  pickRandomLine,
  trieNodeAtPath,
} from '../src/domain/tree';
import { sanLine } from '../src/seed';

function nodesFromLines(repId: string, lines: string[][]): TreeNode[] {
  const nodes: TreeNode[] = [];
  let counter = 0;
  for (const line of lines) {
    const recs = sanLine(line);
    let parentId: string | null = null;
    recs.forEach((rec, i) => {
      let node = nodes.find((n) => n.repertoireId === repId && n.parentId === parentId && n.uci === rec.uci);
      if (!node) {
        node = {
          id: `n${++counter}`, repertoireId: repId, parentId,
          san: rec.san, uci: rec.uci, from: rec.from, to: rec.to,
          promotion: rec.promotion, ply: i + 1, fen: rec.fen,
        };
        nodes.push(node);
      }
      parentId = node.id;
    });
  }
  return nodes;
}

const SICILIAN = [
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6'],
  ['e4', 'c5', 'c3', 'Nf6'],
];

describe('move tree', () => {
  it('shares the common prefix and keeps sibling branches', () => {
    const nodes = nodesFromLines('r1', SICILIAN);
    const lines = enumerateLineUcis(nodes);
    expect(lines).toHaveLength(3);
    // Adding the Nc6 branch must not destroy the a6 branch.
    const a6 = nodeAtUciPath(nodes, ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6']);
    const nc6 = nodeAtUciPath(nodes, ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'b8c6']);
    expect(a6).not.toBeNull();
    expect(nc6).not.toBeNull();
    expect(a6!.parentId).toBe(nc6!.parentId);
    // The c3 alternative at move 2 coexists with Nf3.
    const c3line = lines.find((l) => l[2] === 'c2c3');
    expect(c3line).toBeDefined();
  });

  it('merges identical lines without duplicating nodes', () => {
    const once = nodesFromLines('r1', [SICILIAN[0]]);
    const twice = nodesFromLines('r1', [SICILIAN[0], SICILIAN[0]]);
    expect(twice).toHaveLength(once.length);
  });

  it('builds a union trie across repertoires', () => {
    const a = nodesFromLines('ra', [SICILIAN[0]]);
    const b = nodesFromLines('rb', [SICILIAN[1], ['e4', 'e5', 'Nf3']]);
    const trie = buildTrie([a, b]);
    const lines = enumerateTrieLinesLocal(trie);
    expect(lines).toHaveLength(3);
    // Shared prefix node records both source repertoires.
    const first = trieNodeAtPath(trie, ['e2e4']);
    expect(first?.sourceRepertoireIds).toContain('ra');
    expect(first?.sourceRepertoireIds).toContain('rb');
    expect(longestTriePrefix(trie, ['e2e4', 'e7e5', 'g1f3', 'd7d6'])).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  it('picks lines uniformly by index (mock rng)', () => {
    const lines = [['a'], ['b'], ['c'], ['d']];
    expect(pickRandomLine(lines, () => 0)).toEqual(['a']);
    expect(pickRandomLine(lines, () => 0.999)).toEqual(['d']);
    expect(pickRandomLine(lines, () => 0.5)).toEqual(['c']);
    expect(pickRandomLine([], () => 0.5)).toBeNull();
  });
});

function enumerateTrieLinesLocal(root: ReturnType<typeof buildTrie>): string[][] {
  const out: string[][] = [];
  const walk = (n: ReturnType<typeof buildTrie>, prefix: string[]) => {
    if (n.children.length === 0) { if (prefix.length) out.push(prefix); return; }
    for (const c of n.children) walk(c, [...prefix, c.uci]);
  };
  walk(root, []);
  return out;
}
