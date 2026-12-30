const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./store.cjs');
const { StockfishEngine } = require('./engine.cjs');
const backupLib = require('./backup.cjs');

const isDev = !app.isPackaged;
let mainWindow = null;
let store = null;
let engine = null;

function stockfishPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'stockfish', 'stockfish-windows-x86-64-universal.exe');
  }
  return path.join(__dirname, '..', 'assets', 'stockfish', 'stockfish-windows-x86-64-universal.exe');
}

function appIconPath() {
  // build/icon.png in dev; dist/icon.png (Vite copy of public/icon.png) when packaged.
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'dist', 'icon.png'),
    path.join(__dirname, '..', 'public', 'icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#262421',
    icon: appIconPath(),
    title: 'Pawn',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    const devPort = process.env.PAWN_DEV_PORT || '5173';
    mainWindow.loadURL(`http://localhost:${devPort}`);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  store = new Store(path.join(userData, 'pawn.db'));

  const sfPath = stockfishPath();
  engine = new StockfishEngine(sfPath);
  if (fs.existsSync(sfPath)) {
    try { engine.start(); } catch { /* engine optional at startup */ }
  }

  // ---- IPC: persistence ----
  const wrap = (fn) => async (...args) => {
    try { return await fn(...args); }
    catch (e) { throw new Error(e && e.message ? e.message : String(e)); }
  };

  ipcMain.handle('pawn:listRepertoires', wrap(() => store.listRepertoires()));
  ipcMain.handle('pawn:createRepertoire', wrap((_, input) => store.createRepertoire(input)));
  ipcMain.handle('pawn:updateRepertoire', wrap((_, id, patch) => store.updateRepertoire(id, patch)));
  ipcMain.handle('pawn:deleteRepertoire', wrap((_, id) => store.deleteRepertoire(id)));
  ipcMain.handle('pawn:duplicateRepertoire', wrap((_, id) => store.duplicateRepertoire(id)));
  ipcMain.handle('pawn:getNodes', wrap((_, repId) => store.getNodes(repId)));
  ipcMain.handle('pawn:getAllNodes', wrap(() => store.getAllNodes()));
  ipcMain.handle('pawn:addLine', wrap((_, repId, moves) => store.addLine(repId, moves)));
  ipcMain.handle('pawn:deleteNode', wrap((_, nodeId) => store.deleteNode(nodeId)));
  ipcMain.handle('pawn:getVariationStats', wrap((_, repId, key) => store.getVariationStats(repId, key)));
  ipcMain.handle('pawn:recordVariationAttempt', wrap((_, repId, key, outcome) => store.recordVariationAttempt(repId, key, outcome)));

  // ---- IPC: engine ----
  ipcMain.handle('pawn:engineStatus', wrap(() => {
    const st = engine ? engine.status() : { available: false };
    return {
      available: !!st.available,
      path: st.path,
      error: st.available ? undefined : 'Stockfish executable not found or failed to start.',
    };
  }));
  ipcMain.handle('pawn:engineAnalyze', wrap(async (_, fen, depth) => {
    if (!engine || !engine.status().available) {
      if (engine && fs.existsSync(sfPath)) { try { engine.start(); } catch { /* ignore */ } }
    }
    if (!engine || !engine.status().available) throw new Error('Stockfish unavailable.');
    const lines = await engine.analyze(fen, depth ?? 18);
    return lines;
  }));

  // ---- IPC: files ----
  ipcMain.handle('pawn:pickPgnText', wrap(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import PGN',
      properties: ['openFile'],
      filters: [{ name: 'PGN files', extensions: ['pgn', 'txt'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return fs.readFileSync(result.filePaths[0], 'utf-8');
  }));
  // ---- IPC: backup & restore ----
  const dbPath = path.join(userData, 'pawn.db');
  const backupDir = path.join(userData, 'backups');
  let stagedBackup = null; // { stagedDbPath, stagedJson, preferences, preview }

  function backupFileName(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `pawn-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.pawnbackup`;
  }

  ipcMain.handle('pawn:exportBackup', wrap(async (_, input) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Pawn backup',
      defaultPath: backupFileName(new Date()),
      filters: [{ name: 'Pawn backup', extensions: ['pawnbackup'] }],
    });
    if (result.canceled || !result.filePath) return false;
    store.checkpoint();
    backupLib.createBackupFile({
      dbPath,
      preferences: {
        settings: (input && input.settings) ?? null,
        trainingSession: (input && input.trainingSession) ?? null,
      },
      appVersion: app.getVersion(),
      outPath: result.filePath,
      counts: store.counts(),
    });
    return true;
  }));

  ipcMain.handle('pawn:inspectBackup', wrap(async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Restore Pawn backup — select a .pawnbackup file',
      properties: ['openFile'],
      filters: [
        { name: 'Pawn backup', extensions: ['pawnbackup', 'zip'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const inspected = backupLib.inspectBackupFile(result.filePaths[0], path.join(backupDir, 'staged'));
    stagedBackup = inspected;
    return inspected.preview;
  }));

  ipcMain.handle('pawn:restoreBackup', wrap(async (_, mode) => {
    if (!stagedBackup) throw new Error('No backup staged — inspect a backup first.');
    if (mode !== 'replace' && mode !== 'merge') throw new Error('Unknown restore mode.');
    const { stagedDbPath, stagedJson, preferences, preview } = stagedBackup;
    let result;
    let settings = null;
    let trainingSession = null;

    if (mode === 'merge') {
      const merged = stagedDbPath
        ? store.mergeFromDb(stagedDbPath)
        : store.mergeFromData(stagedJson);
      result = {
        mode,
        repertoireCount: merged.repertoires,
        nodeCount: merged.nodes,
      };
    } else {
      // Replace: safety copy of the current database FIRST, then swap contents.
      store.checkpoint();
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safetyPath = path.join(backupDir, `pawn-pre-restore-${stamp}.db`);
      fs.copyFileSync(dbPath, safetyPath);
      if (stagedDbPath) {
        store.close();
        for (const suffix of ['', '-wal', '-shm']) {
          try { fs.unlinkSync(dbPath + suffix); } catch { /* not present */ }
        }
        fs.copyFileSync(stagedDbPath, dbPath);
        store = new Store(dbPath);
      } else {
        store.replaceWithData(stagedJson);
      }
      result = {
        mode,
        repertoireCount: preview.repertoireCount,
        nodeCount: preview.nodeCount,
        safetyBackupPath: safetyPath,
      };
      settings = (preferences && preferences.settings) ?? null;
      trainingSession =
        preferences && 'trainingSession' in preferences ? preferences.trainingSession : null;
    }
    stagedBackup = null;
    return { result, settings, trainingSession };
  }));

  ipcMain.handle('pawn:savePgnText', wrap(async (_, defaultName, content) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export PGN',
      defaultPath: defaultName,
      filters: [{ name: 'PGN files', extensions: ['pgn'] }],
    });
    if (result.canceled || !result.filePath) return false;
    fs.writeFileSync(result.filePath, content, 'utf-8');
    return true;
  }));

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (engine) engine.shutdown();
  if (store) store.close();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (engine) engine.shutdown();
  if (store) store.close();
});
