import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Repertoire, TreeNode } from './domain/types';
import { getApi } from './storage/api';
import { seedIfEmpty } from './seed';
import { useSettings, type Settings } from './settings';
import type { BackupPreview, BackupRestoreMode, BackupRestoreOutcome } from './storage/api';
import { Library } from './views/Library';
import { BuildView } from './views/BuildView';
import { TrainView, type TrainResume } from './views/TrainView';
import { AnalyzeView } from './views/AnalyzeView';
import { pieceUrl } from './settings';

type View = 'library' | 'build' | 'train' | 'analyze';

export default function App() {
  const api = useMemo(() => getApi(), []);
  const [settings, updateSettings] = useSettings();
  const [repertoires, setRepertoires] = useState<Repertoire[]>([]);
  const [nodesByRep, setNodesByRep] = useState<Map<string, TreeNode[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>('library');
  const [buildRepId, setBuildRepId] = useState<string | undefined>(undefined);
  const [buildPath, setBuildPath] = useState<string[] | undefined>(undefined);
  const [trainRepId, setTrainRepId] = useState<string | undefined>(undefined);
  const [trainKey, setTrainKey] = useState(0);
  const [trainResume, setTrainResume] = useState<TrainResume | null>(null);
  const [returnToTraining, setReturnToTraining] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3400);
  }, []);

  const reload = useCallback(async () => {
    const reps = await api.listRepertoires();
    const allNodes = await api.getAllNodes();
    const byRep = new Map<string, TreeNode[]>();
    for (const r of reps) byRep.set(r.id, []);
    for (const n of allNodes) {
      const arr = byRep.get(n.repertoireId) ?? [];
      arr.push(n);
      byRep.set(n.repertoireId, arr);
    }
    setRepertoires(reps);
    setNodesByRep(byRep);
  }, [api]);

  useEffect(() => {
    (async () => {
      try {
        await seedIfEmpty(api);
        await reload();
      } catch (e) {
        notify(`Failed to load data: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setLoading(false);
      }
    })();
  }, [api, reload, notify]);

  function openBuild(repId: string) {
    setBuildRepId(repId);
    setBuildPath([]);
    setReturnToTraining(false);
    setView('build');
  }

  function trainRep(repId: string) {
    setTrainRepId(repId);
    setTrainResume(null);
    setTrainKey((k) => k + 1);
    setView('train');
  }

  function handleEditDuringTraining(repId: string, path: string[], resume: TrainResume) {
    setBuildRepId(repId);
    setBuildPath(path);
    setTrainResume(resume);
    setReturnToTraining(true);
    setView('build');
  }

  async function handleBackupRestored(outcome: BackupRestoreOutcome) {
    if (outcome.settings && typeof outcome.settings === 'object') {
      updateSettings(outcome.settings as Partial<Settings>);
    }
    try {
      if (outcome.result.mode === 'replace') {
        if (outcome.trainingSession) {
          localStorage.setItem('pawn/train-session/v1', JSON.stringify(outcome.trainingSession));
        } else {
          localStorage.removeItem('pawn/train-session/v1');
        }
      }
    } catch { /* best-effort */ }
    await reload();
    // Remount Train so it re-reads the (possibly restored) persisted session.
    setTrainKey((k) => k + 1);
  }

  function backToTraining() {
    setReturnToTraining(false);
    setTrainRepId(trainResume?.scope.repId);
    setTrainKey((k) => k + 1);
    setView('train');
  }

  if (loading) {
    return (
      <div className="app loading">
        <p>Loading Pawn…</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="brand-piece" src={`${import.meta.env.BASE_URL}icon.png`} alt="" />
          <span className="brand-name">Pawn</span>
          <span className="brand-sub">Opening repertoire trainer</span>
        </div>
        <nav className="main-nav">
          <button className={view === 'library' ? 'active' : ''} onClick={() => setView('library')}>Repertoires</button>
          <button className={view === 'build' ? 'active' : ''} onClick={() => { setReturnToTraining(false); setBuildPath([]); setView('build'); }}>Build</button>
          <button className={view === 'train' ? 'active' : ''} onClick={() => setView('train')}>Train</button>
          <button className={view === 'analyze' ? 'active' : ''} onClick={() => setView('analyze')}>Analyze</button>
        </nav>
        <button className="btn ghost" onClick={() => setShowSettings(true)}>Settings</button>
      </header>

      <main className="main">
        {view === 'library' && (
          <Library
            api={api}
            repertoires={repertoires}
            nodesByRep={nodesByRep}
            onChanged={reload}
            onOpenBuild={openBuild}
            onTrainRep={trainRep}
            notify={notify}
          />
        )}
        {view === 'build' && (
          <BuildView
            key={`${buildRepId ?? 'none'}-${returnToTraining ? 'edit' : 'plain'}`}
            api={api}
            repertoires={repertoires}
            nodesByRep={nodesByRep}
            initialRepId={buildRepId}
            initialPath={buildPath}
            settings={settings}
            onChanged={reload}
            onBackToTraining={returnToTraining ? backToTraining : undefined}
            onGoToLibrary={() => setView('library')}
            notify={notify}
          />
        )}
        {view === 'train' && (
          <TrainView
            key={`train-${trainKey}`}
            api={api}
            repertoires={repertoires}
            nodesByRep={nodesByRep}
            settings={settings}
            notify={notify}
            onEditDuringTraining={handleEditDuringTraining}
            onReturnToLibrary={() => setView('library')}
            resume={trainResume}
            initialRepId={trainRepId}
            resumeConsumed={() => setTrainResume(null)}
          />
        )}
        {view === 'analyze' && (
          <AnalyzeView
            api={api}
            repertoires={repertoires}
            settings={settings}
            updateSettings={updateSettings}
            notify={notify}
          />
        )}
      </main>

      <footer className="statusbar">
        <span>{api.kind === 'electron' ? 'Desktop app · data in local SQLite · Stockfish offline' : 'Browser preview · Stockfish needs the desktop app'}</span>
        <span className="muted">{repertoires.length} repertoire(s)</span>
      </footer>

      {showSettings && (
        <SettingsModal
          settings={settings}
          update={updateSettings}
          onClose={() => setShowSettings(false)}
          api={api}
          notify={notify}
          onDataRestored={handleBackupRestored}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

const TRAIN_SESSION_KEY = 'pawn/train-session/v1';

function readTrainingSession(): unknown | null {
  try {
    const raw = localStorage.getItem(TRAIN_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function SettingsModal({
  settings, update, onClose, api, notify, onDataRestored,
}: {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onClose: () => void;
  api: ReturnType<typeof getApi>;
  notify: (m: string) => void;
  onDataRestored: (outcome: BackupRestoreOutcome) => Promise<void>;
}) {
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>('replace');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);

  async function handleExportBackup() {
    setBackupBusy(true);
    setBackupError(null);
    try {
      const saved = await api.exportBackup({
        settings,
        trainingSession: readTrainingSession(),
        appVersion: '1.0.0',
      });
      if (saved) notify('Pawn backup saved. Keep it somewhere safe.');
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleInspectBackup() {
    setBackupBusy(true);
    setBackupError(null);
    try {
      const preview = await api.inspectBackup();
      if (preview) setBackupPreview(preview);
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleRestore() {
    setBackupBusy(true);
    setBackupError(null);
    try {
      const outcome = await api.restoreBackup(restoreMode);
      await onDataRestored(outcome);
      setBackupPreview(null);
      notify(
        restoreMode === 'replace'
          ? `Backup restored (replaced). Safety copy: ${outcome.result.safetyBackupPath ?? 'saved'}`
          : `Backup merged: ${outcome.result.repertoireCount} repertoire(s) added as copies.`,
      );
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : String(e));
    } finally {
      setBackupBusy(false);
    }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Settings</h2>

        <h3 className="settings-h">Pieces</h3>
        <div className="swatch-row">
          {(['alpha', 'cooke'] as const).map((set) => (
            <button
              key={set}
              className={`swatch${settings.pieceSet === set ? ' selected' : ''}`}
              onClick={() => update({ pieceSet: set })}
            >
              <img src={pieceUrl(set, 'w', 'n')} alt="" />
              <img src={pieceUrl(set, 'b', 'q')} alt="" />
              <span>{set === 'alpha' ? 'Alpha' : 'Cooke'}</span>
            </button>
          ))}
        </div>

        <h3 className="settings-h">Board</h3>
        <div className="swatch-row">
          {(['green', 'brown', 'blue', 'gray'] as const).map((t) => (
            <button
              key={t}
              className={`swatch board-swatch${settings.boardTheme === t ? ' selected' : ''}`}
              onClick={() => update({ boardTheme: t })}
            >
              <span
                className="mini-board"
                style={{
                  background: `linear-gradient(45deg, ${t === 'green' ? '#769656' : t === 'brown' ? '#B58863' : t === 'blue' ? '#8CA2AD' : '#9A9A9A'} 25%, ${t === 'green' ? '#EEEED2' : t === 'brown' ? '#F0D9B5' : t === 'blue' ? '#DEE3E6' : '#E8E8E8'} 25%, ${t === 'green' ? '#EEEED2' : t === 'brown' ? '#F0D9B5' : t === 'blue' ? '#DEE3E6' : '#E8E8E8'} 50%, ${t === 'green' ? '#769656' : t === 'brown' ? '#B58863' : t === 'blue' ? '#8CA2AD' : '#9A9A9A'} 50%, ${t === 'green' ? '#769656' : t === 'brown' ? '#B58863' : t === 'blue' ? '#8CA2AD' : '#9A9A9A'} 75%, ${t === 'green' ? '#EEEED2' : t === 'brown' ? '#F0D9B5' : t === 'blue' ? '#DEE3E6' : '#E8E8E8'} 75%)`,
                  backgroundSize: '16px 16px',
                }}
              />
              <span>{t[0].toUpperCase() + t.slice(1)}</span>
            </button>
          ))}
        </div>

        <h3 className="settings-h">Engine &amp; sound</h3>
        <label className="check-row"><input type="checkbox" checked={settings.sound} onChange={(e) => update({ sound: e.target.checked })} /> Sound</label>
        <label className="check-row"><input type="checkbox" checked={settings.showEvalBar} onChange={(e) => update({ showEvalBar: e.target.checked })} /> Evaluation bar</label>
        <label className="check-row"><input type="checkbox" checked={settings.showEngineMoves} onChange={(e) => update({ showEngineMoves: e.target.checked })} /> Engine top moves (MultiPV 5)</label>
        <label className="check-row"><input type="checkbox" checked={settings.showCoords} onChange={(e) => update({ showCoords: e.target.checked })} /> Board coordinates</label>
        <label className="field">
          <span>Engine depth</span>
          <select value={settings.engineDepth} onChange={(e) => update({ engineDepth: parseInt(e.target.value, 10) })}>
            {[12, 14, 16, 18, 20, 22, 24].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>

        <h3 className="settings-h">Backup &amp; restore</h3>
        <p className="muted small">
          A <strong>.pawnbackup</strong> file contains everything: all repertoires and moves, training
          statistics and mistakes, settings, and any in-progress training session. Export one before
          installing a new Pawn version, then restore it on the new version.
        </p>
        <div className="backup-actions">
          <button className="btn primary" disabled={backupBusy} onClick={() => void handleExportBackup()}>
            Export complete backup…
          </button>
          <button className="btn" disabled={backupBusy} onClick={() => void handleInspectBackup()}>
            Restore from backup…
          </button>
        </div>
        {backupError && <p className="muted small engine-error">{backupError}</p>}
        {backupPreview && (
          <div className="backup-preview">
            <p className="small">
              <strong>Backup found.</strong>{' '}
              {backupPreview.createdAt ? `Created ${new Date(backupPreview.createdAt).toLocaleString()}` : 'Unknown date'}
              {backupPreview.appVersion ? ` · from Pawn ${backupPreview.appVersion}` : ''} · format v{backupPreview.formatVersion}
              <br />
              {backupPreview.repertoireCount} repertoire(s) · {backupPreview.nodeCount} moves ·{' '}
              {backupPreview.variationStatsCount} training record(s)
              {backupPreview.hasSettings ? ' · includes settings' : ''}
              {backupPreview.hasTrainingSession ? ' · includes training session progress' : ''}
            </p>
            <label className="check-row">
              <input
                type="radio"
                name="restore-mode"
                checked={restoreMode === 'replace'}
                onChange={() => setRestoreMode('replace')}
              />
              <span>
                <strong>Replace everything</strong> — your current repertoires, moves and training
                statistics are replaced by the backup. A safety copy of your current data is saved
                first. Settings and session progress from the backup are applied too.
              </span>
            </label>
            <label className="check-row">
              <input
                type="radio"
                name="restore-mode"
                checked={restoreMode === 'merge'}
                onChange={() => setRestoreMode('merge')}
              />
              <span>
                <strong>Merge (add copies)</strong> — the backup's repertoires are added alongside
                yours as new copies (a name clash gets an “(imported)” suffix). Nothing current is
                changed or overwritten.
              </span>
            </label>
            <div className="modal-actions">
              <button className="btn" disabled={backupBusy} onClick={() => setBackupPreview(null)}>Cancel</button>
              <button
                className={`btn ${restoreMode === 'replace' ? 'danger-solid' : 'primary'}`}
                disabled={backupBusy}
                onClick={() => void handleRestore()}
              >
                {restoreMode === 'replace' ? 'Replace with this backup' : 'Merge this backup in'}
              </button>
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
