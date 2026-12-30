import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mergeDbData, validateDbData } from '../src/domain/backupDb';
import type { TreeNode } from '../src/domain/types';

const require = createRequire(import.meta.url);
const { Store } = require('../electron/store.cjs') as any;
const backupLib = require('../electron/backup.cjs') as any;

let dir: string;
let dbPath: string;
let backupPath: string;
let stageDir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'pawn-backup-test-'));
  dbPath = path.join(dir, 'pawn.db');
  backupPath = path.join(dir, 'pawn-backup-test.pawnbackup');
  stageDir = path.join(dir, 'staged');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function seedStore() {
  const store = new Store(dbPath);
  const rep = store.createRepertoire({ name: 'Sicilian', colorPref: 'black', boardOrientation: 'b' });
  store.addLine(rep.id, [
    { san: 'e4', uci: 'e2e4', from: 'e2', to: 'e4', promotion: null, fen: 'fen-e4', color: 'w', flags: 'b' },
    { san: 'c5', uci: 'c7c5', from: 'c7', to: 'c5', promotion: null, fen: 'fen-c5', color: 'b', flags: 'p' },
  ]);
  store.recordVariationAttempt(rep.id, 'e2e4,c7c5', {
    success: true, totalResponseMs: 1200, responseCount: 1,
  });
  store.checkpoint();
  return { store, rep };
}

describe('pawn backup archive (electron core)', () => {
  it('creates a backup that inspects with correct counts and preferences', () => {
    const { store } = seedStore();
    const counts = store.counts();
    backupLib.createBackupFile({
      dbPath,
      preferences: { settings: { sound: false }, trainingSession: { queue: { entries: [] } } },
      appVersion: '1.2.3',
      outPath: backupPath,
      counts,
    });
    store.close();

    const inspected = backupLib.inspectBackupFile(backupPath, stageDir);
    expect(inspected.preview.databaseKind).toBe('sqlite');
    expect(inspected.preview.appVersion).toBe('1.2.3');
    expect(inspected.preview.repertoireCount).toBe(1);
    expect(inspected.preview.nodeCount).toBe(2);
    expect(inspected.preview.variationStatsCount).toBe(1);
    expect(inspected.preview.hasSettings).toBe(true);
    expect(inspected.preview.hasTrainingSession).toBe(true);
    expect(inspected.preferences.settings).toEqual({ sound: false });
  });

  it('restored database preserves repertoires, orientation, moves and stats', () => {
    const { store, rep } = seedStore();
    backupLib.createBackupFile({
      dbPath, preferences: {}, appVersion: '1', outPath: backupPath, counts: store.counts(),
    });
    store.close();
    // Wipe the live DB, then "restore" by opening the staged backup DB.
    rmSync(dbPath);
    const inspected = backupLib.inspectBackupFile(backupPath, stageDir);
    const restored = new Store(inspected.stagedDbPath);
    const reps = restored.listRepertoires();
    expect(reps).toHaveLength(1);
    expect(reps[0].id).toBe(rep.id);
    expect(reps[0].name).toBe('Sicilian');
    expect(reps[0].boardOrientation).toBe('b');
    expect(restored.getNodes(rep.id)).toHaveLength(2);
    const stats = restored.getVariationStats(rep.id, 'e2e4,c7c5');
    expect(stats?.successes).toBe(1);
    restored.close();
  });

  it('merge adds copies with remapped ids and preserved relationships', () => {
    const { store, rep } = seedStore();
    backupLib.createBackupFile({
      dbPath, preferences: {}, appVersion: '1', outPath: backupPath, counts: store.counts(),
    });
    const inspected = backupLib.inspectBackupFile(backupPath, stageDir);
    const merged = store.mergeFromDb(inspected.stagedDbPath);
    expect(merged.repertoires).toBe(1);
    expect(merged.nodes).toBe(2);
    const reps = store.listRepertoires();
    expect(reps).toHaveLength(2);
    const copy = reps.find((r: any) => r.id !== rep.id);
    expect(copy.name).toBe('Sicilian (imported)');
    expect(copy.boardOrientation).toBe('b');
    const copyNodes = store.getNodes(copy.id);
    expect(copyNodes).toHaveLength(2);
    const rootNode = copyNodes.find((n: any) => n.parentId === null);
    expect(rootNode.san).toBe('e4');
    expect(copyNodes.find((n: any) => n.parentId === rootNode.id)?.san).toBe('c5');
    expect(store.getVariationStats(copy.id, 'e2e4,c7c5')?.successes).toBe(1);
    store.close();
  });

  it('rejects corrupt, truncated and foreign files', () => {
    const { store } = seedStore();
    backupLib.createBackupFile({
      dbPath, preferences: {}, appVersion: '1', outPath: backupPath, counts: store.counts(),
    });
    store.close();
    const good = readFileSync(backupPath);
    // Truncated
    writeFileSync(path.join(dir, 'trunc.pawnbackup'), good.subarray(0, Math.floor(good.length / 2)));
    expect(() => backupLib.inspectBackupFile(path.join(dir, 'trunc.pawnbackup'), stageDir)).toThrow();
    // CRC corruption in the middle
    const bad = Buffer.from(good);
    bad[Math.floor(bad.length / 2)] ^= 0xff;
    writeFileSync(path.join(dir, 'bad.pawnbackup'), bad);
    expect(() => backupLib.inspectBackupFile(path.join(dir, 'bad.pawnbackup'), stageDir)).toThrow(/CRC/);
    // Not a backup at all
    writeFileSync(path.join(dir, 'plain.txt'), 'hello');
    expect(() => backupLib.inspectBackupFile(path.join(dir, 'plain.txt'), stageDir)).toThrow(/Not a valid Pawn backup/);
    // Valid ZIP, wrong manifest
    const foreign = backupLib.writeZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'other', formatVersion: 1 })) },
    ]);
    writeFileSync(path.join(dir, 'foreign.pawnbackup'), foreign);
    expect(() => backupLib.inspectBackupFile(path.join(dir, 'foreign.pawnbackup'), stageDir)).toThrow(/not a Pawn backup/i);
    // Future format version must be refused, not silently misread
    const future = backupLib.writeZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'pawn-backup', formatVersion: 99, createdAt: 1 })) },
      { name: 'database/pawn-data.json', data: Buffer.from(JSON.stringify({ repertoires: [], nodes: [] })) },
    ]);
    writeFileSync(path.join(dir, 'future.pawnbackup'), future);
    expect(() => backupLib.inspectBackupFile(path.join(dir, 'future.pawnbackup'), stageDir)).toThrow(/format version 99/);
  });

  it('JSON-kind backups (browser-created) inspect and merge via replaceWithData', () => {
    const { store } = seedStore();
    // Simulate a browser backup payload.
    const jsonDb = {
      repertoires: [{
        id: 'browser-1', name: 'Browser Rep', description: '', colorPref: 'white',
        openingName: '', boardOrientation: 'b', createdAt: 5, updatedAt: 6,
      }],
      nodes: [{
        id: 'bn1', repertoireId: 'browser-1', parentId: null, san: 'd4', uci: 'd2d4',
        from: 'd2', to: 'd4', promotion: null, ply: 1, fen: 'fen',
      }] as TreeNode[],
      variationStats: [],
    };
    // Merge path (no wipe)
    const merged = store.mergeFromData(jsonDb);
    expect(merged.repertoires).toBe(1);
    expect(store.getNodes('browser-1')).toHaveLength(0); // remapped to fresh ids
    const imported = store.listRepertoires().find((r: any) => r.name === 'Browser Rep');
    expect(imported.boardOrientation).toBe('b');
    expect(store.getNodes(imported.id)).toHaveLength(1);
    // Replace path (preserves ids)
    store.replaceWithData(jsonDb);
    const afterReplace = store.listRepertoires();
    expect(afterReplace).toHaveLength(1);
    expect(afterReplace[0].id).toBe('browser-1');
    expect(store.getNodes('browser-1')).toHaveLength(1);
    store.close();
  });
});

