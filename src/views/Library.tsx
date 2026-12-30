import { useMemo, useState } from 'react';
import type { ColorPref, Repertoire, TreeNode } from '../domain/types';
import { enumerateLineUcis } from '../domain/tree';
import { parsePgn, trieToPgn } from '../domain/pgn';
import { buildTrie } from '../domain/tree';
import type { PawnApi } from '../storage/api';

export interface LibraryProps {
  api: PawnApi;
  repertoires: Repertoire[];
  nodesByRep: Map<string, TreeNode[]>;
  onChanged: () => Promise<void>;
  onOpenBuild: (repId: string) => void;
  onTrainRep: (repId: string) => void;
  notify: (msg: string) => void;
}

export function Library(props: LibraryProps) {
  const { api, repertoires, nodesByRep, onChanged, onOpenBuild, onTrainRep, notify } = props;
  const [editing, setEditing] = useState<Repertoire | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Repertoire | null>(null);
  const [importState, setImportState] = useState<{ text: string; gameCount: number; lineCount: number } | null>(null);
  const [importTarget, setImportTarget] = useState<string>('new');
  const [importName, setImportName] = useState('Imported repertoire');
  const [importColor, setImportColor] = useState<ColorPref>('both');

  const stats = useMemo(() => {
    const m = new Map<string, { lines: number; moves: number }>();
    for (const r of repertoires) {
      const nodes = nodesByRep.get(r.id) ?? [];
      m.set(r.id, { lines: enumerateLineUcis(nodes).length, moves: nodes.length });
    }
    return m;
  }, [repertoires, nodesByRep]);

  async function handleExportAllPgn() {
    if (repertoires.length === 0) { notify('No repertoires to export.'); return; }
    // One PGN game per repertoire (Event header = repertoire name), so the
    // file re-imports cleanly and repertoires stay clearly separated.
    const parts = repertoires.map((rep) => {
      const trie = buildTrie([nodesByRep.get(rep.id) ?? []]);
      return trieToPgn(trie, { name: rep.name, openingName: rep.openingName || undefined });
    });
    const ok = await api.savePgnText('pawn-repertoires.pgn', parts.join('\n'));
    if (ok) notify(`Exported all ${repertoires.length} repertoire(s) as PGN.`);
  }

  async function handleExport(rep: Repertoire) {
    const nodes = nodesByRep.get(rep.id) ?? [];
    const trie = buildTrie([nodes]);
    const pgn = trieToPgn(trie, { name: rep.name, openingName: rep.openingName || undefined });
    const fname = rep.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'repertoire';
    const ok = await api.savePgnText(`${fname}.pgn`, pgn);
    if (ok) notify(`Exported “${rep.name}” as PGN.`);
  }

  async function handlePickImport() {
    const text = await api.pickPgnText();
    if (!text) return;
    try {
      const games = parsePgn(text);
      const lineCount = games.reduce((a, g) => a + g.lines.length, 0);
      if (lineCount === 0) {
        notify('No moves found in that PGN file.');
        return;
      }
      const first = games[0];
      const suggested =
        first.headers['Opening'] || first.headers['Event'] !== '?' ? first.headers['Opening'] || '' : '';
      setImportName(suggested && suggested !== '?' ? suggested : 'Imported repertoire');
      setImportState({ text, gameCount: games.length, lineCount });
      setImportTarget('new');
    } catch (e) {
      notify(`Could not parse PGN: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function doImport() {
    if (!importState) return;
    try {
      let repId = importTarget;
      if (importTarget === 'new') {
        const rep = await api.createRepertoire({ name: importName || 'Imported repertoire', colorPref: importColor });
        repId = rep.id;
      }
      const games = parsePgn(importState.text);
      let added = 0;
      let skipped = 0;
      for (const game of games) {
        for (const line of game.lines) {
          if (line.length === 0) continue;
          try {
            await api.addLine(repId, line);
            added++;
          } catch {
            skipped++;
          }
        }
      }
      await onChanged();
      notify(`Imported ${added} line(s)${skipped ? `, skipped ${skipped} invalid` : ''}.`);
      setImportState(null);
    } catch (e) {
      notify(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div className="view library-view">
      <div className="view-head">
        <div>
          <h1>Repertoires</h1>
          <p className="muted">Your opening move trees. Everything is stored locally on this computer.</p>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={handleExportAllPgn}>Export all PGN</button>
          <button className="btn" onClick={handlePickImport}>Import PGN</button>
          <button className="btn primary" onClick={() => setEditing('new')}>New repertoire</button>
        </div>
      </div>

      {repertoires.length === 0 ? (
        <div className="empty-state">
          <p>No repertoires yet.</p>
          <p className="muted">Create one, add moves on the board in Build, then train from move one.</p>
        </div>
      ) : (
        <div className="rep-grid">
          {repertoires.map((rep) => {
            const s = stats.get(rep.id) ?? { lines: 0, moves: 0 };
            return (
              <div key={rep.id} className="rep-card">
                <div className="rep-card-top">
                  <div>
                    <div className="rep-name">{rep.name}</div>
                    <div className="muted small">
                      {rep.openingName || 'Custom repertoire'}
                      {rep.description ? ` · ${rep.description}` : ''}
                      {' · '}
                      {rep.colorPref === 'white' ? 'White' : rep.colorPref === 'black' ? 'Black' : 'Both'}
                      {' · board '}
                      {rep.boardOrientation === 'b' ? 'Black' : 'White'}
                      {' · '}
                      {s.lines} line{s.lines === 1 ? '' : 's'} · {s.moves} moves · updated {new Date(rep.updatedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <div className="rep-actions">
                  <button className="btn primary" disabled={s.lines === 0} onClick={() => onTrainRep(rep.id)}>Train</button>
                  <button className="btn" onClick={() => onOpenBuild(rep.id)}>Build</button>
                  <button className="btn ghost" onClick={() => setEditing(rep)}>Rename</button>
                  <button className="btn ghost" onClick={() => handleExport(rep)}>Export PGN</button>
                  <button
                    className="btn ghost"
                    onClick={async () => { await api.duplicateRepertoire(rep.id); await onChanged(); notify(`Duplicated “${rep.name}”.`); }}
                  >
                    Duplicate
                  </button>
                  <button className="btn ghost danger" onClick={() => setConfirmDelete(rep)}>Delete</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <RepertoireForm
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (vals) => {
            if (editing === 'new') {
              await api.createRepertoire(vals);
              notify(`Created “${vals.name}”.`);
            } else {
              await api.updateRepertoire(editing.id, vals);
              notify('Saved.');
            }
            await onChanged();
            setEditing(null);
          }}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title={`Delete “${confirmDelete.name}”?`}
          body="This permanently removes the repertoire and every move in it. This cannot be undone."
          confirmLabel="Delete repertoire"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={async () => {
            await api.deleteRepertoire(confirmDelete.id);
            await onChanged();
            notify(`Deleted “${confirmDelete.name}”.`);
            setConfirmDelete(null);
          }}
        />
      )}

      {importState && (
        <div className="modal-backdrop" onClick={() => setImportState(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Import PGN</h2>
            <p className="muted">
              Found {importState.gameCount} game(s), {importState.lineCount} line(s) including variations.
              Moves are merged into the target repertoire tree — existing moves are never overwritten.
            </p>
            <label className="field">
              <span>Import into</span>
              <select value={importTarget} onChange={(e) => setImportTarget(e.target.value)}>
                <option value="new">New repertoire…</option>
                {repertoires.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            {importTarget === 'new' && (
              <>
                <label className="field">
                  <span>New repertoire name</span>
                  <input value={importName} onChange={(e) => setImportName(e.target.value)} />
                </label>
                <label className="field">
                  <span>Play as</span>
                  <select value={importColor} onChange={(e) => setImportColor(e.target.value as ColorPref)}>
                    <option value="both">Both</option>
                    <option value="white">White</option>
                    <option value="black">Black</option>
                  </select>
                </label>
              </>
            )}
            <div className="modal-actions">
              <button className="btn" onClick={() => setImportState(null)}>Cancel</button>
              <button className="btn primary" onClick={doImport}>Import</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RepertoireForm({
  initial, onClose, onSave,
}: {
  initial: Repertoire | null;
  onClose: () => void;
  onSave: (v: { name: string; description: string; colorPref: ColorPref; openingName: string }) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [openingName, setOpeningName] = useState(initial?.openingName ?? '');
  const [colorPref, setColorPref] = useState<ColorPref>(initial?.colorPref ?? 'both');
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{initial ? 'Edit repertoire' : 'New repertoire'}</h2>
        <label className="field"><span>Name *</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sicilian Defense" /></label>
        <label className="field"><span>Opening (optional)</span><input value={openingName} onChange={(e) => setOpeningName(e.target.value)} placeholder="e.g. Sicilian Defense" /></label>
        <label className="field">
          <span>I play</span>
          <select value={colorPref} onChange={(e) => setColorPref(e.target.value as ColorPref)}>
            <option value="both">Both sides</option>
            <option value="white">White</option>
            <option value="black">Black</option>
          </select>
        </label>
        <label className="field"><span>Description (optional)</span><textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn primary"
            disabled={!name.trim() || busy}
            onClick={async () => { setBusy(true); await onSave({ name: name.trim(), description, colorPref, openingName }); setBusy(false); }}
          >
            {initial ? 'Save changes' : 'Create repertoire'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  title, body, confirmLabel, danger, onCancel, onConfirm,
}: {
  title: string; body: string; confirmLabel: string; danger?: boolean;
  onCancel: () => void; onConfirm: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal small" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <p className="muted">{body}</p>
        <div className="modal-actions">
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button
            className={`btn ${danger ? 'danger-solid' : 'primary'}`}
            disabled={busy}
            onClick={async () => { setBusy(true); await onConfirm(); setBusy(false); }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
