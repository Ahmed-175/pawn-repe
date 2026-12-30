import { Chess } from 'chess.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Repertoire, TreeNode } from '../domain/types';
import { Board } from '../components/Board';
import { NavButtons } from '../components/MoveList';
import { firstChildPath } from '../domain/moveListLayout';
import { TreeView } from '../components/TreeView';
import { useNavKeys } from '../components/useNavKeys';
import { ancestorsOf, nodeAtUciPath } from '../domain/tree';
import { applyUci, replayUci } from '../domain/chessUtils';
import type { Settings } from '../settings';
import type { PawnApi } from '../storage/api';
import { playSound, soundForMove } from '../sound/sound';
import { ConfirmModal } from './Library';

export interface BuildViewProps {
  api: PawnApi;
  repertoires: Repertoire[];
  nodesByRep: Map<string, TreeNode[]>;
  initialRepId?: string;
  initialPath?: string[];
  settings: Settings;
  onChanged: () => Promise<void>;
  onBackToTraining?: () => void;
  onGoToLibrary?: () => void;
  notify: (m: string) => void;
}

export function BuildView(props: BuildViewProps) {
  const { api, repertoires, nodesByRep, settings, onChanged, onBackToTraining, onGoToLibrary, notify } = props;
  const [repId, setRepId] = useState<string>(props.initialRepId ?? repertoires[0]?.id ?? '');
  const [path, setPath] = useState<string[]>(props.initialPath ?? []);
  // A repertoire's saved board orientation wins; brand-new ones default to White.
  const [orientation, setOrientation] = useState<'w' | 'b'>(() => {
    const rep = repertoires.find((r) => r.id === (props.initialRepId ?? repertoires[0]?.id));
    return rep?.boardOrientation === 'b' ? 'b' : 'w';
  });
  const [deleteTarget, setDeleteTarget] = useState<{ node: TreeNode; label: string } | null>(null);
  const [deleteCurrent, setDeleteCurrent] = useState(false);
  const [illegalNotice, setIllegalNotice] = useState(false);
  const illegalTimer = useRef<number | null>(null);
  function showIllegal() {
    setIllegalNotice(true);
    if (illegalTimer.current) clearTimeout(illegalTimer.current);
    illegalTimer.current = window.setTimeout(() => setIllegalNotice(false), 1600);
  }

  const nodes = nodesByRep.get(repId) ?? [];
  const currentNode = useMemo(
    () => (path.length ? nodeAtUciPath(nodes, path) : null),
    [nodes, path],
  );

  useEffect(() => {
    if (props.initialRepId && props.initialRepId !== repId) setRepId(props.initialRepId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialRepId]);
  useEffect(() => {
    if (props.initialPath) setPath(props.initialPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialPath]);

  // Switching repertoires restores that repertoire's own saved orientation.
  useEffect(() => {
    const rep = repertoires.find((r) => r.id === repId);
    if (rep) setOrientation(rep.boardOrientation === 'b' ? 'b' : 'w');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repId]);

  async function handleFlip() {
    const next = orientation === 'w' ? 'b' : 'w';
    setOrientation(next);
    if (!repId) return;
    try {
      await api.updateRepertoire(repId, { boardOrientation: next });
      await onChanged();
    } catch (e) {
      notify(`Could not save board orientation: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const { chess, moves } = useMemo(() => {
    try { return replayUci(path); }
    catch { return { chess: new Chess(), moves: [] }; }
  }, [path]);

  const lastMove = path.length
    ? { from: path[path.length - 1].slice(0, 2), to: path[path.length - 1].slice(2, 4) }
    : null;

  async function handleMove(uci: string): Promise<boolean> {
    // If this move already exists as a child here, just follow it (branch navigation).
    const existingChild = nodes.find(
      (n) => n.parentId === (currentNode?.id ?? null) && n.uci === uci,
    );
    if (existingChild) {
      setPath([...path, uci]);
      const recMoves = [...moves];
      const tmp = new Chess(chess.fen());
      try {
        const rec = applyUci(tmp, uci);
        void recMoves;
        playSound(soundForMove(rec, tmp.inCheck(), tmp.isCheckmate()));
      } catch { /* ignore */ }
      return true;
    }
    // Otherwise extend the tree with a new branch (never overwrites siblings).
    const tmp = new Chess(chess.fen());
    let rec;
    try {
      rec = applyUci(tmp, uci);
    } catch {
      return false;
    }
    const prefix = replayUci(path).moves;
    await api.addLine(repId, [...prefix, rec]);
    playSound(soundForMove(rec, tmp.inCheck(), tmp.isCheckmate()));
    await onChanged();
    setPath([...path, uci]);
    return true;
  }

  async function doDeleteNode(nodeId: string) {
    await api.deleteNode(nodeId);
    // If the current path went through the deleted node, truncate to its parent chain prefix that survives.
    const deletedPath = ancestorsOf(nodes, nodeId).map((n) => n.uci);
    if (path.length >= deletedPath.length && deletedPath.every((u, i) => u === path[i])) {
      setPath(path.slice(0, Math.max(0, deletedPath.length - 1)));
    }
    await onChanged();
  }

  function navFirst() { setPath([]); }
  function navPrev() { setPath((p) => p.slice(0, -1)); }
  function navNext() {
    const child = nodes.find((n) => n.parentId === (currentNode?.id ?? null));
    if (child) setPath([...path, child.uci]);
  }
  function navLast() {
    let p = [...path];
    let parent: TreeNode | null = nodeAtUciPath(nodes, p);
    for (;;) {
      const child = nodes.find((n) => n.parentId === (parent?.id ?? null));
      if (!child) break;
      p = [...p, child.uci];
      parent = child;
    }
    setPath(p);
  }
  useNavKeys({
    first: navFirst,
    prev: navPrev,
    next: navNext,
    last: navLast,
    flip: () => { void handleFlip(); },
  });

  const rep = repertoires.find((r) => r.id === repId);

  return (
    <div className="view split-view">
      <div className="board-area">
        <div className="board-col">
          <div className="player-row">
            <span>{rep ? rep.name : 'No repertoire'}</span>
            <span className="muted small">
              {rep
                ? `${rep.colorPref === 'white' ? 'White' : rep.colorPref === 'black' ? 'Black' : 'Both'} repertoire · board ${orientation === 'w' ? 'White' : 'Black'}`
                : 'building from move one'}
            </span>
          </div>
          <Board
            fen={chess.fen()}
            orientation={orientation}
            settings={settings}
            movableColor={repId ? 'either' : null}
            onMove={handleMove}
            onIllegalMove={showIllegal}
            lastMove={lastMove}
          />
          <div className="board-notice">{illegalNotice ? 'Illegal move' : ''}</div>
          <div className="board-controls">
            <NavButtons
              onFirst={navFirst}
              onPrev={navPrev}
              onNext={navNext}
              onLast={navLast}
              disabledFirst={path.length === 0}
              disabledPrev={path.length === 0}
              disabledNext={!nodes.some((n) => n.parentId === (currentNode?.id ?? null))}
              disabledLast={path.length === 0 && nodes.length === 0}
            />
            <button className="btn" onClick={() => void handleFlip()} title="Flip board (saved with this repertoire)">Flip</button>
            <button
              className="btn danger-ghost"
              disabled={!currentNode}
              onClick={() => setDeleteCurrent(true)}
              title="Delete the move under the cursor and everything that follows it"
            >
              Delete branch here
            </button>
          </div>
        </div>
      </div>

      <aside className="side-panel">
        {onBackToTraining && (
          <button className="btn primary wide" onClick={onBackToTraining}>Back to training</button>
        )}
        <label className="field">
          <span>Repertoire</span>
          <select value={repId} onChange={(e) => { setRepId(e.target.value); setPath([]); }}>
            {repertoires.length === 0 && <option value="">No repertoires yet</option>}
            {repertoires.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {rep ? (
          <p className="muted small" style={{ marginTop: -6 }}>
            {rep.openingName || 'Custom repertoire'} · plays {rep.colorPref} · {nodes.length} moves ·
            board {rep.boardOrientation === 'b' ? 'Black' : 'White'} (flip to change)
          </p>
        ) : (
          onGoToLibrary && (
            <button className="btn primary wide" onClick={onGoToLibrary}>Create a repertoire</button>
          )
        )}

        <div className="panel-section grow">
          <h3>
            Moves
            <button
              type="button"
              className="chip mt-mainline-btn"
              title="Jump to the end of the main line"
              onClick={() => setPath(firstChildPath(nodes))}
            >
              Main line
            </button>
          </h3>
          <TreeView
            nodes={nodes}
            currentPath={path}
            onJump={setPath}
            onDeleteNode={(nodeId, san) => {
              const node = nodes.find((n) => n.id === nodeId);
              if (node) setDeleteTarget({ node, label: san });
            }}
          />
        </div>

        <p className="muted small hint-box">
          Click any move to jump there. Play a different move to create a variation in parentheses;
          jump back to the main line with the button above. × deletes that branch.
        </p>
      </aside>

      {deleteTarget && (
        <ConfirmModal
          title={`Delete branch ${deleteTarget.label}?`}
          body="This branch and every move after it will be removed from this repertoire. Other branches are not affected."
          confirmLabel="Delete branch"
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={async () => {
            await doDeleteNode(deleteTarget.node.id);
            setDeleteTarget(null);
            notify('Branch deleted.');
          }}
        />
      )}
      {deleteCurrent && currentNode && (
        <ConfirmModal
          title={`Delete branch ${currentNode.san}?`}
          body="This move and everything after it on this branch will be removed. Sibling branches are kept."
          confirmLabel="Delete branch"
          danger
          onCancel={() => setDeleteCurrent(false)}
          onConfirm={async () => {
            await doDeleteNode(currentNode.id);
            setDeleteCurrent(false);
            notify('Branch deleted.');
          }}
        />
      )}
    </div>
  );
}
