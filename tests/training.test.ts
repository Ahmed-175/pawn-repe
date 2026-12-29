import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../src/domain/types';
import { buildTrie } from '../src/domain/tree';
import {
  acceptableUcis,
  expectedPlayerMove,
  isPlayerTurn,
  randomTargetLine,
  retargetAfterDeviation,
} from '../src/domain/training';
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

// Black repertoire: 1.e4 c5 and two continuations for Black at the end.
const LINES = [
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6'],
  ['e4', 'c5', 'Nf3', 'Nc6'],
];

describe('training rules', () => {
  const trie = buildTrie([nodesFromLines('r1', LINES)]);

  it('treats every saved continuation at a position as acceptable', () => {
    // After 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 it is Black to move;
    // both a6 and Nc6 are saved, so both must be acceptable.
    const prefix = ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3'];
    const acc = acceptableUcis(trie, prefix);
    expect(acc).toContain('a7a6');
    expect(acc).toContain('b8c6');
    expect(acc).toHaveLength(2);
  });

  it('retargets when the player follows a different saved branch', () => {
    const target = randomTargetLine(trie, () => 0); // first leaf deterministically
    expect(target).not.toBeNull();
    const played = ['e2e4', 'c7c5', 'g1f3', 'b8c6']; // Nc6 branch (3rd line)
    const retargeted = retargetAfterDeviation(trie, played, () => 0.5);
    expect(retargeted).toEqual(played); // leaf reached
    const session = { trie, playerColor: 'b' as const, targetPath: retargeted!, playedPath: played };
    expect(expectedPlayerMove(session)).toBeNull(); // line complete
  });

  it('player/black turn alternation is correct', () => {
    expect(isPlayerTurn('b', ['e2e4'])).toBe(true);
    expect(isPlayerTurn('b', ['e2e4', 'c7c5'])).toBe(false);
    expect(isPlayerTurn('w', [])).toBe(true);
    expect(isPlayerTurn('w', ['e2e4'])).toBe(false);
  });

  it('random target is always a complete saved line', () => {
    const lines = new Set(LINES.map((l) => sanLine(l).map((m) => m.uci).join(' ')));
    for (const r of [0, 0.13, 0.37, 0.5, 0.78, 0.999]) {
      const t = randomTargetLine(trie, () => r);
      expect(lines.has(t!.join(' '))).toBe(true);
    }
  });
});
