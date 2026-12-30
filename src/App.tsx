import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Repertoire, TreeNode } from './domain/types';
import { getApi } from './storage/api';
import { seedIfEmpty } from './seed';
import { useSettings, type Settings } from './settings';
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
        <SettingsModal settings={settings} update={updateSettings} onClose={() => setShowSettings(false)} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SettingsModal({
  settings, update, onClose,
}: {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onClose: () => void;
}) {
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

        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
