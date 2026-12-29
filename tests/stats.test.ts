import { describe, expect, it } from 'vitest';
import { trackPieces, type TrackedPiece } from '../src/domain/pieceTracking';
import {
  accuracyPercent,
  applyAttempt,
  avgResponseSeconds,
  lineKeyOf,
} from '../src/domain/stats';

function tp(id: string, square: string, type: string, color: 'w' | 'b'): TrackedPiece {
  return { id, square, type, color };
}

describe('piece tracking (animation identity)', () => {
  const prev: TrackedPiece[] = [
    tp('pawn-e2', 'e2', 'p', 'w'),
    tp('pawn-d7', 'd7', 'p', 'b'),
    tp('king-e1', 'e1', 'k', 'w'),
    tp('rook-h1', 'h1', 'r', 'w'),
    tp('knight-g1', 'g1', 'n', 'w'),
    tp('bishop-c1', 'c1', 'b', 'w'),
  ];

  it('keeps the moved piece identity (smooth slide)', () => {
    const next = prev
      .filter((p) => p.square !== 'e2')
      .map((p) => ({ square: p.square, type: p.type, color: p.color }))
      .concat([{ square: 'e4', type: 'p', color: 'w' as const }]);
    const tracked = trackPieces(prev, next, { from: 'e2', to: 'e4' });
    expect(tracked.find((p) => p.square === 'e4')?.id).toBe('pawn-e2');
  });

  it('moves the rook identity on castling', () => {
    const next = [
      { square: 'd7', type: 'p', color: 'b' as const },
      { square: 'g1', type: 'k', color: 'w' as const },
      { square: 'f1', type: 'r', color: 'w' as const },
      { square: 'g1x', type: 'n', color: 'w' as const }, // placeholder removed below
    ].filter((p) => p.square.length === 2).map((p) => ({ square: p.square, type: p.type, color: p.color }));
    const tracked = trackPieces(prev, next, { from: 'e1', to: 'g1' });
    expect(tracked.find((p) => p.square === 'g1')?.id).toBe('king-e1');
    expect(tracked.find((p) => p.square === 'f1')?.id).toBe('rook-h1');
  });

  it('keeps the pawn identity on promotion', () => {
    const prevP: TrackedPiece[] = [tp('pawn-e7', 'e7', 'p', 'w')];
    const tracked = trackPieces(prevP, [{ square: 'e8', type: 'q', color: 'w' }], { from: 'e7', to: 'e8' });
    expect(tracked[0].id).toBe('pawn-e7');
    expect(tracked[0].type).toBe('q');
  });

  it('does not reuse a captured piece identity', () => {
    // White knight g1 captures something on f3 (black pawn there in prev).
    const prevC: TrackedPiece[] = [tp('ng1', 'g1', 'n', 'w'), tp('bp-f3', 'f3', 'p', 'b')];
    const tracked = trackPieces(prevC, [{ square: 'f3', type: 'n', color: 'w' }], { from: 'g1', to: 'f3' });
    expect(tracked[0].id).toBe('ng1');
  });
});

describe('variation statistics', () => {
  it('counts appearances, successes, accuracy and average response', () => {
    let s = applyAttempt(null, 'r1', lineKeyOf(['e2e4']), { success: true, totalResponseMs: 4000, responseCount: 2 }, 1000);
    expect(s.appearances).toBe(1);
    expect(s.successes).toBe(1);
    expect(accuracyPercent(s)).toBe(100);
    expect(avgResponseSeconds(s)).toBe(2);

    s = applyAttempt(s, 'r1', lineKeyOf(['e2e4']), { success: false, totalResponseMs: 9000, responseCount: 3 }, 2000);
    expect(s.appearances).toBe(2);
    expect(s.successes).toBe(1);
    expect(accuracyPercent(s)).toBe(50);
    expect(avgResponseSeconds(s)).toBe(13 / 5);
  });

  it('handles no data', () => {
    const s = applyAttempt(null, 'r1', 'e2e4', { success: false, totalResponseMs: 0, responseCount: 0 }, 1);
    expect(accuracyPercent(s)).toBe(0);
    expect(avgResponseSeconds(s)).toBeNull();
  });
});
