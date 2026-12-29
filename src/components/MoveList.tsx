import type { MoveRec } from '../domain/types';

/** Horizontal SAN list for the current path; click a move to jump. */
export function MoveList({
  moves,
  currentPly,
  onJump,
}: {
  moves: MoveRec[];
  currentPly: number; // number of moves currently shown (1-based position)
  onJump: (plyCount: number) => void;
}) {
  if (moves.length === 0) {
    return <div className="movelist empty">No moves yet. Play a move on the board.</div>;
  }
  const rows: { no: number; white?: MoveRec; black?: MoveRec }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ no: i / 2 + 1, white: moves[i], black: moves[i + 1] });
  }
  const cell = (rec: MoveRec | undefined, idx: number) => {
    if (!rec) return <span className="mv-empty">·</span>;
    const active = currentPly === idx + 1;
    return (
      <button
        className={`mv-san${active ? ' active' : ''}`}
        onClick={() => onJump(idx + 1)}
      >
        {rec.san}
      </button>
    );
  };
  return (
    <div className="movelist">
      {rows.map((r) => (
        <div key={r.no} className="mv-row">
          <span className="mv-no">{r.no}.</span>
          {cell(r.white, (r.no - 1) * 2)}
          {cell(r.black, (r.no - 1) * 2 + 1)}
        </div>
      ))}
    </div>
  );
}

export function NavButtons({
  onFirst, onPrev, onNext, onLast, disabledFirst, disabledPrev, disabledNext, disabledLast,
}: {
  onFirst: () => void; onPrev: () => void; onNext: () => void; onLast: () => void;
  disabledFirst?: boolean; disabledPrev?: boolean; disabledNext?: boolean; disabledLast?: boolean;
}) {
  return (
    <div className="nav-buttons">
      <button onClick={onFirst} disabled={disabledFirst} title="Start">|◀</button>
      <button onClick={onPrev} disabled={disabledPrev} title="Back">◀</button>
      <button onClick={onNext} disabled={disabledNext} title="Forward">▶</button>
      <button onClick={onLast} disabled={disabledLast} title="End">▶|</button>
    </div>
  );
}
