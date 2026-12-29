import { describe, expect, it } from 'vitest';
import { parsePgn, trieToPgn } from '../src/domain/pgn';
import { buildTrie } from '../src/domain/tree';
import { sanLine } from '../src/seed';
import type { TreeNode } from '../src/domain/types';

const SAMPLE = `[Event "Test Game"]
[Site "Pawn tests"]
[White "Alice"]
[Black "Bob"]
[Result "*"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 (4... Nc6 5. Nc3 e6) 5. Nc3 a6 *
`;

describe('PGN import', () => {
  it('parses mainline and variations into separate lines sharing a prefix', () => {
    const games = parsePgn(SAMPLE);
    expect(games).toHaveLength(1);
    expect(games[0].headers.White).toBe('Alice');
    const lines = games[0].lines;
    // mainline + one variation
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const sans = lines.map((l) => l.map((m) => m.san).join(' '));
    expect(sans.some((s) => s.includes('Nc6') && s.includes('e6'))).toBe(true);
    expect(sans.some((s) => s.includes('a6'))).toBe(true);
    // Variation shares prefix up to 4.Nxd4 Nf6 then diverges: ...Nc6 instead of Nc3? No:
    // variation replaces 5.Nc3, so prefix includes Nf6 and then Nc6.
    const varLine = games[0].lines.find((l) => l.some((m) => m.san === 'Nc6'));
    expect(varLine).toBeDefined();
    expect(varLine!.map((m) => m.san).slice(0, 7)).toEqual(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4']);
  });

  it('handles multiple games, comments and NAGs', () => {
    const text = `1. d4 d5 2. c4 $1 {Queen's Gambit} e6 *\n\n1. e4 e5 2. Nf3 Nc6 1-0`;
    const games = parsePgn(text);
    expect(games.length).toBe(2);
    expect(games[0].lines[0].map((m) => m.san).join(' ')).toBe('d4 d5 c4 e6');
    expect(games[1].lines[0].map((m) => m.san).join(' ')).toBe('e4 e5 Nf3 Nc6');
  });

  it('rejects illegal moves', () => {
    expect(() => parsePgn('1. e4 e5 2. Nf3 Qxh2# extra *')).toThrow();
  });
});

describe('PGN export', () => {
  it('round-trips a tree with branches through parse', () => {
    const nodes: TreeNode[] = [];
    let c = 0;
    const add = (repId: string, sans: string[]) => {
      const recs = sanLine(sans);
      let parentId: string | null = null;
      recs.forEach((rec, i) => {
        let node = nodes.find((n) => n.parentId === parentId && n.uci === rec.uci);
        if (!node) {
          node = {
            id: `n${++c}`, repertoireId: repId, parentId, san: rec.san, uci: rec.uci,
            from: rec.from, to: rec.to, promotion: rec.promotion, ply: i + 1, fen: rec.fen,
          };
          nodes.push(node);
        }
        parentId = node.id;
      });
    };
    add('r', ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']);
    add('r', ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6']);
    add('r', ['e4', 'c5', 'c3', 'Nf6']);

    const trie = buildTrie([nodes]);
    const pgn = trieToPgn(trie, { name: 'Sicilian Defense', openingName: 'Sicilian Defense' });
    expect(pgn).toContain('[Opening "Sicilian Defense"]');
    expect(pgn).toContain('('); // variations present

    const parsed = parsePgn(pgn);
    expect(parsed).toHaveLength(1);
    const parsedSans = parsed[0].lines.map((l) => l.map((m) => m.san).join(' '));
    expect(parsedSans).toContain('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6');
    expect(parsedSans).toContain('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6');
    expect(parsedSans).toContain('e4 c5 c3 Nf6');
  });

  it('exports Black-to-move variation numbering correctly', () => {
    const nodes: TreeNode[] = [];
    let c = 0;
    const add = (sans: string[]) => {
      const recs = sanLine(sans);
      let parentId: string | null = null;
      recs.forEach((rec, i) => {
        let node = nodes.find((n) => n.parentId === parentId && n.uci === rec.uci);
        if (!node) {
          node = {
            id: `n${++c}`, repertoireId: 'r', parentId, san: rec.san, uci: rec.uci,
            from: rec.from, to: rec.to, promotion: rec.promotion, ply: i + 1, fen: rec.fen,
          };
          nodes.push(node);
        }
        parentId = node.id;
      });
    };
    add(['e4', 'c5', 'Nf3', 'd6']);
    add(['e4', 'c5', 'Nf3', 'Nc6']);
    const pgn = trieToPgn(buildTrie([nodes]), { name: 'T' });
    // Alternative Black move inside a variation must carry its number: "2... Nc6"
    expect(pgn).toMatch(/2\.\.\. Nc6/);
  });
});
