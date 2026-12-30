import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  FILES,
  RANKS,
  coordsToSquare,
  dragTransform,
  pieceTransform,
  squareCoords,
  squareFromPixel,
} from '../src/domain/boardGeometry';
import { trackPieces, type TrackedPiece } from '../src/domain/pieceTracking';

describe('board geometry (both orientations)', () => {
  it('square <-> coords are exact inverses for all 64 squares', () => {
    for (const orientation of ['w', 'b'] as const) {
      for (const f of FILES) {
        for (const r of RANKS) {
          const sq = f + r;
          const { x, y } = squareCoords(sq, orientation);
          expect(coordsToSquare(x, y, orientation), `${sq}/${orientation}`).toBe(sq);
        }
      }
    }
  });

  it('corners map to the expected display corners', () => {
    expect(squareCoords('a8', 'w')).toEqual({ x: 0, y: 0 });
    expect(squareCoords('h1', 'w')).toEqual({ x: 7, y: 7 });
    expect(squareCoords('a8', 'b')).toEqual({ x: 7, y: 7 });
    expect(squareCoords('h1', 'b')).toEqual({ x: 0, y: 0 });
    expect(coordsToSquare(0, 0, 'b')).toBe('h1');
    expect(coordsToSquare(8, 0, 'w')).toBe('');
  });

  it('drag transform is a plain pixel translate from the home square', () => {
    // Idle: pure square positioning in both orientations.
    expect(pieceTransform('e4', 'w')).toBe('translate(400%, 400%)');
    expect(pieceTransform('e4', 'b')).toBe('translate(300%, 300%)');
    // Board 640px => 80px squares. e4 in White orientation is file 4, row 4
    // from top-left (320, 320); a (+30, -12) pointer delta follows the grab.
    expect(dragTransform('e4', 'w', 640, 30, -12)).toBe('translate(350px, 308px)');
    // Zero delta = exactly the home square in pixels (no grab jump).
    expect(dragTransform('e4', 'w', 640, 0, 0)).toBe('translate(320px, 320px)');
    // Flipped: e4 from Black's view is file 3, row 3.
    expect(dragTransform('e4', 'b', 640, 0, 0)).toBe('translate(240px, 240px)');
    // Never the origin/corner unless the home square itself is the corner.
    expect(dragTransform('e2', 'w', 640, 0, 0)).toBe('translate(320px, 480px)');
  });

  it('squareFromPixel maps centers to squares in both orientations', () => {
    // 640px board => 80px squares. Center of e2 (white view): file 4, row-from-top 6.
    expect(squareFromPixel(360, 520, 640, 640, 'w')).toBe('e2');
    expect(squareFromPixel(360, 120, 640, 640, 'w')).toBe('e7');
    // Same physical point in Black orientation is the mirrored square (d7 / d2).
    expect(squareFromPixel(360, 520, 640, 640, 'b')).toBe('d7');
    expect(squareFromPixel(360, 120, 640, 640, 'b')).toBe('d2');
    // Corners.
    expect(squareFromPixel(0, 0, 640, 640, 'w')).toBe('a8');
    expect(squareFromPixel(639, 639, 640, 640, 'w')).toBe('h1');
    expect(squareFromPixel(0, 0, 640, 640, 'b')).toBe('h1');
    expect(squareFromPixel(639, 639, 640, 640, 'b')).toBe('a8');
  });

  it('squareFromPixel rejects points outside the board (cancelled drops)', () => {
    expect(squareFromPixel(-1, 100, 640, 640, 'w')).toBe('');
    expect(squareFromPixel(100, -5, 640, 640, 'b')).toBe('');
    expect(squareFromPixel(640, 100, 640, 640, 'w')).toBe('');
    expect(squareFromPixel(100, 640, 640, 640, 'w')).toBe('');
    expect(squareFromPixel(1000, 1000, 640, 640, 'b')).toBe('');
    expect(squareFromPixel(10, 10, 0, 0, 'w')).toBe('');
  });
});

function piecesOf(chess: Chess): { square: string; type: string; color: 'w' | 'b' }[] {
  const out: { square: string; type: string; color: 'w' | 'b' }[] = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell) out.push({ square: cell.square, type: cell.type, color: cell.color as 'w' | 'b' });
    }
  }
  return out;
}

describe('piece identity across a real game (both colors)', () => {
  it('the moved piece keeps its identity every ply; castling moves the rook', () => {
    const chess = new Chess();
    let tracked: TrackedPiece[] = trackPieces([], piecesOf(chess), null);
    const line = [
      'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6',
      'd4', 'exd4', 'e5', 'd5', 'exd6', 'O-O', 'c3', 'Nd7', 'a3', 'a6',
    ];
    for (const san of line) {
      const before = new Map(tracked.map((p) => [p.square, p]));
      const m = chess.move(san);
      tracked = trackPieces(tracked, piecesOf(chess), { from: m.from, to: m.to });

      const ids = tracked.map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length); // no duplicate keys

      const movedId = tracked.find((p) => p.square === m.to)?.id;
      expect(movedId, `${san}: identity at ${m.to}`).toBe(before.get(m.from)?.id);

      if (san === 'O-O' && m.color === 'w') {
        // White O-O: rook h1 -> f1 keeps its identity.
        expect(tracked.find((p) => p.square === 'f1')?.id).toBe(before.get('h1')?.id);
        expect(tracked.find((p) => p.square === 'g1')?.id).toBe(before.get('e1')?.id);
      }
      if (san === 'O-O' && m.color === 'b') {
        expect(tracked.find((p) => p.square === 'f8')?.id).toBe(before.get('h8')?.id);
        expect(tracked.find((p) => p.square === 'g8')?.id).toBe(before.get('e8')?.id);
      }
    }
  });

  it('a piece moving twice between renders keeps its identity (nearest match)', () => {
    const chess = new Chess();
    let tracked: TrackedPiece[] = trackPieces([], piecesOf(chess), null);
    const ePawnId = tracked.find((p) => p.square === 'e2')?.id;
    chess.move('e4');
    chess.move('e5'); // (with ...e5 in between omitted: identity is what matters)
    // undo to actual positions: replay properly
    const chess2 = new Chess();
    chess2.move('e4');
    chess2.move('a6');
    chess2.move('e5');
    tracked = trackPieces(tracked, piecesOf(chess2), { from: 'e4', to: 'e5' });
    expect(tracked.find((p) => p.square === 'e5')?.id).toBe(ePawnId);
    void chess;
  });

  it('fresh ids never collide across calls', () => {
    const a = trackPieces([], [{ square: 'a1', type: 'r', color: 'w' }], null);
    const b = trackPieces([], [{ square: 'h8', type: 'r', color: 'b' }], null);
    expect(a[0].id).not.toBe(b[0].id);
    const c = trackPieces([], [{ square: 'a1', type: 'r', color: 'w' }], null);
    expect(c[0].id).not.toBe(a[0].id);
    expect(c[0].id).not.toBe(b[0].id);
  });
});
