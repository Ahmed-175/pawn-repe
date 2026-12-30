import type { TreeNode } from './types';
import { buildChildrenMap } from './tree';

/**
 * Layout for the compact, Lichess-style move list used in the Builder.
 *
 * The move tree is flattened into a token stream the way PGN notation reads:
 * the main line (the first move played at each position, i.e. the first
 * child in insertion order) flows straight, alternatives are wrapped in
 * parentheses right after the move they diverge from, and variations inside
 * variations nest accordingly. Tokens are then grouped into move-number
 * rows: White and Black main-line moves become the two cells of a row, and
 * variation tokens attach to the cell of the main-line move they follow.
 */
export type MoveTokenKind = 'move' | 'open' | 'close';

export interface MoveToken {
  kind: MoveTokenKind;
  /** Tree node id (kind === 'move' only; '' for parentheses). */
  nodeId: string;
  san: string;
  /** UCI path from the start position to (and including) this move. */
  path: string[];
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  /** 0 = main line, 1 = variation, 2+ = nested variation. */
  depth: number;
  isCurrent: boolean;
  /** Prefix this token with "12." / "12…" (variation lines, line starts). */
  showNumber: boolean;
}

export interface MoveListRow {
  moveNumber: number;
  white: MoveToken[];
  black: MoveToken[];
}

function moveNumberOf(ply: number): number {
  return Math.floor((ply - 1) / 2) + 1;
}

function colorOf(ply: number): 'w' | 'b' {
  return ply % 2 === 1 ? 'w' : 'b';
}

export function buildMoveTokens(nodes: TreeNode[], currentPath: string[]): MoveToken[] {
  const children = buildChildrenMap(nodes);
  const tokens: MoveToken[] = [];

  // Main line = first child (insertion order), independent of where the
  // cursor currently is, so the cursor can sit inside a variation while the
  // main line stays put — exactly like a Lichess study chapter.
  const pickMain = (kids: TreeNode[]): TreeNode => kids[0];

  function pushMove(node: TreeNode, path: string[], depth: number) {
    const prev: MoveToken | undefined = tokens[tokens.length - 1];
    const color = colorOf(node.ply);
    // Show the move number when this move starts a line (after '(' or ')',
    // at the very start) or starts a new move pair (previous move was Black
    // and this is White). Main-line rows render the number in the gutter,
    // so depth-0 tokens do not need the prefix.
    let showNumber = false;
    if (depth > 0) {
      if (!prev || prev.kind !== 'move') showNumber = true;
      else if (color === 'w') showNumber = prev.color === 'b';
    }
    tokens.push({
      kind: 'move',
      nodeId: node.id,
      san: node.san,
      path,
      ply: node.ply,
      moveNumber: moveNumberOf(node.ply),
      color,
      depth,
      isCurrent: path.length === currentPath.length && path.every((u, i) => u === currentPath[i]),
      showNumber,
    });
  }

  function pushParen(kind: 'open' | 'close', refNode: TreeNode, depth: number) {
    tokens.push({
      kind,
      nodeId: '',
      san: kind === 'open' ? '(' : ')',
      path: [],
      ply: refNode.ply,
      moveNumber: moveNumberOf(refNode.ply),
      color: colorOf(refNode.ply),
      depth,
      isCurrent: false,
      showNumber: false,
    });
  }

  /** Emit a whole variation line whose first move is `node` (already chosen). */
  function emitLineFromNode(node: TreeNode, path: string[], depth: number) {
    pushMove(node, path, depth);
    const kids = children.get(node.id) ?? [];
    if (kids.length === 0) return;
    const main = pickMain(kids);
    for (const alt of kids) {
      if (alt === main) continue;
      pushParen('open', alt, depth + 1);
      emitLineFromNode(alt, [...path, alt.uci], depth + 1);
      pushParen('close', alt, depth + 1);
    }
    emitLineFromNode(main, [...path, main.uci], depth);
  }

  /** Emit the line occupying the children of the position at `prefix`. */
  function emitPosition(parentId: string | null, prefix: string[], depth: number) {
    const kids = children.get(parentId) ?? [];
    if (kids.length === 0) return;
    const main = pickMain(kids);
    const mainPath = [...prefix, main.uci];
    pushMove(main, mainPath, depth);
    for (const alt of kids) {
      if (alt === main) continue;
      pushParen('open', alt, depth + 1);
      emitLineFromNode(alt, [...prefix, alt.uci], depth + 1);
      pushParen('close', alt, depth + 1);
    }
    emitPosition(main.id, mainPath, depth);
  }

  emitPosition(null, [], 0);
  return tokens;
}

/** Group a token stream into `1. e4 e5` rows (variation tokens ride along). */
export function buildMoveRows(tokens: MoveToken[]): MoveListRow[] {
  const rows: MoveListRow[] = [];
  let currentRow: MoveListRow | null = null;
  let currentCell: MoveToken[] | null = null;

  const ensureCell = (tok: MoveToken): MoveToken[] => {
    if (currentCell) return currentCell;
    currentRow = { moveNumber: tok.moveNumber, white: [], black: [] };
    rows.push(currentRow);
    currentCell = tok.color === 'w' ? currentRow.white : currentRow.black;
    return currentCell;
  };

  for (const tok of tokens) {
    if (tok.kind === 'move' && tok.depth === 0) {
      if (tok.color === 'w') {
        currentRow = { moveNumber: tok.moveNumber, white: [tok], black: [] };
        rows.push(currentRow);
        currentCell = currentRow.white;
      } else {
        if (!currentRow || currentRow.moveNumber !== tok.moveNumber || currentRow.black.length > 0) {
          currentRow = { moveNumber: tok.moveNumber, white: [], black: [tok] };
          rows.push(currentRow);
        } else {
          currentRow.black.push(tok);
        }
        currentCell = currentRow.black;
      }
    } else {
      ensureCell(tok).push(tok);
    }
  }
  return rows;
}

/** First-child chain from the start position (the top main line). */
export function firstChildPath(nodes: TreeNode[]): string[] {
  const children = buildChildrenMap(nodes);
  const path: string[] = [];
  let parentId: string | null = null;
  for (;;) {
    const next: TreeNode | undefined = (children.get(parentId) ?? [])[0];
    if (!next) break;
    path.push(next.uci);
    parentId = next.id;
  }
  return path;
}
