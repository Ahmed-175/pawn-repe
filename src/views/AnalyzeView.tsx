import { Chess } from 'chess.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineLine, Repertoire } from '../domain/types';
import { Board } from '../components/Board';
import { EvalBar } from '../components/EvalBar';
import { MoveList, NavButtons } from '../components/MoveList';
import { useNavKeys } from '../components/useNavKeys';
import { analyzePosition, formatScore } from '../engine/stockfish';
import { replayUci, tryUci } from '../domain/chessUtils';
import type { Settings } from '../settings';
import type { PawnApi } from '../storage/api';
import { playSound, soundForMove } from '../sound/sound';

export function AnalyzeView({
  api,
  repertoires,
  settings,
  updateSettings,
  notify,
}: {
  api: PawnApi;
  repertoires: Repertoire[];
  settings: Settings;
  updateSettings: (p: Partial<Settings>) => void;
  notify: (m: string) => void;
}) {
  const [path, setPath] = useState<string[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [lines, setLines] = useState<EngineLine[]>([]);
  const [engineBusy, setEngineBusy] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [saveRepId, setSaveRepId] = useState<string>(repertoires[0]?.id ?? '');
  const [showEval, setShowEval] = useState(settings.showEvalBar);
  const [showMoves, setShowMoves] = useState(settings.showEngineMoves);
  const requestId = useRef(0);
  const [illegalNotice, setIllegalNotice] = useState(false);
  const illegalTimer = useRef<number | null>(null);
  function showIllegal() {
    setIllegalNotice(true);
    if (illegalTimer.current) clearTimeout(illegalTimer.current);
    illegalTimer.current = window.setTimeout(() => setIllegalNotice(false), 1600);
  }

  const shownPath = path.slice(0, viewPly);
  const { chess, moves } = useMemo(() => {
    try { return replayUci(shownPath); }
    catch { return { chess: new Chess(), moves: [] }; }
  }, [shownPath.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const fullMoves = useMemo(() => {
    try { return replayUci(path).moves; }
    catch { return []; }
  }, [path.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const engineOn = showEval || showMoves;

  useEffect(() => {
    if (!engineOn) { setLines([]); return; }
    const myId = ++requestId.current;
    setEngineBusy(true);
    setEngineError(null);
    const timer = setTimeout(async () => {
      try {
        const result = await analyzePosition(chess.fen(), settings.engineDepth);
        if (requestId.current === myId) {
          setLines(result);
          setEngineBusy(false);
        }
      } catch (e) {
        if (requestId.current === myId) {
          setEngineError(e instanceof Error ? e.message : String(e));
          setLines([]);
          setEngineBusy(false);
        }
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [chess.fen(), settings.engineDepth, engineOn]);

  function handleMove(uci: string): boolean {
    // Truncate any "future" beyond the viewed ply, then append.
    const base = path.slice(0, viewPly);
    const rec = tryUci(new Chess(replayUci(base).chess.fen()), uci);
    if (!rec) { return false; }
    const after = replayUci([...base, uci]).chess;
    playSound(soundForMove(rec, after.inCheck(), after.isCheckmate()));
    const next = [...base, uci];
    setPath(next);
    setViewPly(next.length);
    return true;
  }

  const lastMove = shownPath.length
    ? { from: shownPath[shownPath.length - 1].slice(0, 2), to: shownPath[shownPath.length - 1].slice(2, 4) }
    : null;

  async function saveLine() {
    if (!saveRepId) { notify('Create a repertoire first (Library).'); return; }
    if (path.length === 0) { notify('Play some moves first, then save the line.'); return; }
    const recs = (() => { try { return replayUci(path).moves; } catch { return []; } })();
    if (recs.length === 0) { notify('Nothing to save.'); return; }
    await api.addLine(saveRepId, recs);
    notify('Line saved to your repertoire.');
  }

  useNavKeys({
    first: () => setViewPly(0),
    prev: () => setViewPly((v) => Math.max(0, v - 1)),
    next: () => setViewPly((v) => Math.min(path.length, v + 1)),
    last: () => setViewPly(path.length),
    flip: () => setOrientation((o) => (o === 'w' ? 'b' : 'w')),
  });

  const best = lines[0] ?? null;

  return (
    <div className="view split-view">
      <div className="board-area">
        <div className="board-row">
          {showEval && <EvalBar line={best} orientation={orientation} />}
          <div className="board-col">
            <div className="player-row">
              <span>Analysis</span>
              {engineBusy && <span className="thinking">Stockfish thinking…</span>}
              {!engineOn && <span className="muted small">engine hidden</span>}
            </div>
            <Board
              fen={chess.fen()}
              orientation={orientation}
              settings={settings}
              movableColor="either"
              onMove={handleMove}
              onIllegalMove={showIllegal}
              lastMove={lastMove}
            />
            <div className="board-notice">{illegalNotice ? 'Illegal move' : ''}</div>
            <div className="board-controls">
              <NavButtons
                onFirst={() => setViewPly(0)}
                onPrev={() => setViewPly(Math.max(0, viewPly - 1))}
                onNext={() => setViewPly(Math.min(path.length, viewPly + 1))}
                onLast={() => setViewPly(path.length)}
                disabledFirst={viewPly === 0}
                disabledPrev={viewPly === 0}
                disabledNext={viewPly >= path.length}
                disabledLast={viewPly >= path.length}
              />
              <button className="btn" onClick={() => setOrientation(orientation === 'w' ? 'b' : 'w')}>Flip</button>
              <button
                className="btn"
                onClick={() => { setPath([]); setViewPly(0); }}
                disabled={path.length === 0}
              >
                New analysis
              </button>
            </div>
          </div>
        </div>
      </div>

      <aside className="side-panel">
        <div className="panel-section">
          <h3>
            Engine · Stockfish
            <span className="engine-toggles">
              <button className={`chip${showEval ? ' on' : ''}`} onClick={() => { setShowEval(!showEval); updateSettings({ showEvalBar: !showEval }); }} title="Toggle evaluation bar">Eval bar</button>
              <button className={`chip${showMoves ? ' on' : ''}`} onClick={() => { setShowMoves(!showMoves); updateSettings({ showEngineMoves: !showMoves }); }} title="Toggle best-move list">Top moves</button>
            </span>
          </h3>
          <label className="field inline">
            <span>Depth</span>
            <select value={settings.engineDepth} onChange={(e) => updateSettings({ engineDepth: parseInt(e.target.value, 10) })}>
              {[12, 14, 16, 18, 20, 22, 24].map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          {engineError && <p className="muted small engine-error">{engineError}</p>}
          {engineOn && !engineError && (
            showMoves ? (
              <div className="engine-lines">
                {lines.length === 0 && <p className="muted small">Waiting for engine…</p>}
                {lines.map((l) => (
                  <button
                    key={l.multipv}
                    className="engine-line"
                    onClick={() => l.pvUci[0] && handleMove(l.pvUci[0])}
                    title="Play this move"
                  >
                    <span className="engine-score">{formatScore(l)}</span>
                    <span className="engine-pv">{l.pvSan.slice(0, 4).join(' ')}</span>
                    <span className="muted small">d{l.depth}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted small">Top moves hidden. Evaluation: <strong>{best ? formatScore(best) : '…'}</strong></p>
            )
          )}
        </div>

        <div className="panel-section grow">
          <h3>Moves</h3>
          <MoveList moves={fullMoves} currentPly={viewPly} onJump={setViewPly} />
        </div>

        <div className="panel-section save-box">
          <h3>Save this line</h3>
          <label className="field">
            <span>Repertoire</span>
            <select value={saveRepId} onChange={(e) => setSaveRepId(e.target.value)}>
              {repertoires.length === 0 && <option value="">No repertoires</option>}
              {repertoires.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <button className="btn primary wide" onClick={saveLine} disabled={path.length === 0}>
            Save line to repertoire
          </button>
          <p className="muted small">Only saved when you ask. Engine suggestions are never added automatically.</p>
        </div>
      </aside>
    </div>
  );
}
