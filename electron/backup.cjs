/**
 * Pawn backup archives (.pawnbackup): a ZIP containing manifest.json,
 * database/pawn-data.sqlite (or pawn-data.json for browser-created backups),
 * settings/preferences.json and metadata/backup-info.json.
 * ZIP writing uses stored entries (no compression dependency); reading also
 * accepts deflate via zlib. Every entry is CRC-checked on read.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');

const FORMAT = 'pawn-backup';
const FORMAT_VERSION = 1;

/* ---------------- CRC32 + ZIP ---------------- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

function writeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (b) => { chunks.push(b); offset += b.length; };
  const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff, 0); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf-8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const crc = crc32(data);
    const localOffset = offset;
    push(Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(DOS_DATE), u32(crc),
      u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), nameBytes, data,
    ]));
    central.push(Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(DOS_DATE), u32(crc),
      u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0),
      u32(0), u32(localOffset), nameBytes,
    ]));
  }
  const centralStart = offset;
  for (const c of central) push(c);
  const centralSize = offset - centralStart;
  push(Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(centralSize), u32(centralStart), u16(0),
  ]));
  return Buffer.concat(chunks);
}

function readZip(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid Pawn backup (ZIP archive not found).');
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Corrupt backup archive (bad central directory).');
    const method = buf.readUInt16LE(pos + 10);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const storedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf-8');
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Corrupt backup archive (bad local header).');
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + storedSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`Unsupported compression in backup archive (method ${method}).`);
    if (crc32(data) !== expectedCrc) throw new Error(`Corrupt backup archive (CRC mismatch on ${name}).`);
    out.set(name, data);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* ---------------- SQLite validation / counts ---------------- */
function sqliteCounts(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const t of ['repertoires', 'nodes']) {
      if (!tables.includes(t)) throw new Error(`Backup database is missing the ${t} table.`);
    }
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const first = integrity && Object.values(integrity)[0];
    if (first !== 'ok') throw new Error(`Backup database failed its integrity check (${first}).`);
    const count = (t) => db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
    return {
      repertoires: count('repertoires'),
      nodes: count('nodes'),
      variationStats: tables.includes('variation_stats') ? count('variation_stats') : 0,
    };
  } finally {
    db.close();
  }
}

/* ---------------- Backup create / inspect ---------------- */
function parseJsonEntry(entries, name) {
  const raw = entries.get(name);
  if (!raw) return null;
  try {
    return JSON.parse(raw.toString('utf-8'));
  } catch {
    throw new Error(`Backup entry ${name} is not valid JSON.`);
  }
}

function createBackupFile({ dbPath, preferences, appVersion, outPath, counts }) {
  const createdAt = Date.now();
  const databaseBytes = fs.readFileSync(dbPath);
  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    createdAt,
    appVersion: appVersion ?? null,
    databaseKind: 'sqlite',
    entries: ['manifest.json', 'database/pawn-data.sqlite', 'settings/preferences.json', 'metadata/backup-info.json'],
  };
  const info = { createdAt, appVersion: appVersion ?? null, ...counts };
  const zip = writeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8') },
    { name: 'database/pawn-data.sqlite', data: databaseBytes },
    { name: 'settings/preferences.json', data: Buffer.from(JSON.stringify(preferences ?? {}, null, 2), 'utf-8') },
    { name: 'metadata/backup-info.json', data: Buffer.from(JSON.stringify(info, null, 2), 'utf-8') },
  ]);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, zip);
  return { manifest, info, size: zip.length };
}

/**
 * Validate a .pawnbackup file. Extracts its database to extractDir (a
 * staging file) so the caller can restore/merge without touching live data.
 * Throws (with a user-facing message) on any format/version/corruption issue.
 */
function inspectBackupFile(filePath, extractDir) {
  const buf = fs.readFileSync(filePath);
  const entries = readZip(buf);
  const manifest = parseJsonEntry(entries, 'manifest.json');
  if (!manifest) throw new Error('This file is not a Pawn backup (manifest.json missing).');
  if (manifest.format !== FORMAT) throw new Error('This file is not a Pawn backup (unknown format).');
  if (typeof manifest.formatVersion !== 'number' || manifest.formatVersion > FORMAT_VERSION) {
    throw new Error(`This backup uses format version ${manifest.formatVersion}, which this Pawn version cannot read (supported up to ${FORMAT_VERSION}).`);
  }
  if (manifest.formatVersion < 1) throw new Error('This backup has an unsupported format version.');

  const preferences = parseJsonEntry(entries, 'settings/preferences.json') ?? {};
  const info = parseJsonEntry(entries, 'metadata/backup-info.json') ?? {};

  let databaseKind;
  let counts;
  let stagedDbPath = null;
  let stagedJson = null;
  if (entries.has('database/pawn-data.sqlite')) {
    databaseKind = 'sqlite';
    fs.mkdirSync(extractDir, { recursive: true });
    stagedDbPath = path.join(extractDir, 'staged-pawn-data.sqlite');
    fs.writeFileSync(stagedDbPath, entries.get('database/pawn-data.sqlite'));
    counts = sqliteCounts(stagedDbPath);
  } else if (entries.has('database/pawn-data.json')) {
    databaseKind = 'json';
    stagedJson = parseJsonEntry(entries, 'database/pawn-data.json');
    if (!stagedJson || !Array.isArray(stagedJson.repertoires) || !Array.isArray(stagedJson.nodes)) {
      throw new Error('Backup database (JSON) has an unexpected format.');
    }
    counts = {
      repertoires: stagedJson.repertoires.length,
      nodes: stagedJson.nodes.length,
      variationStats: Array.isArray(stagedJson.variationStats) ? stagedJson.variationStats.length : 0,
    };
  } else {
    throw new Error('Backup is incomplete: no database found in the archive.');
  }

  return {
    preview: {
      createdAt: typeof manifest.createdAt === 'number' ? manifest.createdAt : (info.createdAt ?? null),
      appVersion: manifest.appVersion ?? info.appVersion ?? null,
      formatVersion: manifest.formatVersion,
      databaseKind,
      repertoireCount: counts.repertoires,
      nodeCount: counts.nodes,
      variationStatsCount: counts.variationStats,
      hasSettings: !!(preferences && preferences.settings),
      hasTrainingSession: !!(preferences && preferences.trainingSession),
    },
    preferences,
    stagedDbPath,
    stagedJson,
    counts,
  };
}

module.exports = {
  FORMAT,
  FORMAT_VERSION,
  crc32,
  writeZip,
  readZip,
  sqliteCounts,
  createBackupFile,
  inspectBackupFile,
};
