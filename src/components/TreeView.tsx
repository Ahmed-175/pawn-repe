import { useEffect, useMemo, useRef } from 'react';
import type { TreeNode } from '../domain/types';
import { buildMoveRows, buildMoveTokens, type MoveToken } from '../domain/moveListLayout';

/**
 * Compact Lichess-style move list for the Builder: main-line moves flow in
 * `1. e4 e5` rows, variations appear inline in parentheses (nested ones
 * nested), and every move is clickable. The move under the cursor is
 * highlighted and scrolled into view. The × on a move deletes that branch.
 */
export function TreeView({
  nodes,
  currentPath,
  onJump,
  onDeleteNode,
}: {
  nodes: TreeNode[];
  currentPath: string[]; // ucis
  onJump: (ucis: string[]) => void;
  onDeleteNode: (nodeId: string, san: string) => void;
}) {
  const rows = useMemo(() => buildMoveRows(buildMoveTokens(nodes, currentPath)), [nodes, currentPath]);
  const tokenRefs = useRef(new Map<string, HTMLSpanElement>());
  const currentToken = useMemo(
    () => rows.flatMap((r) => [...r.white, ...r.black]).find((t) => t.isCurrent),
    [rows],
  );

  useEffect(() => {
    const el = currentToken ? tokenRefs.current.get(currentToken.nodeId) : undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [currentToken]);

  if (nodes.length === 0) {
    return <div className="movetree empty">This repertoire is empty. Play moves on the board to build it.</div>;
  }

  const renderToken = (tok: MoveToken, keyPrefix: string) => {
    if (tok.kind !== 'move') {
      return (
        <span key={keyPrefix} className={`mt-paren mt-depth-${Math.min(tok.depth, 3)}`}>
          {tok.san}
        </span>
      );
    }
    const numPrefix = tok.showNumber ? `${tok.moveNumber}${tok.color === 'b' ? '…' : '.'}` : '';
    return (
      <span
        key={keyPrefix}
        ref={(el) => {
          if (el) tokenRefs.current.set(tok.nodeId, el);
          else tokenRefs.current.delete(tok.nodeId);
        }}
        className={`mt-token mt-depth-${Math.min(tok.depth, 3)}${tok.isCurrent ? ' current' : ''}`}
      >
        {numPrefix && tok.depth > 0 && <span className="mt-num">{numPrefix}</span>}
        <button
          type="button"
          className="mt-san"
          title={`Go to ${tok.san}`}
          onClick={() => onJump(tok.path)}
        >
          {tok.san}
        </button>
        <button
          type="button"
          className="mt-del"
          title={`Delete branch starting at ${tok.san} (and everything after it)`}
          aria-label={`Delete branch ${tok.san}`}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteNode(tok.nodeId, `${tok.moveNumber}${tok.color === 'w' ? '.' : '…'} ${tok.san}`);
          }}
        >
          ×
        </button>
      </span>
    );
  };

  return (
    <div className="movetree" role="list" aria-label="Move tree">
      {rows.map((row) => (
        <div key={row.moveNumber} className="mt-row" role="listitem">
          <span className="mt-no">{row.moveNumber}.</span>
          <span className="mt-cell">{row.white.map((t, i) => renderToken(t, `w${row.moveNumber}-${i}`))}</span>
          <span className="mt-cell">{row.black.map((t, i) => renderToken(t, `b${row.moveNumber}-${i}`))}</span>
        </div>
      ))}
    </div>
  );
}
