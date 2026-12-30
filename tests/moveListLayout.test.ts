import { describe, expect, it } from 'vitest';
import type { TreeNode } from '../src/domain/types';
import { buildMoveRows, buildMoveTokens, firstChildPath } from '../src/domain/moveListLayout';

let seq = 0;
function node(parentId: string | null, san: string, uci: string, ply: number): TreeNode {
  return {
    id: `n${++seq}`, repertoireId: 'r1', parentId, san, uci,
    from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: null, ply, fen: '',
  };
}

/** 1. e4 e5 2. Nf3 Nc6 (main) with 1...c5 alt, 2. Nf3 in the alt, and a
 *  nested 2. d4 alternative inside the Sicilian line. */
function sampleTree() {
  seq = 0;
  const e4 = node(null, 'e4', 'e2e4', 1);
  const e5 = node(e4.id, 'e5', 'e7e5', 2);
  const nf3 = node(e5.id, 'Nf3', 'g1f3', 3);
  const nc6 = node(nf3.id, 'Nc6', 'b8c6', 4);
  const c5 = node(e4.id, 'c5', 'c7c5', 2);
  const nf3Alt = node(c5.id, 'Nf3', 'g1f3', 3);
  const d4 = node(c5.id, 'd4', 'd2d4', 3);
  return { nodes: [e4, e5, nf3, nc6, c5, nf3Alt, d4], e4, e5, nf3, nc6, c5, nf3Alt, d4 };
}

const MAIN = ['e2e4', 'e7e5', 'g1f3', 'b8c6'];
const compact = (nodes: TreeNode[], path: string[]) =>
  buildMoveTokens(nodes, path).map((t) => (t.kind === 'move' ? `${t.depth}:${t.san}` : t.san));

describe('move list layout', () => {
  it('plain main line becomes 1. e4 e5 / 2. Nf3 Nc6 rows with no parentheses', () => {
    seq = 0;
    const e4 = node(null, 'e4', 'e2e4', 1);
    const e5 = node(e4.id, 'e5', 'e7e5', 2);
    const nf3 = node(e5.id, 'Nf3', 'g1f3', 3);
    const nc6 = node(nf3.id, 'Nc6', 'b8c6', 4);
    const rows = buildMoveRows(buildMoveTokens([e4, e5, nf3, nc6], MAIN));
    expect(rows.map((r) => r.moveNumber)).toEqual([1, 2]);
    expect(rows[0].white.map((t) => t.san)).toEqual(['e4']);
    expect(rows[0].black.map((t) => t.san)).toEqual(['e5']);
    expect(rows[1].white.map((t) => t.san)).toEqual(['Nf3']);
    expect(rows[1].black.map((t) => t.san)).toEqual(['Nc6']);
  });

  it('alternatives render in parentheses right after the diverging main move', () => {
    const { nodes } = sampleTree();
    // On the main line: 1. e4 e5 (1…c5 (2. d4) 2. Nf3) 2. Nf3 Nc6
    expect(compact(nodes, MAIN)).toEqual([
      '0:e4', '0:e5', '(', '1:c5', '(', '2:d4', ')', '1:Nf3', ')', '0:Nf3', '0:Nc6',
    ]);
  });

  it('variation tokens attach to the row cell of the move they follow', () => {
    const { nodes } = sampleTree();
    const rows = buildMoveRows(buildMoveTokens(nodes, MAIN));
    expect(rows[0].black.map((t) => t.san)).toEqual(['e5', '(', 'c5', '(', 'd4', ')', 'Nf3', ')']);
    expect(rows[1].white.map((t) => t.san)).toEqual(['Nf3']);
    expect(rows[1].black.map((t) => t.san)).toEqual(['Nc6']);
  });

  it('marks the move under the cursor, including inside variations', () => {
    const { nodes } = sampleTree();
    const tokens = buildMoveTokens(nodes, ['e2e4', 'c7c5', 'd2d4']);
    const current = tokens.filter((t) => t.isCurrent);
    expect(current).toHaveLength(1);
    expect(current[0].san).toBe('d4');
    expect(current[0].depth).toBeGreaterThan(0);
    expect(current[0].path).toEqual(['e2e4', 'c7c5', 'd2d4']);
  });

  it('numbers variation moves that start a line or a move pair', () => {
    const { nodes } = sampleTree();
    const tokens = buildMoveTokens(nodes, MAIN);
    const bySan = (san: string, depth: number) => tokens.find((t) => t.kind === 'move' && t.san === san && t.depth === depth)!;
    expect(bySan('c5', 1).showNumber).toBe(true); // 1…c5 after '('
    expect(bySan('Nf3', 1).showNumber).toBe(true); // 2. Nf3 after Black's move in the variation
    expect(bySan('d4', 2).showNumber).toBe(true); // 2. d4 after '('
    expect(bySan('e4', 0).showNumber).toBe(false); // main-line number lives in the row gutter
  });

  it('every token carries a jump path to its own position', () => {
    const { nodes } = sampleTree();
    const tokens = buildMoveTokens(nodes, MAIN);
    for (const t of tokens) {
      if (t.kind !== 'move') continue;
      expect(t.path).toHaveLength(t.ply);
    }
    const altNf3 = tokens.find((t) => t.san === 'Nf3' && t.depth === 1)!;
    expect(altNf3.path).toEqual(['e2e4', 'c7c5', 'g1f3']);
  });

  it('empty tree yields no tokens and no rows', () => {
    expect(buildMoveTokens([], [])).toEqual([]);
    expect(buildMoveRows([])).toEqual([]);
    expect(firstChildPath([])).toEqual([]);
  });

  it('firstChildPath walks the first-PLAYED child at every position (main line)', () => {
    const { nodes } = sampleTree();
    // Insertion order: e5 was played before c5, Nf3 before d4 — that is the main line.
    expect(firstChildPath(nodes)).toEqual(MAIN);
  });
});
