import type { EngineLine, MoveRec, NewRepertoire, Repertoire, TreeNode } from '../domain/types';
import { applyAttempt, type AttemptOutcome, type VariationStats } from '../domain/stats';

export interface PawnApi {
  readonly kind: 'electron' | 'local';
  listRepertoires(): Promise<Repertoire[]>;
  createRepertoire(input: NewRepertoire): Promise<Repertoire>;
  updateRepertoire(id: string, patch: Partial<NewRepertoire>): Promise<Repertoire>;
  deleteRepertoire(id: string): Promise<void>;
  duplicateRepertoire(id: string): Promise<Repertoire>;
  getNodes(repertoireId: string): Promise<TreeNode[]>;
  getAllNodes(): Promise<TreeNode[]>;
  /** Merge a line (list of moves from start position) into the tree. Returns created/existing nodes in order. */
  addLine(repertoireId: string, moves: MoveRec[]): Promise<TreeNode[]>;
  /** Delete a node and its whole subtree. */
  deleteNode(nodeId: string): Promise<void>;
  getVariationStats(repertoireId: string, lineKey: string): Promise<VariationStats | null>;
  recordVariationAttempt(
    repertoireId: string,
    lineKey: string,
    outcome: AttemptOutcome,
  ): Promise<VariationStats>;
  engineAnalyze(fen: string, depth: number): Promise<EngineLine[]>;
  engineStatus(): Promise<{ available: boolean; path?: string; error?: string }>;
  pickPgnText(): Promise<string | null>;
  savePgnText(defaultName: string, content: string): Promise<boolean>;
}

declare global {
  interface Window {
    pawn?: PawnApi;
  }
}

export function getApi(): PawnApi {
  if (window.pawn) return window.pawn;
  return localApi;
}

/* ------------------------------------------------------------------ */
/* Browser fallback: same semantics over localStorage (JSON).         */
/* Used only when running outside Electron (vite dev/preview).        */
/* ------------------------------------------------------------------ */

const LS_KEY = 'pawn/localdb/v1';

interface LocalDb {
  repertoires: Repertoire[];
  nodes: TreeNode[];
  variationStats?: VariationStats[];
}

function loadDb(): LocalDb {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const db = JSON.parse(raw) as LocalDb;
      // Repertoires saved before orientation existed default to White.
      for (const r of db.repertoires ?? []) {
        r.boardOrientation = r.boardOrientation === 'b' ? 'b' : 'w';
      }
      return db;
    }
  } catch { /* ignore */ }
  return { repertoires: [], nodes: [] };
}

function saveDb(db: LocalDb): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(db)); } catch { /* ignore */ }
}

function uid(): string {
  return crypto.randomUUID();
}

const localApi: PawnApi = {
  kind: 'local',
  async listRepertoires() {
    return loadDb().repertoires;
  },
  async createRepertoire(input) {
    const db = loadDb();
    const now = Date.now();
    const rep: Repertoire = {
      id: uid(), name: input.name, description: input.description ?? '',
      colorPref: input.colorPref ?? 'both', openingName: input.openingName ?? '',
      boardOrientation: input.boardOrientation === 'b' ? 'b' : 'w',
      createdAt: now, updatedAt: now,
    };
    db.repertoires.push(rep);
    saveDb(db);
    return rep;
  },
  async updateRepertoire(id, patch) {
    const db = loadDb();
    const rep = db.repertoires.find((r) => r.id === id);
    if (!rep) throw new Error('Repertoire not found');
    Object.assign(rep, patch, { updatedAt: Date.now() });
    saveDb(db);
    return rep;
  },
  async deleteRepertoire(id) {
    const db = loadDb();
    db.repertoires = db.repertoires.filter((r) => r.id !== id);
    db.nodes = db.nodes.filter((n) => n.repertoireId !== id);
    saveDb(db);
  },
  async duplicateRepertoire(id) {
    const db = loadDb();
    const src = db.repertoires.find((r) => r.id === id);
    if (!src) throw new Error('Repertoire not found');
    const now = Date.now();
    const copy: Repertoire = { ...src, id: uid(), name: `${src.name} copy`, createdAt: now, updatedAt: now };
    const idMap = new Map<string, string>();
    const copied = db.nodes.filter((n) => n.repertoireId === id).map((n) => {
      const newId = uid();
      idMap.set(n.id, newId);
      return { ...n, id: newId, repertoireId: copy.id };
    });
    for (const n of copied) n.parentId = n.parentId ? idMap.get(n.parentId) ?? null : null;
    db.repertoires.push(copy);
    db.nodes.push(...copied);
    saveDb(db);
    return copy;
  },
  async getNodes(repertoireId) {
    return loadDb().nodes.filter((n) => n.repertoireId === repertoireId);
  },
  async getAllNodes() {
    return loadDb().nodes;
  },
  async addLine(repertoireId, moves) {
    const db = loadDb();
    let parentId: string | null = null;
    const chain: TreeNode[] = [];
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      let node = db.nodes.find(
        (n) => n.repertoireId === repertoireId && n.parentId === parentId && n.uci === mv.uci,
      );
      if (!node) {
        node = {
          id: uid(), repertoireId, parentId, san: mv.san, uci: mv.uci,
          from: mv.from, to: mv.to, promotion: mv.promotion,
          ply: i + 1, fen: mv.fen,
        };
        db.nodes.push(node);
      }
      chain.push(node);
      parentId = node.id;
    }
    const rep = db.repertoires.find((r) => r.id === repertoireId);
    if (rep) rep.updatedAt = Date.now();
    saveDb(db);
    return chain;
  },
  async deleteNode(nodeId) {
    const db = loadDb();
    const doomed = new Set<string>([nodeId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of db.nodes) {
        if (n.parentId && doomed.has(n.parentId) && !doomed.has(n.id)) {
          doomed.add(n.id);
          grew = true;
        }
      }
    }
    db.nodes = db.nodes.filter((n) => !doomed.has(n.id));
    saveDb(db);
  },
  async getVariationStats(repertoireId, lineKey) {
    const db = loadDb();
    return (db.variationStats ?? []).find(
      (s) => s.repertoireId === repertoireId && s.lineKey === lineKey,
    ) ?? null;
  },
  async recordVariationAttempt(repertoireId, lineKey, outcome) {
    const db = loadDb();
    db.variationStats = db.variationStats ?? [];
    const current = db.variationStats.find(
      (s) => s.repertoireId === repertoireId && s.lineKey === lineKey,
    ) ?? null;
    const next = applyAttempt(current, repertoireId, lineKey, outcome, Date.now());
    db.variationStats = db.variationStats.filter(
      (s) => !(s.repertoireId === repertoireId && s.lineKey === lineKey),
    );
    db.variationStats.push(next);
    saveDb(db);
    return next;
  },
  async engineAnalyze() {
    throw new Error('Stockfish is available in the desktop app only.');
  },
  async engineStatus() {
    return { available: false, error: 'Stockfish requires the desktop app.' };
  },
  async pickPgnText() {
    // Browser fallback file picker.
    return new Promise<string | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.pgn,text/plain';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) { resolve(null); return; }
        resolve(await file.text());
      };
      input.click();
    });
  },
  async savePgnText(defaultName, content) {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  },
};
