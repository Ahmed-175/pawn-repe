/**
 * SQLite persistence for Pawn, using Node's built-in node:sqlite (no native
 * addons to compile). Schema is repertoire + move-tree nodes; a UNIQUE
 * constraint on (repertoire_id, parent_key, uci) guarantees that merging
 * identical lines never duplicates nodes, and parent_key uses '' for root
 * children because SQL NULLs are never equal.
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');

function uid() {
  return crypto.randomUUID();
}

function rowToRepertoire(r) {
  return {
    id: r.id, name: r.name, description: r.description ?? '',
    colorPref: r.color_pref, openingName: r.opening_name ?? '',
    boardOrientation: r.board_orientation === 'b' ? 'b' : 'w',
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function normalizeOrientation(v) {
  return v === 'b' ? 'b' : 'w';
}

function rowToNode(r) {
  return {
    id: r.id, repertoireId: r.repertoire_id,
    parentId: r.parent_key === '' ? null : r.parent_key,
    san: r.san, uci: r.uci, from: r.from_sq, to: r.to_sq,
    promotion: r.promotion ?? null, ply: r.ply, fen: r.fen,
  };
}

class Store {
  constructor(dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS repertoires (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color_pref TEXT NOT NULL DEFAULT 'both',
        opening_name TEXT NOT NULL DEFAULT '',
        board_orientation TEXT NOT NULL DEFAULT 'w',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        repertoire_id TEXT NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
        parent_key TEXT NOT NULL DEFAULT '',
        san TEXT NOT NULL,
        uci TEXT NOT NULL,
        from_sq TEXT NOT NULL,
        to_sq TEXT NOT NULL,
        promotion TEXT,
        ply INTEGER NOT NULL,
        fen TEXT NOT NULL,
        UNIQUE (repertoire_id, parent_key, uci)
      );
      CREATE INDEX IF NOT EXISTS idx_nodes_rep ON nodes(repertoire_id, parent_key);
      -- (variation_stats table created below)
    `);
    // Migration: repertoires created before board orientation was saved get
    // the column with the White default; existing values are never rewritten.
    const repCols = this.db.prepare("PRAGMA table_info(repertoires)").all().map((c) => c.name);
    if (!repCols.includes('board_orientation')) {
      this.db.exec("ALTER TABLE repertoires ADD COLUMN board_orientation TEXT NOT NULL DEFAULT 'w'");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS variation_stats (
        repertoire_id TEXT NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
        line_key TEXT NOT NULL,
        appearances INTEGER NOT NULL DEFAULT 0,
        successes INTEGER NOT NULL DEFAULT 0,
        total_response_ms INTEGER NOT NULL DEFAULT 0,
        response_count INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (repertoire_id, line_key)
      );
    `);
  }

  listRepertoires() {
    return this.db.prepare('SELECT * FROM repertoires ORDER BY updated_at DESC').all().map(rowToRepertoire);
  }

  createRepertoire(input) {
    const now = Date.now();
    const rep = {
      id: uid(), name: input.name, description: input.description ?? '',
      colorPref: input.colorPref ?? 'both', openingName: input.openingName ?? '',
      boardOrientation: normalizeOrientation(input.boardOrientation),
      createdAt: now, updatedAt: now,
    };
    this.db.prepare(
      'INSERT INTO repertoires (id,name,description,color_pref,opening_name,board_orientation,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
    ).run(rep.id, rep.name, rep.description, rep.colorPref, rep.openingName, rep.boardOrientation, rep.createdAt, rep.updatedAt);
    return rep;
  }

  updateRepertoire(id, patch) {
    const cur = this.getRepertoireRow(id);
    if (!cur) throw new Error('Repertoire not found');
    const next = {
      name: patch.name ?? cur.name,
      description: patch.description ?? cur.description,
      colorPref: patch.colorPref ?? cur.color_pref,
      openingName: patch.openingName ?? cur.opening_name,
      boardOrientation: patch.boardOrientation !== undefined
        ? normalizeOrientation(patch.boardOrientation)
        : normalizeOrientation(cur.board_orientation),
    };
    this.db.prepare(
      'UPDATE repertoires SET name=?, description=?, color_pref=?, opening_name=?, board_orientation=?, updated_at=? WHERE id=?',
    ).run(next.name, next.description, next.colorPref, next.openingName, next.boardOrientation, Date.now(), id);
    return rowToRepertoire(this.getRepertoireRow(id));
  }

  getRepertoireRow(id) {
    return this.db.prepare('SELECT * FROM repertoires WHERE id=?').get(id);
  }

  deleteRepertoire(id) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM nodes WHERE repertoire_id=?').run(id);
      this.db.prepare('DELETE FROM repertoires WHERE id=?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  duplicateRepertoire(id) {
    const src = this.getRepertoireRow(id);
    if (!src) throw new Error('Repertoire not found');
    const newId = uid();
    const now = Date.now();
    this.db.exec('BEGIN');
    try {
      this.db.prepare(
        'INSERT INTO repertoires (id,name,description,color_pref,opening_name,board_orientation,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      ).run(newId, `${src.name} copy`, src.description, src.color_pref, src.opening_name, normalizeOrientation(src.board_orientation), now, now);
      const nodes = this.db.prepare('SELECT * FROM nodes WHERE repertoire_id=? ORDER BY ply ASC, rowid ASC').all(id);
      const idMap = new Map();
      const insert = this.db.prepare(
        'INSERT INTO nodes (id,repertoire_id,parent_key,san,uci,from_sq,to_sq,promotion,ply,fen) VALUES (?,?,?,?,?,?,?,?,?,?)',
      );
      for (const n of nodes) {
        const nid = uid();
        idMap.set(n.id, nid);
      }
      for (const n of nodes) {
        const parent = n.parent_key === '' ? '' : idMap.get(n.parent_key);
        insert.run(idMap.get(n.id), newId, parent, n.san, n.uci, n.from_sq, n.to_sq, n.promotion, n.ply, n.fen);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return rowToRepertoire(this.getRepertoireRow(newId));
  }

  getNodes(repertoireId) {
    // rowid order within a ply preserves insertion order, so the first
    // child stored at a position stays the main line.
    return this.db.prepare('SELECT * FROM nodes WHERE repertoire_id=? ORDER BY ply ASC, rowid ASC').all(repertoireId).map(rowToNode);
  }

  getAllNodes() {
    return this.db.prepare('SELECT * FROM nodes ORDER BY ply ASC, rowid ASC').all().map(rowToNode);
  }

  addLine(repertoireId, moves) {
    if (!this.getRepertoireRow(repertoireId)) throw new Error('Repertoire not found');
    const find = this.db.prepare('SELECT * FROM nodes WHERE repertoire_id=? AND parent_key=? AND uci=?');
    const insert = this.db.prepare(
      'INSERT INTO nodes (id,repertoire_id,parent_key,san,uci,from_sq,to_sq,promotion,ply,fen) VALUES (?,?,?,?,?,?,?,?,?,?)',
    );
    const chain = [];
    this.db.exec('BEGIN');
    try {
      let parentKey = '';
      for (let i = 0; i < moves.length; i++) {
        const mv = moves[i];
        let row = find.get(repertoireId, parentKey, mv.uci);
        if (!row) {
          const id = uid();
          insert.run(id, repertoireId, parentKey, mv.san, mv.uci, mv.from, mv.to, mv.promotion ?? null, i + 1, mv.fen);
          row = find.get(repertoireId, parentKey, mv.uci);
        }
        chain.push(rowToNode(row));
        parentKey = row.id;
      }
      this.db.prepare('UPDATE repertoires SET updated_at=? WHERE id=?').run(Date.now(), repertoireId);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return chain;
  }

  deleteNode(nodeId) {
    const all = this.db.prepare('SELECT id, parent_key FROM nodes').all();
    const doomed = new Set([nodeId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of all) {
        if (r.parent_key !== '' && doomed.has(r.parent_key) && !doomed.has(r.id)) {
          doomed.add(r.id);
          grew = true;
        }
      }
    }
    this.db.exec('BEGIN');
    try {
      const del = this.db.prepare('DELETE FROM nodes WHERE id=?');
      for (const id of doomed) del.run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return doomed.size;
  }

  getVariationStats(repertoireId, lineKey) {
    const r = this.db.prepare(
      'SELECT repertoire_id, line_key, appearances, successes, total_response_ms, response_count, updated_at FROM variation_stats WHERE repertoire_id=? AND line_key=?',
    ).get(repertoireId, lineKey);
    if (!r) return null;
    return {
      repertoireId: r.repertoire_id, lineKey: r.line_key,
      appearances: r.appearances, successes: r.successes,
      totalResponseMs: r.total_response_ms, responseCount: r.response_count,
      updatedAt: r.updated_at,
    };
  }

  recordVariationAttempt(repertoireId, lineKey, outcome) {
    const now = Date.now();
    this.db.prepare(
      `INSERT INTO variation_stats (repertoire_id, line_key, appearances, successes, total_response_ms, response_count, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(repertoire_id, line_key) DO UPDATE SET
         appearances = appearances + 1,
         successes = successes + excluded.successes,
         total_response_ms = total_response_ms + excluded.total_response_ms,
         response_count = response_count + excluded.response_count,
         updated_at = excluded.updated_at`,
    ).run(
      repertoireId, lineKey,
      outcome.success ? 1 : 0,
      Math.max(0, Math.round(outcome.totalResponseMs || 0)),
      Math.max(0, outcome.responseCount || 0),
      now,
    );
    return this.getVariationStats(repertoireId, lineKey);
  }

  checkpoint() {
    try { this.db.exec('PRAGMA wal_checkpoint(FULL)'); } catch { /* ignore */ }
  }

  counts() {
    const count = (t) => this.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
    return { repertoires: count('repertoires'), nodes: count('nodes'), variationStats: count('variation_stats') };
  }

  /** Read every table as plain data (used to merge a backup database in). */
  dumpAll() {
    return {
      repertoires: this.listRepertoires(),
      nodes: this.getAllNodes(),
      variationStats: this.db.prepare('SELECT * FROM variation_stats').all().map((r) => ({
        repertoireId: r.repertoire_id, lineKey: r.line_key,
        appearances: r.appearances, successes: r.successes,
        totalResponseMs: r.total_response_ms, responseCount: r.response_count,
        updatedAt: r.updated_at,
      })),
    };
  }

  /**
   * Merge repertoires/nodes/stats from plain data into this store with fresh
   * ids (relationships remapped; name collisions get an "(imported)" suffix).
   * Nothing existing is overwritten. Returns counts added.
   */
  mergeFromData(data) {
    const repIdMap = new Map();
    const nodeIdMap = new Map();
    const usedNames = new Set(this.listRepertoires().map((r) => r.name));
    this.db.exec('BEGIN');
    try {
      const insRep = this.db.prepare(
        'INSERT INTO repertoires (id,name,description,color_pref,opening_name,board_orientation,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      );
      for (const rep of data.repertoires ?? []) {
        const newId = uid();
        repIdMap.set(rep.id, newId);
        let name = rep.name;
        if (usedNames.has(name)) {
          name = `${rep.name} (imported)`;
          let k = 2;
          while (usedNames.has(name)) name = `${rep.name} (imported ${k++})`;
        }
        usedNames.add(name);
        insRep.run(
          newId, name, rep.description ?? '', rep.colorPref ?? 'both', rep.openingName ?? '',
          normalizeOrientation(rep.boardOrientation),
          rep.createdAt ?? Date.now(), rep.updatedAt ?? Date.now(),
        );
      }
      const insNode = this.db.prepare(
        'INSERT INTO nodes (id,repertoire_id,parent_key,san,uci,from_sq,to_sq,promotion,ply,fen) VALUES (?,?,?,?,?,?,?,?,?,?)',
      );
      for (const n of data.nodes ?? []) nodeIdMap.set(n.id, uid());
      for (const n of data.nodes ?? []) {
        insNode.run(
          nodeIdMap.get(n.id), repIdMap.get(n.repertoireId),
          n.parentId ? nodeIdMap.get(n.parentId) : '', n.san, n.uci, n.from, n.to,
          n.promotion ?? null, n.ply, n.fen,
        );
      }
      const insStats = this.db.prepare(
        'INSERT INTO variation_stats (repertoire_id,line_key,appearances,successes,total_response_ms,response_count,updated_at) VALUES (?,?,?,?,?,?,?)',
      );
      for (const s of data.variationStats ?? []) {
        const repId = repIdMap.get(s.repertoireId);
        if (!repId) continue;
        insStats.run(repId, s.lineKey, s.appearances ?? 0, s.successes ?? 0, s.totalResponseMs ?? 0, s.responseCount ?? 0, s.updatedAt ?? Date.now());
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return {
      repertoires: (data.repertoires ?? []).length,
      nodes: (data.nodes ?? []).length,
      variationStats: (data.variationStats ?? []).length,
    };
  }

  /** Merge another SQLite database file (e.g. a staged backup) into this store. */
  mergeFromDb(otherPath) {
    const other = new Store(otherPath);
    let data;
    try { data = other.dumpAll(); } finally { other.close(); }
    return this.mergeFromData(data);
  }

  /**
   * Replace all contents with plain data, preserving original ids
   * (used when restoring a browser-created JSON backup into the desktop DB).
   */
  replaceWithData(data) {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM variation_stats');
      this.db.exec('DELETE FROM nodes');
      this.db.exec('DELETE FROM repertoires');
      const insRep = this.db.prepare(
        'INSERT INTO repertoires (id,name,description,color_pref,opening_name,board_orientation,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      );
      for (const rep of data.repertoires ?? []) {
        insRep.run(rep.id, rep.name, rep.description ?? '', rep.colorPref ?? 'both', rep.openingName ?? '',
          normalizeOrientation(rep.boardOrientation), rep.createdAt ?? Date.now(), rep.updatedAt ?? Date.now());
      }
      const insNode = this.db.prepare(
        'INSERT INTO nodes (id,repertoire_id,parent_key,san,uci,from_sq,to_sq,promotion,ply,fen) VALUES (?,?,?,?,?,?,?,?,?,?)',
      );
      for (const n of data.nodes ?? []) {
        insNode.run(n.id, n.repertoireId, n.parentId ?? '', n.san, n.uci, n.from, n.to, n.promotion ?? null, n.ply, n.fen);
      }
      const insStats = this.db.prepare(
        'INSERT INTO variation_stats (repertoire_id,line_key,appearances,successes,total_response_ms,response_count,updated_at) VALUES (?,?,?,?,?,?,?)',
      );
      for (const s of data.variationStats ?? []) {
        insStats.run(s.repertoireId, s.lineKey, s.appearances ?? 0, s.successes ?? 0, s.totalResponseMs ?? 0, s.responseCount ?? 0, s.updatedAt ?? Date.now());
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return this.counts();
  }

  close() {
    try { this.db.close(); } catch { /* ignore */ }
  }
}

module.exports = { Store };
