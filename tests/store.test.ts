import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { Store } = require('../electron/store.cjs') as any;
const { DatabaseSync } = require('node:sqlite') as any;

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'pawn-store-test-'));
  dbPath = path.join(dir, 'pawn.db');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('electron store: repertoire board orientation', () => {
  it('new repertoires default to White orientation', () => {
    const store = new Store(dbPath);
    const rep = store.createRepertoire({ name: 'Fresh' });
    expect(rep.boardOrientation).toBe('w');
    store.close();
  });

  it('saved orientation persists across reopen and is per-repertoire', () => {
    const store = new Store(dbPath);
    const a = store.createRepertoire({ name: 'A' });
    const b = store.createRepertoire({ name: 'B' });
    store.updateRepertoire(a.id, { boardOrientation: 'b' });
    store.close();

    const reopened = new Store(dbPath);
    const reps = reopened.listRepertoires();
    expect(reps.find((r: any) => r.id === a.id)?.boardOrientation).toBe('b');
    expect(reps.find((r: any) => r.id === b.id)?.boardOrientation).toBe('w');
    reopened.close();
  });

  it('updating other fields does not reset the saved orientation', () => {
    const store = new Store(dbPath);
    const rep = store.createRepertoire({ name: 'Keep', boardOrientation: 'b' });
    const renamed = store.updateRepertoire(rep.id, { name: 'Renamed' });
    expect(renamed.boardOrientation).toBe('b');
    store.close();
  });

  it('duplicate copies the saved orientation independently', () => {
    const store = new Store(dbPath);
    const rep = store.createRepertoire({ name: 'Src', boardOrientation: 'b' });
    const copy = store.duplicateRepertoire(rep.id);
    expect(copy.boardOrientation).toBe('b');
    store.updateRepertoire(copy.id, { boardOrientation: 'w' });
    expect(store.listRepertoires().find((r: any) => r.id === rep.id)?.boardOrientation).toBe('b');
    store.close();
  });

  it('migrates a pre-orientation database: default White, rows intact', () => {
    // Build a DB with the OLD schema (no board_orientation) and one row.
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE repertoires (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        color_pref TEXT NOT NULL DEFAULT 'both', opening_name TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
    `);
    raw.prepare(
      'INSERT INTO repertoires (id,name,description,color_pref,opening_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
    ).run('old-1', 'Legacy', 'desc', 'black', 'Old Opening', 111, 222);
    raw.close();

    const store = new Store(dbPath);
    const reps = store.listRepertoires();
    expect(reps).toHaveLength(1);
    expect(reps[0].id).toBe('old-1');
    expect(reps[0].name).toBe('Legacy');
    expect(reps[0].colorPref).toBe('black'); // untouched by migration
    expect(reps[0].boardOrientation).toBe('w');
    // And the migrated DB accepts orientation updates.
    expect(store.updateRepertoire('old-1', { boardOrientation: 'b' }).boardOrientation).toBe('b');
    store.close();

    const again = new Store(dbPath);
    expect(again.listRepertoires()[0].boardOrientation).toBe('b');
    again.close();
  });
});
