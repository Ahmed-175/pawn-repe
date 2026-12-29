import type { EngineLine } from '../domain/types';
import { evalWhiteFraction, formatScore } from '../engine/stockfish';

export function EvalBar({ line, orientation }: { line: EngineLine | null; orientation: 'w' | 'b' }) {
  const fracWhite = line ? evalWhiteFraction(line) : 0.5;
  // Bar: white portion at bottom for White orientation (like reference screenshots).
  const whiteHeightPct = fracWhite * 100;
  const heightFromBottom = orientation === 'w' ? whiteHeightPct : 100 - whiteHeightPct;
  return (
    <div className="evalbar-wrap" title={line ? formatScore(line) : ''}>
      <div className="evalbar">
        <div className="evalbar-black" />
        <div className="evalbar-white" style={{ height: `${heightFromBottom}%` }} />
      </div>
      <div className="evalbar-score">{line ? formatScore(line) : '…'}</div>
    </div>
  );
}
