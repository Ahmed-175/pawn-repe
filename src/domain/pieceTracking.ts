export interface BoardPieceLike {
  square: string;
  type: string;
  color: 'w' | 'b';
}

export interface TrackedPiece extends BoardPieceLike {
  id: string;
}

/**
 * Assign stable identities to the pieces of a new board position so React
 * keeps the same DOM node for a piece that merely moved — that is what lets
 * CSS transitions animate it. Matching order:
 *  1. the piece that just moved (from -> to), including promotion;
 *  2. the rook in a castling move;
 *  3. pieces still on their previous square;
 *  4. any remaining piece of the same type/color;
 *  5. genuinely new pieces get fresh ids.
 * Captured pieces simply disappear (their ids are not reused).
 */
// Monotonic across all calls: fresh ids must never collide with ids issued
// earlier, or React reuses a vanished piece's DOM node for a different piece
// and animates it across the board.
let freshCounter = 0;
const freshId = () => `new-${++freshCounter}`;

export function trackPieces(
  prev: TrackedPiece[],
  next: BoardPieceLike[],
  lastMove: { from: string; to: string } | null,
): TrackedPiece[] {
  const used = new Set<string>();
  const idBySquare = new Map(prev.map((p) => [p.square, p.id]));
  const pieceBySquare = new Map(prev.map((p) => [p.square, p]));
  const result = new Map<string, string>(); // square -> id

  const take = (square: string): string | undefined => {
    const id = idBySquare.get(square);
    if (id && !used.has(id)) {
      used.add(id);
      return id;
    }
    return undefined;
  };

  // 1) Moved piece (covers promotion: same pawn id, new type at destination).
  if (lastMove) {
    const movedPrev = pieceBySquare.get(lastMove.from);
    const destNext = next.find((p) => p.square === lastMove.to);
    if (movedPrev && destNext && movedPrev.color === destNext.color) {
      const id = take(lastMove.from);
      if (id) result.set(lastMove.to, id);
      // 2) Castling rook.
      if (movedPrev.type === 'k' && Math.abs(fileIdx(lastMove.from) - fileIdx(lastMove.to)) === 2) {
        const rank = lastMove.from[1];
        const kingside = fileIdx(lastMove.to) > fileIdx(lastMove.from);
        const rookFrom = (kingside ? 'h' : 'a') + rank;
        const rookTo = (kingside ? 'f' : 'd') + rank;
        const rid = take(rookFrom);
        if (rid) result.set(rookTo, rid);
      }
    }
  }

  // 3) Unmoved pieces keep their square's id.
  for (const p of next) {
    if (result.has(p.square)) continue;
    const prevAtSquare = pieceBySquare.get(p.square);
    if (prevAtSquare && prevAtSquare.type === p.type && prevAtSquare.color === p.color) {
      const id = take(p.square);
      if (id) result.set(p.square, id);
    }
  }

  // 4) Fallback: same type+color anywhere (e.g. after navigation/reset, or
  // when two moves of one piece were batched into a single render). Pick the
  // NEAREST unused candidate so identical pieces don't swap identities and
  // fly across the board.
  for (const p of next) {
    if (result.has(p.square)) continue;
    let best: TrackedPiece | undefined;
    let bestDist = Infinity;
    for (const q of prev) {
      if (used.has(q.id) || q.type !== p.type || q.color !== p.color) continue;
      const d = Math.abs(fileIdx(q.square) - fileIdx(p.square)) + Math.abs(rankIdx(q.square) - rankIdx(p.square));
      if (d < bestDist) {
        bestDist = d;
        best = q;
      }
    }
    if (best) {
      used.add(best.id);
      result.set(p.square, best.id);
    }
  }

  // 5) Fresh ids for the rest.
  return next.map((p) => ({
    ...p,
    id: result.get(p.square) ?? freshId(),
  }));
}

function fileIdx(square: string): number {
  return square.charCodeAt(0) - 97; // a=0
}

function rankIdx(square: string): number {
  return square.charCodeAt(1) - 49; // '1'=0
}