describe('backupDb (browser JSON merge/validate)', () => {
  const node = (id: string, repertoireId: string, parentId: string | null, san: string, uci: string, ply: number): TreeNode => ({
    id, repertoireId, parentId, san, uci, from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: null, ply, fen: '',
  });

  it('merge remaps ids, preserves tree shape and suffixes name collisions', () => {
    let k = 0;
    const fresh = () => `fresh-${++k}`;
    const current: any = {
      repertoires: [{ id: 'r1', name: 'Rep', description: '', colorPref: 'both', openingName: '', boardOrientation: 'w', createdAt: 1, updatedAt: 1 }],
      nodes: [],
      variationStats: [],
    };
    const incoming = validateDbData({
      repertoires: [{ id: 'old', name: 'Rep', description: '', colorPref: 'black', openingName: '', boardOrientation: 'b', createdAt: 2, updatedAt: 2 }],
      nodes: [node('n1', 'old', null, 'e4', 'e2e4', 1), node('n2', 'old', 'n1', 'c5', 'c7c5', 2)],
      variationStats: [{ repertoireId: 'old', lineKey: 'e2e4,c7c5', appearances: 2, successes: 1, totalResponseMs: 10, responseCount: 2, updatedAt: 3 }],
    });
    const merged = mergeDbData(current, incoming, fresh);
    expect(merged.repertoireCount).toBe(1);
    expect(merged.nodeCount).toBe(2);
    const copy = merged.db.repertoires.find((r) => r.name === 'Rep (imported)')!;
    expect(copy.boardOrientation).toBe('b');
    const copyNodes = merged.db.nodes;
    const root = copyNodes.find((n) => n.parentId === null)!;
    expect(copyNodes.find((n) => n.parentId === root.id)?.san).toBe('c5');
    expect(merged.db.variationStats?.[0].repertoireId).toBe(copy.id);
  });

  it('validateDbData rejects malformed payloads', () => {
    expect(() => validateDbData(null)).toThrow();
    expect(() => validateDbData({ repertoires: [] })).toThrow();
    expect(() => validateDbData({
      repertoires: [{ id: 'r', name: 'X' }],
      nodes: [node('n', 'other-rep', null, 'e4', 'e2e4', 1)],
    })).toThrow(/not in the backup/);
  });
});
