import { Chess } from 'chess.js';
import type { MoveRec } from './types';
import { uciOf } from './types';

export function newGame(): Chess {
  return new Chess();
}

export function cloneAtFen(fen: string): Chess {
  return new Chess(fen);
}

/** Replay a UCI list from the start position; throws on illegal move. */
export function replayUci(ucis: string[]): { chess: Chess; moves: MoveRec[] } {
  const chess = new Chess();
  const moves: MoveRec[] = [];
  for (const uci of ucis) {
    moves.push(applyUci(chess, uci));
  }
  return { chess, moves };
}

export function applyUci(chess: Chess, uci: string): MoveRec {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  const m = chess.move({ from, to, promotion });
  return {
    san: m.san,
    uci: uciOf(m.from, m.to, (m as { promotion?: string }).promotion ?? promotion ?? null),
    from: m.from,
    to: m.to,
    promotion: (m as { promotion?: string }).promotion ?? promotion ?? null,
    fen: m.after,
    color: m.color as 'w' | 'b',
    flags: m.flags,
  };
}

/** Try a UCI move without mutating on failure. Returns MoveRec or null. */
export function tryUci(chess: Chess, uci: string): MoveRec | null {
  const snapshot = chess.fen();
  try {
    return applyUci(chess, uci);
  } catch {
    chess.load(snapshot);
    return null;
  }
}

export function uciToSan(fen: string, uci: string): string | null {
  const chess = new Chess(fen);
  try {
    return applyUci(chess, uci).san;
  } catch {
    return null;
  }
}

/** Is `uci` a legal move in `fen`? And what is its SAN? */
export function legalMoveInfo(fen: string, uci: string): { san: string; rec: MoveRec } | null {
  const chess = new Chess(fen);
  const rec = tryUci(chess, uci);
  return rec ? { san: rec.san, rec } : null;
}

export function sideToMove(fen: string): 'w' | 'b' {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

/** Convert a verbose chess.js move object to MoveRec. */
export function verboseToRec(m: {
  san: string; from: string; to: string; color: string; flags: string;
  after: string; promotion?: string;
}): MoveRec {
  return {
    san: m.san,
    uci: uciOf(m.from, m.to, m.promotion ?? null),
    from: m.from,
    to: m.to,
    promotion: m.promotion ?? null,
    fen: m.after,
    color: m.color as 'w' | 'b',
    flags: m.flags,
  };
}
