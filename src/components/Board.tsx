import { Chess } from 'chess.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { trackPieces, type TrackedPiece } from '../domain/pieceTracking';
import { coordsToSquare, dragTransform, pieceTransform, squareCoords, squareIsLight } from '../domain/boardGeometry';
import type { Settings } from '../settings';
import { BOARD_THEMES, pieceUrl } from '../settings';

export interface BoardProps {
  fen: string;
  orientation: 'w' | 'b';
  settings: Settings;
  /** Which color the user may move ('w'|'b'), 'either' for free play, null = locked. */
  movableColor: 'w' | 'b' | 'either' | null;
  /** Called with a UCI move. Return/resolve false if rejected (e.g. wrong training move). */
  onMove?: (uci: string) => boolean | void | Promise<boolean | void>;
  /** Called when a drag/click targets a square that is not a legal chess move. */
  onIllegalMove?: () => void;
  lastMove?: { from: string; to: string } | null;
  /** Extra squares to highlight (red), e.g. wrong-move feedback. */
  errorSquares?: string[];
  disabled?: boolean;
}

type PieceOnSquare = { square: string; type: string; color: 'w' | 'b' };

export function Board(props: BoardProps) {
  const { fen, orientation, settings, movableColor, onMove, onIllegalMove, lastMove, errorSquares, disabled } = props;
  const theme = BOARD_THEMES[settings.boardTheme];
  const containerRef = useRef<HTMLDivElement>(null);

  const chess = useMemo(() => new Chess(fen), [fen]);
  const pieces: PieceOnSquare[] = useMemo(() => {
    const out: PieceOnSquare[] = [];
    for (const row of chess.board()) {
      for (const cell of row) {
        if (cell) out.push({ square: cell.square, type: cell.type, color: cell.color as 'w' | 'b' });
      }
    }
    return out;
  }, [chess]);

  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; startX: number; startY: number; x: number; y: number; boardSize: number } | null>(null);
  const [promoPending, setPromoPending] = useState<{ from: string; to: string } | null>(null);

  // Stable piece identities for smooth movement animation. Computed during
  // render (state adjustment pattern) so the very first render of a new
  // position already carries the moved piece's identity — the DOM node is
  // reused and the CSS transform transition animates it. (Doing this in an
  // effect was the cause of abrupt jumps: the first render remounted the
  // piece at its destination.)
  const [tracked, setTracked] = useState<{ fen: string; pieces: TrackedPiece[]; orientation: 'w' | 'b'; suppressAnim: boolean }>(() => ({
    fen: '',
    pieces: [],
    orientation,
    suppressAnim: true,
  }));
  if (tracked.fen !== fen || tracked.orientation !== orientation) {
    setTracked({
      fen,
      orientation,
      // Flipping the board changes every transform; pieces must teleport to
      // their mirrored squares, not fly across the board.
      suppressAnim: tracked.orientation !== orientation,
      pieces: tracked.fen !== fen ? trackPieces(tracked.pieces, pieces, lastMove ?? null) : tracked.pieces,
    });
  }
  useEffect(() => {
    if (tracked.suppressAnim) setTracked((t) => (t.suppressAnim ? { ...t, suppressAnim: false } : t));
  }, [tracked.suppressAnim]);
  const trackedPieces = tracked.fen === fen ? tracked.pieces : pieces.map((p, i) => ({ ...p, id: `init-${i}-${p.square}` }));

  const legalTargets = useMemo(() => {
    if (!selected) return new Map<string, { san: string; flags: string; promotion?: string }[]>();
    const map = new Map<string, { san: string; flags: string; promotion?: string }[]>();
    for (const m of chess.moves({ square: selected as never, verbose: true })) {
      const arr = map.get(m.to) ?? [];
      arr.push(m);
      map.set(m.to, arr);
    }
    return map;
  }, [selected, chess]);

  const checkSquare = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    const board = chess.board();
    for (const row of board) for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === turn) return cell.square;
    }
    return null;
  }, [chess]);

  function squareFromCoords(px: number, py: number, rect: DOMRect): string {
    const x = Math.floor((px / rect.width) * 8);
    const y = Math.floor((py / rect.height) * 8);
    return coordsToSquare(x, y, orientation);
  }

  function squareFromEvent(e: React.PointerEvent): string {
    const el = containerRef.current;
    if (!el) return '';
    const rect = el.getBoundingClientRect();
    return squareFromCoords(e.clientX - rect.left, e.clientY - rect.top, rect);
  }

  function canMoveFrom(square: string): boolean {
    if (disabled || !movableColor) return false;
    const piece = pieces.find((p) => p.square === square);
    if (!piece) return false;
    if (movableColor !== 'either' && piece.color !== movableColor) return false;
    return piece.color === chess.turn();
  }

  function attemptMove(from: string, to: string): boolean {
    const candidates = chess.moves({ square: from as never, verbose: true }).filter((m) => m.to === to);
    if (candidates.length === 0) {
      // Not a legal chess move: the piece simply settles back (drag already
      // cleared by the caller) and the parent may show a subtle message.
      onIllegalMove?.();
      return false;
    }
    const isPromo = candidates.some((m) => (m as { promotion?: string }).promotion !== undefined);
    if (isPromo) {
      setPromoPending({ from, to });
      return true;
    }
    const uci = from + to;
    const result = onMove?.(uci);
    if (result === false) {
      // Rejected by the parent (e.g. legal but not in the training
      // repertoire): piece settles back, parent gives feedback.
      return false;
    }
    setSelected(null);
    return true;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (disabled || promoPending) return;
    const square = squareFromEvent(e);
    if (!square) return;
    // Click on a legal target while something is selected (click-to-move).
    if (selected && selected !== square && legalTargets.has(square)) {
      attemptMove(selected, square);
      return;
    }
    if (canMoveFrom(square)) {
      setSelected(square);
      const rect = containerRef.current!.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      setDrag({ from: square, startX: px, startY: py, x: px, y: py, boardSize: rect.width });
      dragRef.current = { from: square, startX: px, startY: py, x: px, y: py, boardSize: rect.width };
    } else {
      setSelected(null);
    }
  }

  // Drag tracking lives on the WINDOW while a drag is active. No pointer
  // capture (retargeting events onto square elements that re-render every
  // move was fragile), and refs instead of closures so handlers never see
  // stale state.
  const dragRef = useRef<typeof drag>(null);
  const attemptRef = useRef(attemptMove);
  attemptRef.current = attemptMove;
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onMoveEv = (e: PointerEvent) => {
      const cur = dragRef.current;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!cur || !rect) return;
      const next = { ...cur, x: e.clientX - rect.left, y: e.clientY - rect.top };
      dragRef.current = next;
      setDrag(next);
    };
    const onUpEv = (e: PointerEvent) => {
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!cur) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const square = squareFromCoords(e.clientX - rect.left, e.clientY - rect.top, rect);
      if (square && square !== cur.from) attemptRef.current(cur.from, square);
    };
    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUpEv);
    return () => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUpEv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  return (
    <div
      ref={containerRef}
      className="board"
      onPointerDown={onPointerDown}
      style={{ touchAction: 'none' }}
    >
      {/* square backgrounds */}
      {Array.from({ length: 64 }, (_, i) => {
        const x = i % 8;
        const y = Math.floor(i / 8);
        const square = coordsToSquare(x, y, orientation);
        const light = squareIsLight(square);
        return (
          <div
            key={square}
            className="board-square"
            style={{
              left: `${x * 12.5}%`, top: `${y * 12.5}%`,
              background: light ? theme.light : theme.dark,
            }}
          >
            {settings.showCoords && x === 0 && (
              <span className="coord coord-rank" style={{ color: light ? theme.dark : theme.light }}>{square[1]}</span>
            )}
            {settings.showCoords && y === 7 && (
              <span className="coord coord-file" style={{ color: light ? theme.dark : theme.light }}>{square[0]}</span>
            )}
          </div>
        );
      })}

      {/* last-move highlight */}
      {lastMove && [lastMove.from, lastMove.to].map((sq) => {
        const { x, y } = squareCoords(sq, orientation);
        return <div key={`lm-${sq}`} className="board-hl board-hl-last" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }} />;
      })}

      {/* check highlight */}
      {checkSquare && (() => {
        const { x, y } = squareCoords(checkSquare, orientation);
        return <div className="board-hl board-hl-check" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }} />;
      })()}

      {/* error highlight */}
      {(errorSquares ?? []).map((sq) => {
        const { x, y } = squareCoords(sq, orientation);
        return <div key={`err-${sq}`} className="board-hl board-hl-error" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }} />;
      })}

      {/* selected + legal targets */}
      {selected && (() => {
        const { x, y } = squareCoords(selected, orientation);
        return <div className="board-hl board-hl-selected" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }} />;
      })()}
      {[...legalTargets.entries()].map(([sq, moves]) => {
        const { x, y } = squareCoords(sq, orientation);
        const capture = moves[0].flags.includes('c') || moves[0].flags.includes('e');
        return (
          <div key={`dot-${sq}`} className="board-hl" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }}>
            <div className={capture ? 'hint-ring' : 'hint-dot'} />
          </div>
        );
      })}

      {/* pieces: keyed by stable identity and ALWAYS positioned by transform
          (idle, dragged, and landing alike) so the browser animates on the
          compositor and the release never switches positioning mode. */}
      {trackedPieces.map((p) => {
        const isDragged = drag !== null && drag.from === p.square;
        return (
          <img
            key={p.id}
            className={`board-piece${isDragged ? ' dragging' : ''}`}
            src={pieceUrl(settings.pieceSet, p.color, p.type)}
            alt=""
            draggable={false}
            style={{
              transform: isDragged
                ? dragTransform(p.square, orientation, drag.boardSize, drag.x - drag.startX, drag.y - drag.startY)
                : pieceTransform(p.square, orientation),
              transition: tracked.suppressAnim ? 'none' : undefined,
            }}
          />
        );
      })}

      {/* promotion picker */}
      {promoPending && (
        <div className="promo-overlay">
          <div className="promo-box">
            {(['q', 'r', 'b', 'n'] as const).map((t) => (
              <button
                key={t}
                className="promo-btn"
                onClick={() => {
                  const { from, to } = promoPending;
                  setPromoPending(null);
                  const result = onMove?.(from + to + t);
                  if (result !== false) setSelected(null);
                }}
              >
                <img src={pieceUrl(settings.pieceSet, chess.turn(), t)} alt={t} draggable={false} />
              </button>
            ))}
            <button className="promo-btn promo-cancel" onClick={() => setPromoPending(null)}>✕</button>
          </div>
        </div>
      )}

    </div>
  );
}
