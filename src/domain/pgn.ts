import { Chess } from 'chess.js';
import type { MoveRec } from './types';
import { uciOf } from './types';
import type { TrieNode } from './tree';

export interface ParsedGame {
  headers: Record<string, string>;
  /** Complete root-to-node lines (uci-records); includes mainline and every variation path. */
  lines: MoveRec[][];
}

const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*', '½-½']);

interface Token { type: 'header' | 'move' | 'open' | 'close' | 'result'; value: string; key?: string }

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') { i++; continue; }
    if (ch === '{') { // comment
      const end = text.indexOf('}', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === ';') { // line comment
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === '[') {
      const end = text.indexOf(']', i);
      if (end === -1) break;
      const body = text.slice(i + 1, end).trim();
      const m = body.match(/^([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"$/);
      if (m) tokens.push({ type: 'header', key: m[1], value: m[2].replace(/\\"/g, '"') });
      i = end + 1;
      continue;
    }
    if (ch === '(') { tokens.push({ type: 'open', value: '(' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'close', value: ')' }); i++; continue; }
    if (ch === '$') { // NAG
      let j = i + 1;
      while (j < n && /[0-9]/.test(text[j])) j++;
      i = j;
      continue;
    }
    // word token
    let j = i;
    while (j < n && !/[\s()\[\]{};$]/.test(text[j])) j++;
    let word = text.slice(i, j);
    i = j;
    // Standalone move numbers ("1.", "12...", "3") are not moves.
    if (/^\d+\.*$/.test(word) || /^\d+\.+$/.test(word)) continue;
    // Strip leading move numbers glued to a move: "12.e4", "3...Nf6"
    word = word.replace(/^\d+\.+(?=\S)/, '');
    if (!word) continue;
    if (RESULT_TOKENS.has(word)) { tokens.push({ type: 'result', value: word }); continue; }
    // Pure move-number remnants like "1." already stripped to empty above; lone "..." skip.
    if (/^\.+$/.test(word)) continue;
    tokens.push({ type: 'move', value: word });
  }
  return tokens;
}

function toMoveRec(chess: Chess, sanToken: string): MoveRec {
  // chess.js accepts SAN with check/mate suffixes; strip annotations like !?
  const san = sanToken.replace(/[!?]+$/, '');
  const m = chess.move(san);
  return {
    san: m.san,
    uci: uciOf(m.from, m.to, (m as { promotion?: string }).promotion ?? null),
    from: m.from,
    to: m.to,
    promotion: (m as { promotion?: string }).promotion ?? null,
    fen: m.after,
    color: m.color as 'w' | 'b',
    flags: m.flags,
  };
}

/**
 * Parse a sequence of one or more PGN games into lines of moves.
 * Variations `( ... )` are preserved: each variation becomes its own
 * root-to-leaf line sharing the prefix before the move it replaces.
 * Throws on illegal SAN (caller can report the offending game).
 */
export function parsePgn(text: string): ParsedGame[] {
  const tokens = tokenize(text);
  const games: ParsedGame[] = [];
  let pos = 0;

  const peek = () => tokens[pos];

  // Parse one line (mainline or variation) starting at `chess` with shared `prefix`.
  // Consumes moves until ')' (resumes at caller) or result/EOF.
  // `lines` collects every completed variation line.
  function parseLine(chess: Chess, prefix: MoveRec[], lines: MoveRec[][]): MoveRec[] {
    const current: MoveRec[] = [...prefix];
    while (pos < tokens.length) {
      const t = peek();
      if (!t) break;
      if (t.type === 'close' || t.type === 'result') break;
      if (t.type === 'header') break; // next game reached without result
      if (t.type === 'open') {
        pos++;
        // Variation replaces the last move of `current`.
        if (current.length === 0) {
          // Variation from start position before any move: parse from initial.
          const varChess = new Chess();
          // If prefix non-empty we are at root of this line; chess is the live one.
          const saveFen = chess.fen();
          const varLines: MoveRec[][] = [];
          const varMain = parseLine(varChess, [], varLines);
          if (peek()?.type === 'close') pos++;
          if (varMain.length > 0) lines.push(varMain);
          lines.push(...varLines);
          chess.load(saveFen);
          continue;
        }
        const altPrefix = current.slice(0, -1);
        const varChess = new Chess();
        for (const mv of altPrefix) varChess.move(mv.san);
        const varStartFen = varChess.fen();
        const varLines: MoveRec[][] = [];
        const varMain = parseLine(varChess, altPrefix, varLines);
        if (peek()?.type === 'close') pos++;
        if (varMain.length > altPrefix.length) lines.push(varMain);
        // Restore mainline chess to position after its last move.
        chess.load(varStartFen);
        chess.move(current[current.length - 1].san);
        lines.push(...varLines);
        continue;
      }
      // move token
      pos++;
      const rec = toMoveRec(chess, t.value);
      current.push(rec);
    }
    return current;
  }

  while (pos < tokens.length) {
    const headers: Record<string, string> = {};
    while (peek()?.type === 'header') {
      const h = tokens[pos++];
      if (h.key) headers[h.key] = h.value;
    }
    if (pos >= tokens.length) break;
    if (peek()?.type === 'close') { pos++; continue; } // stray
    const chess = new Chess();
    const lines: MoveRec[][] = [];
    const mainline = parseLine(chess, [], lines);
    if (peek()?.type === 'result') pos++;
    // A game with no moves produces no lines.
    const all = mainline.length > 0 ? [mainline, ...lines] : lines;
    if (all.length > 0 || Object.keys(headers).length > 0) {
      games.push({ headers, lines: all });
    }
  }
  return games;
}

/** Format one move with its move number prefix when required. */
function moveToken(node: TrieNode, atLineStart: boolean): string {
  const moveNo = Math.floor((node.ply - 1) / 2) + 1;
  if (node.color === 'w') return `${moveNo}. ${node.san}`;
  return atLineStart ? `${moveNo}... ${node.san}` : node.san;
}

/**
 * Emit PGN movetext for the children of `parent`. First child is the
 * mainline; alternative children are emitted as parenthesised variations
 * immediately after the mainline move they replace (standard PGN placement).
 * `atStart` is true only at the beginning of a line/variation, where a
 * Black move needs its move number.
 */
function emitChildren(children: TrieNode[], atStart: boolean): string {
  if (children.length === 0) return '';
  const main = children[0];
  let out = moveToken(main, atStart);
  for (const alt of children.slice(1)) {
    const inner = emitChildren(alt.children, false);
    out += ` (${moveToken(alt, true)}${inner ? ' ' + inner : ''})`;
  }
  const rest = emitChildren(main.children, false);
  if (rest) out += ' ' + rest;
  return out;
}

export interface ExportMeta {
  name: string;
  openingName?: string;
  whiteName?: string;
  blackName?: string;
}

/** Export a repertoire trie as a single valid PGN game with variations. */
export function trieToPgn(root: TrieNode, meta: ExportMeta): string {
  const today = new Date();
  const date = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
  const esc = (s: string) => s.replace(/"/g, '\\"');
  const headers = [
    `[Event "${esc(meta.name)}"]`,
    `[Site "Pawn"]`,
    `[Date "${date}"]`,
    `[Round "-"]`,
    `[White "${esc(meta.whiteName ?? '?')}"]`,
    `[Black "${esc(meta.blackName ?? '?')}"]`,
    ...(meta.openingName ? [`[Opening "${esc(meta.openingName)}"]`] : []),
    `[Result "*"]`,
  ];
  const body = emitChildren(root.children, true);
  return headers.join('\n') + '\n\n' + (body ? body + ' *' : '*') + '\n';
}

/** Re-number lines for display: "1. e4 c5 2. Nf3 ..." */
export function formatLineSans(sans: string[]): string {
  const parts: string[] = [];
  sans.forEach((san, i) => {
    const ply = i + 1;
    if (ply % 2 === 1) parts.push(`${(ply + 1) / 2}. ${san}`);
    else parts.push(san);
  });
  return parts.join(' ');
}
