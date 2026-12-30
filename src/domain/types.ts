export type ColorPref = 'white' | 'black' | 'both';
export type Color = 'w' | 'b';

/** Saved board orientation for a repertoire (visual only, not the position). */
export type BoardOrientation = 'w' | 'b';

export interface Repertoire {
  id: string;
  name: string;
  description: string;
  colorPref: ColorPref;
  openingName: string;
  /** Last board orientation saved with this repertoire; new repertoires default to 'w'. */
  boardOrientation: BoardOrientation;
  createdAt: number;
  updatedAt: number;
}

/** One played move in a repertoire's move tree. parentId=null means played from start position. */
export interface TreeNode {
  id: string;
  repertoireId: string;
  parentId: string | null;
  san: string;
  uci: string; // e.g. "e2e4", "e7e8q"
  from: string;
  to: string;
  promotion: string | null;
  ply: number; // 1-based half-move number from start; odd = White moved
  fen: string; // position after this move
}

/** A move record used when building lines (from chess.js or PGN import). */
export interface MoveRec {
  san: string;
  uci: string;
  from: string;
  to: string;
  promotion: string | null;
  fen: string;
  color: Color;
  flags: string;
}

export interface NewRepertoire {
  name: string;
  description?: string;
  colorPref?: ColorPref;
  openingName?: string;
  boardOrientation?: BoardOrientation;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  scoreCp: number | null; // from White's perspective, null if mate
  mate: number | null; // mate in N (positive = White mates), null if cp
  pvUci: string[];
  pvSan: string[];
  pawns: number | null;
}

export function uciOf(from: string, to: string, promotion?: string | null): string {
  return from + to + (promotion ? promotion : '');
}

export function parseUci(uci: string): { from: string; to: string; promotion: string | null } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : null };
}
