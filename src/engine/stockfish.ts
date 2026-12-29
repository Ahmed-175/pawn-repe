import { Chess } from 'chess.js';
import type { EngineLine } from '../domain/types';
import { getApi } from '../storage/api';
import { sideToMove } from '../domain/chessUtils';

/**
 * Renderer-side Stockfish wrapper. The UCI process lives in the Electron
 * main process; here we only convert its raw lines into display lines:
 * scores flipped to White's perspective, PVs converted to SAN.
 */
export async function analyzePosition(fen: string, depth: number): Promise<EngineLine[]> {
  const api = getApi();
  const raw = await api.engineAnalyze(fen, depth);
  const sign = sideToMove(fen) === 'w' ? 1 : -1;

  const lines: EngineLine[] = raw.map((l) => {
    const chess = new Chess(fen);
    const pvSan: string[] = [];
    for (const uci of l.pvUci) {
      try {
        const m = chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.length > 4 ? uci[4] : undefined,
        });
        pvSan.push(m.san);
      } catch {
        break;
      }
    }
    return {
      multipv: l.multipv,
      depth: l.depth,
      scoreCp: l.scoreCp !== null && l.scoreCp !== undefined ? sign * l.scoreCp : null,
      mate: l.mate !== null && l.mate !== undefined ? sign * l.mate : null,
      pvUci: l.pvUci,
      pvSan,
      pawns: null,
    };
  });
  return lines.filter((l) => l.pvSan.length > 0).sort((a, b) => a.multipv - b.multipv);
}

export function formatScore(line: EngineLine): string {
  if (line.mate !== null) {
    if (line.mate === 0) return '0.00';
    return line.mate > 0 ? `M${line.mate}` : `-M${Math.abs(line.mate)}`;
  }
  if (line.scoreCp !== null) {
    const v = line.scoreCp / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }
  return '—';
}

/** White's share 0..1 for the evaluation bar (sigmoid of centipawns). */
export function evalWhiteFraction(line: EngineLine): number {
  let cp: number;
  if (line.mate !== null) {
    if (line.mate > 0) return 1;
    if (line.mate < 0) return 0;
    cp = 0;
  } else {
    cp = line.scoreCp ?? 0;
  }
  return 0.5 + 0.5 * Math.tanh(cp / 900);
}
