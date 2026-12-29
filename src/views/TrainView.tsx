import { Chess } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Repertoire, TreeNode } from '../domain/types';
import { Board } from '../components/Board';
import { MoveList } from '../components/MoveList';
import {
  buildTrie,
  enumerateTrieLines,
  longestTriePrefix,
  trieNodeAtPath,
  type TrieNode,
} from '../domain/tree';
import {
  acceptableNodes,
  expectedPlayerMove,
  isPlayerTurn,
  randomTargetLine,
  retargetAfterDeviation,
} from '../domain/training';
import {
  createSession,
  entryByKey,
  formatDuration,
  isSessionComplete,
  recordOutcome,
  remainingCount,
  takeNext,
  type QueueEntry,
  type SessionState,
} from '../domain/sessionQueue';
import { accuracyPercent, avgResponseSeconds, lineKeyOf, type VariationStats } from '../domain/stats';
import { replayUci, tryUci } from '../domain/chessUtils';
import type { Settings } from '../settings';
import type { PawnApi } from '../storage/api';
import { playSound, soundForMove } from '../sound/sound';

export interface TrainResume {
  playedPath: string[];
  playerColor: 'w' | 'b';
  scope: { mode: 'random' | 'specific'; repId?: string };
  primaryRepId?: string;
  mistakes?: number;
  reveals?: number;
  pendingResponseMs?: number;
  pendingResponseCount?: number;
}

export interface TrainViewProps {
  api: PawnApi;
  repertoires: Repertoire[];
  nodesByRep: Map<string, TreeNode[]>;
  settings: Settings;
  notify: (m: string) => void;
  onEditDuringTraining: (repId: string, path: string[], resume: TrainResume) => void;
  onReturnToLibrary: () => void;
  resume?: TrainResume | null;
  initialRepId?: string;
  resumeConsumed: () => void;
}

type Phase = 'setup' | 'playing' | 'between' | 'sessionDone';

/** The attempt currently on the board. Its identity for session/lifetime
 *  bookkeeping is the PRESENTED variation (presentedKey), even if the player
 *  followed a different saved branch — every move played was repertoire-correct. */
interface AttemptSession {
  trie: TrieNode;
  playerColor: 'w' | 'b';
  targetPath: string[];
  playedPath: string[];
  presentedKey: string;
  presentedRepId?: string;
  scope: { mode: 'random' | 'specific'; repId?: string };
}

interface PersistedSession {
  queue: SessionState;
  attempt: {
    key: string;
    playedPath: string[];
    playerColor: 'w' | 'b';
    mistakes: number;
    reveals: number;
    pendingMs: number;
    pendingCount: number;
  } | null;
}

const MOVE_ANIM_MS = 170;
const OPPONENT_DELAY_MS = 320;
const BETWEEN_MS = 650;
const PERSIST_KEY = 'pawn/train-session/v1';

function inferPrimaryRep(trie: TrieNode, targetPath: string[]): string | undefined {
  return trieNodeAtPath(trie, targetPath.slice(0, 1))?.sourceRepertoireIds[0];
}

function readPersisted(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!parsed.queue || !Array.isArray(parsed.queue.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePersisted(p: PersistedSession | null): void {
  try {
    if (p === null) localStorage.removeItem(PERSIST_KEY);
    else localStorage.setItem(PERSIST_KEY, JSON.stringify(p));
  } catch { /* best-effort */ }
}

export function TrainView(props: TrainViewProps) {
  const {
    api, repertoires, nodesByRep, settings, notify,
    onEditDuringTraining, onReturnToLibrary,
    resume, initialRepId, resumeConsumed,
  } = props;
  const [mode, setMode] = useState<'random' | 'specific'>(initialRepId ? 'specific' : 'random');
  const [repId, setRepId] = useState<string>(initialRepId ?? repertoires[0]?.id ?? '');
  const [colorChoice, setColorChoice] = useState<'auto' | 'w' | 'b'>('auto');
  const [phase, setPhase] = useState<Phase>('setup');
  const [queue, setQueueState] = useState<SessionState | null>(null);
  const [session, setSessionState] = useState<AttemptSession | null>(null);
  const [notice, setNotice] = useState<{ kind: 'wrong' | 'illegal'; text: string } | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [reveals, setReveals] = useState(0);
  const [opponentThinking, setOpponentThinking] = useState(false);
  const [targetStats, setTargetStats] = useState<VariationStats | null>(null);
  const [betweenClean, setBetweenClean] = useState<boolean | null>(null);
  const [resumable, setResumable] = useState<{ completed: number; total: number } | null>(null);
  const [doneStats, setDoneStats] = useState<{
    total: number; completed: number; failedAttempts: number; totalAttempts: number;
    durationMs: number; avgResponseSec: number | null;
  } | null>(null);

  const noticeTimer = useRef<number | null>(null);
  const sessionRef = useRef<AttemptSession | null>(null);
  const queueRef = useRef<SessionState | null>(null);
  const oppTimer = useRef<number | null>(null);
  const animTimer = useRef<number | null>(null);
  const betweenTimer = useRef<number | null>(null);
  const responseStartRef = useRef<number | null>(null);
  const pendingResponseRef = useRef<{ ms: number; count: number }>({ ms: 0, count: 0 });
  const sessionRespRef = useRef<{ ms: number; count: number }>({ ms: 0, count: 0 });
  const finalizedRef = useRef(false);
  const mistakesRef = useRef(0);
  const revealsRef = useRef(0);
  const restoredRef = useRef(false);

  const setSession = useCallback((s: AttemptSession | null) => {
    sessionRef.current = s;
    setSessionState(s);
  }, []);
  const setQueue = useCallback((q: SessionState | null) => {
    queueRef.current = q;
    setQueueState(q);
  }, []);

  const persistNow = useCallback((q: SessionState | null, attempt: PersistedSession['attempt']) => {
    if (!q) { writePersisted(null); return; }
    writePersisted({ queue: q, attempt });
  }, []);

  const totalLines = useMemo(
    () => repertoires.reduce((a, r) => a + enumerateTrieLines(buildTrie([nodesByRep.get(r.id) ?? []])).length, 0),
    [repertoires, nodesByRep],
  );
  const scopeLinesCache = useCallback((scopeMode: 'random' | 'specific', scopeRepId?: string) => {
    const reps = scopeMode === 'random' ? repertoires : repertoires.filter((r) => r.id === scopeRepId);
    const trie = buildTrie(reps.map((r) => nodesByRep.get(r.id) ?? []));
    return { trie, reps };
  }, [repertoires, nodesByRep]);

  const repLineCount = useCallback((id: string) =>
    enumerateTrieLines(buildTrie([nodesByRep.get(id) ?? []])).length, [nodesByRep]);

  /* ---------------- attempt bookkeeping ---------------- */

  function showNotice(kind: 'wrong' | 'illegal', text: string, ms: number) {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({ kind, text });
    noticeTimer.current = window.setTimeout(() => setNotice(null), ms);
  }
  function clearNotice() {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(null);
  }

  function resetAttemptBookkeeping() {
    finalizedRef.current = false;
    pendingResponseRef.current = { ms: 0, count: 0 };
    responseStartRef.current = null;
    mistakesRef.current = 0;
    revealsRef.current = 0;
    setMistakes(0);
    setReveals(0);
    clearNotice();
    if (animTimer.current) clearTimeout(animTimer.current);
  }

  function armResponseTimer() {
    if (animTimer.current) clearTimeout(animTimer.current);
    animTimer.current = window.setTimeout(() => {
      responseStartRef.current = performance.now();
    }, MOVE_ANIM_MS);
  }

  function recordResponse() {
    if (responseStartRef.current !== null) {
      pendingResponseRef.current.ms += performance.now() - responseStartRef.current;
      pendingResponseRef.current.count += 1;
      responseStartRef.current = null;
    }
  }

  const loadStats = useCallback(async (repIdVal: string | undefined, key: string) => {
    setTargetStats(null);
    if (!repIdVal) return;
    try {
      const s = await api.getVariationStats(repIdVal, key);
      setTargetStats(s);
    } catch { /* best-effort */ }
  }, [api]);

  function pickPlayerColor(entry: QueueEntry): 'w' | 'b' {
    if (colorChoice === 'w') return 'w';
    if (colorChoice === 'b') return 'b';
    const rep = repertoires.find((r) => r.id === entry.repertoireId);
    if (rep?.colorPref === 'white') return 'w';
    if (rep?.colorPref === 'black') return 'b';
    return Math.random() < 0.5 ? 'w' : 'b';
  }

  /** Target line for a queue entry against the current trie, tolerating edits
   *  made mid-session (extended/deleted continuations). Null = entry is gone. */
  function targetForEntry(trie: TrieNode, entry: QueueEntry): string[] | null {
    const node = trieNodeAtPath(trie, entry.ucis);
    if (node) {
      if (node.children.length === 0) return entry.ucis;
      return retargetAfterDeviation(trie, entry.ucis) ?? entry.ucis;
    }
    const prefix = longestTriePrefix(trie, entry.ucis);
    if (prefix.length === 0) return randomTargetLine(trie);
    return retargetAfterDeviation(trie, prefix) ?? prefix;
  }

  /** Present the next variation from the queue (unseen, then retry). */
  function presentNext(qIn: SessionState, trie: TrieNode): { queue: SessionState; started: boolean } {
    let q = qIn;
    // Bounded loop: skip entries whose line no longer exists in the repertoire.
    for (let guard = 0; guard <= q.entries.length + 1; guard++) {
      const taken = takeNext(q);
      q = taken.state;
      if (!taken.entry) return { queue: q, started: false };
      const target = targetForEntry(trie, taken.entry);
      if (!target || target.length === 0) {
        // Drop the vanished variation from the session entirely.
        q = {
          ...q,
          entries: q.entries.filter((e) => e.key !== taken.entry!.key),
          currentKey: null,
        };
        continue;
      }
      const playerColor = pickPlayerColor(taken.entry);
      resetAttemptBookkeeping();
      const next: AttemptSession = {
        trie,
        playerColor,
        targetPath: target,
        playedPath: [],
        presentedKey: taken.entry.key,
        presentedRepId: taken.entry.repertoireId,
        scope: q.scope,
      };
      setSession(next);
      setQueue(q);
      setPhase('playing');
      setBetweenClean(null);
      void loadStats(next.presentedRepId, next.presentedKey);
      if (isPlayerTurn(playerColor, [])) responseStartRef.current = performance.now();
      persistNow(q, null);
      return { queue: q, started: true };
    }
    return { queue: q, started: false };
  }

  /** Finish the current attempt exactly once: lifetime stats + session queue. */
  async function endAttempt(clean: boolean, advance: boolean) {
    if (finalizedRef.current) return;
    finalizedRef.current = true;
    const s = sessionRef.current;
    const q = queueRef.current;
    if (!s || !q) return;

    sessionRespRef.current.ms += pendingResponseRef.current.ms;
    sessionRespRef.current.count += pendingResponseRef.current.count;

    // Lifetime per-variation statistics (keyed by the presented variation).
    const repIdVal = s.presentedRepId ?? inferPrimaryRep(s.trie, s.targetPath);
    if (repIdVal) {
      try {
        await api.recordVariationAttempt(repIdVal, s.presentedKey, {
          success: clean,
          totalResponseMs: pendingResponseRef.current.ms,
          responseCount: pendingResponseRef.current.count,
        });
      } catch { /* best-effort */ }
    }

    const q2 = recordOutcome(q, clean);
    setQueue(q2);
    persistNow(q2, null);

    if (!advance) return;
    if (isSessionComplete(q2)) {
      writePersisted(null);
      setDoneStats({
        total: q2.entries.length,
        completed: q2.completed.length,
        failedAttempts: q2.failedAttempts,
        totalAttempts: q2.totalAttempts,
        durationMs: Date.now() - q2.startedAt,
        avgResponseSec: sessionRespRef.current.count > 0
          ? sessionRespRef.current.ms / sessionRespRef.current.count / 1000
          : null,
      });
      setPhase('sessionDone');
      return;
    }
    setBetweenClean(clean);
    setPhase('between');
    betweenTimer.current = window.setTimeout(() => {
      const cur = queueRef.current;
      const curSession = sessionRef.current;
      if (!cur || !curSession) return;
      presentNext(cur, curSession.trie);
    }, BETWEEN_MS);
  }

  function finishIfComplete(s: AttemptSession): boolean {
    if (s.playedPath.length >= s.targetPath.length) {
      const clean = mistakesRef.current === 0 && revealsRef.current === 0;
      void endAttempt(clean, true);
      return true;
    }
    return false;
  }

  function playOpponentIfNeeded(s: AttemptSession) {
    if (finishIfComplete(s)) return;
    if (isPlayerTurn(s.playerColor, s.playedPath)) return;
    setOpponentThinking(true);
    oppTimer.current = window.setTimeout(() => {
      setOpponentThinking(false);
      const cur = sessionRef.current;
      if (!cur) return;
      const uci = cur.targetPath[cur.playedPath.length];
      if (!uci) { void endAttempt(mistakesRef.current === 0 && revealsRef.current === 0, true); return; }
      const rec = tryUci(replayUci(cur.playedPath).chess, uci);
      const after = replayUci([...cur.playedPath, uci]).chess;
      if (rec) playSound(soundForMove(rec, after.inCheck(), after.isCheckmate()));
      const next: AttemptSession = { ...cur, playedPath: [...cur.playedPath, uci] };
      setSession(next);
      if (!finishIfComplete(next)) armResponseTimer();
    }, OPPONENT_DELAY_MS);
  }

  function applyMoveToSession(uci: string): AttemptSession | null {
    const s = sessionRef.current;
    if (!s) return null;
    const playedPath = [...s.playedPath, uci];
    let targetPath = s.targetPath;
    const onTarget = playedPath.every((u, i) => u === targetPath[i]);
    if (!onTarget) {
      const retargeted = retargetAfterDeviation(s.trie, playedPath);
      if (retargeted) targetPath = retargeted;
    }
    const next: AttemptSession = { ...s, playedPath, targetPath };
    setSession(next);
    return next;
  }

  /* ---------------- session start / restore ---------------- */

  function startNewSession(scopeMode: 'random' | 'specific', scopeRepId?: string) {
    const { trie } = scopeLinesCache(scopeMode, scopeRepId);
    const lines = enumerateTrieLines(trie);
    if (lines.length === 0) {
      notify('No complete lines in that scope yet. Add moves in Build first.');
      return;
    }
    const entries: QueueEntry[] = [];
    const seen = new Set<string>();
    for (const ucis of lines) {
      const key = lineKeyOf(ucis);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ key, ucis, repertoireId: inferPrimaryRep(trie, ucis) });
    }
    if (oppTimer.current) clearTimeout(oppTimer.current);
    if (betweenTimer.current) clearTimeout(betweenTimer.current);
    sessionRespRef.current = { ms: 0, count: 0 };
    setDoneStats(null);
    setResumable(null);
    const q = createSession(
      { mode: scopeMode, repId: scopeMode === 'specific' ? scopeRepId : undefined },
      entries,
    );
    const { started } = presentNext(q, trie);
    if (!started) { setQueue(null); setPhase('setup'); }
  }

  // Restore a persisted session (app reopened / view remounted after editing).
  useEffect(() => {
    if (restoredRef.current || !repertoires.length) return;
    restoredRef.current = true;
    const persisted = readPersisted();
    if (!persisted) {
      if (resume) resumeConsumed(); // stale resume with nothing persisted: ignore
      return;
    }
    const q = persisted.queue;
    const { trie } = scopeLinesCache(q.scope.mode, q.scope.repId);
    setQueue(q);
    sessionRespRef.current = { ms: 0, count: 0 };

    const attempt = persisted.attempt;
    if (attempt) {
      const entry = entryByKey(q, attempt.key);
      if (entry && q.currentKey === attempt.key) {
        let node: TrieNode | null = trie;
        const valid: string[] = [];
        for (const u of attempt.playedPath) {
          const child: TrieNode | undefined = node?.children.find((c) => c.uci === u);
          if (!child) break;
          valid.push(u);
          node = child;
        }
        const target = retargetAfterDeviation(trie, valid) ?? entry.ucis;
        resetAttemptBookkeeping();
        finalizedRef.current = false;
        mistakesRef.current = attempt.mistakes;
        revealsRef.current = attempt.reveals;
        pendingResponseRef.current = { ms: attempt.pendingMs, count: attempt.pendingCount };
        setMistakes(attempt.mistakes);
        setReveals(attempt.reveals);
        const next: AttemptSession = {
          trie,
          playerColor: attempt.playerColor,
          targetPath: target,
          playedPath: valid,
          presentedKey: entry.key,
          presentedRepId: entry.repertoireId,
          scope: q.scope,
        };
        setSession(next);
        setPhase('playing');
        void loadStats(next.presentedRepId, next.presentedKey);
        if (isPlayerTurn(next.playerColor, valid)) armResponseTimer();
        if (resume) resumeConsumed();
        return;
      }
      // Attempt no longer valid (variation edited away): requeue it for retry.
      const q2 = { ...q, currentKey: null, retry: [...q.retry, attempt.key] };
      setQueue(q2);
      persistNow(q2, null);
    }
    if (isSessionComplete(q)) {
      writePersisted(null);
      setQueue(null);
      return;
    }
    if (remainingCount(q) > 0) {
      setResumable({ completed: q.completed.length, total: q.entries.length });
    }
    if (resume) resumeConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repertoires.length]);

  // Opponent opens when the player is Black.
  useEffect(() => {
    if (phase !== 'playing' || !session) return;
    if (session.playedPath.length === 0 && !isPlayerTurn(session.playerColor, [])) {
      playOpponentIfNeeded(session);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, session?.targetPath.join(','), session?.playerColor, session?.presentedKey]);

  // Persist in-progress attempt after every played move (crash-safe).
  useEffect(() => {
    const q = queueRef.current;
    const s = sessionRef.current;
    if (!q || !s || phase !== 'playing') return;
    persistNow(q, {
      key: s.presentedKey,
      playedPath: s.playedPath,
      playerColor: s.playerColor,
      mistakes: mistakesRef.current,
      reveals: revealsRef.current,
      pendingMs: pendingResponseRef.current.ms,
      pendingCount: pendingResponseRef.current.count,
    });
  }, [session?.playedPath, phase, persistNow]);

  useEffect(() => () => {
    if (oppTimer.current) clearTimeout(oppTimer.current);
    if (animTimer.current) clearTimeout(animTimer.current);
    if (betweenTimer.current) clearTimeout(betweenTimer.current);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  /* ---------------- moves ---------------- */

  const { chess, moves } = useMemo(() => {
    if (!session) return { chess: new Chess(), moves: [] as ReturnType<typeof replayUci>['moves'] };
    try { return replayUci(session.playedPath); }
    catch { return { chess: new Chess(), moves: [] }; }
  }, [session]);

  const acceptable = useMemo(
    () => (session ? acceptableNodes(session.trie, session.playedPath) : []),
    [session],
  );

  function handleUserMove(uci: string): boolean {
    const s = sessionRef.current;
    if (!s || phase !== 'playing') return false;
    if (!isPlayerTurn(s.playerColor, s.playedPath)) return false;
    const isAcceptable = acceptable.some((n) => n.uci === uci);
    if (!isAcceptable) {
      // Legal chess move, wrong repertoire answer: automatic retry — the
      // piece settles back, a subtle message shows, and the same position
      // stays active immediately (no button press needed).
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      showNotice('wrong', 'That move is not in your repertoire — try again.', 2600);
      playSound('select');
      return false;
    }
    recordResponse();
    clearNotice();
    const rec = tryUci(new Chess(chess.fen()), uci);
    if (rec) {
      const after = replayUci([...s.playedPath, uci]).chess;
      playSound(soundForMove(rec, after.inCheck(), after.isCheckmate()));
    }
    const next = applyMoveToSession(uci);
    if (next && !finishIfComplete(next)) playOpponentIfNeeded(next);
    return true;
  }

  function handleReveal() {
    const s = sessionRef.current;
    if (!s) return;
    const expected = expectedPlayerMove(s);
    if (!expected) return;
    revealsRef.current += 1;
    setReveals(revealsRef.current);
    responseStartRef.current = null;
    clearNotice();
    const rec = tryUci(new Chess(chess.fen()), expected);
    if (rec) {
      const after = replayUci([...s.playedPath, expected]).chess;
      playSound(soundForMove(rec, after.inCheck(), after.isCheckmate()));
    }
    const next = applyMoveToSession(expected);
    if (next && !finishIfComplete(next)) playOpponentIfNeeded(next);
  }

  async function leaveToSetup() {
    if (oppTimer.current) clearTimeout(oppTimer.current);
    if (animTimer.current) clearTimeout(animTimer.current);
    if (betweenTimer.current) clearTimeout(betweenTimer.current);
    responseStartRef.current = null;
    if (phase === 'playing') {
      await endAttempt(false, false); // failed attempt -> retry queue; session persists
    }
    const q = queueRef.current;
    if (q && remainingCount(q) > 0 && !isSessionComplete(q)) {
      setResumable({ completed: q.completed.length, total: q.entries.length });
    } else {
      setResumable(null);
    }
    setPhase('setup');
    setSession(null);
    clearNotice();
  }

  function handleEdit() {
    const s = sessionRef.current;
    if (!s || phase !== 'playing') return;
    const repIdToEdit = s.presentedRepId
      ?? (s.scope.mode === 'specific' ? s.scope.repId : undefined)
      ?? inferPrimaryRep(s.trie, s.targetPath);
    if (!repIdToEdit) {
      notify('Could not determine which repertoire to edit.');
      return;
    }
    if (oppTimer.current) clearTimeout(oppTimer.current);
    if (animTimer.current) clearTimeout(animTimer.current);
    responseStartRef.current = null;
    // The persisted attempt (restored on return) carries mistakes/responses.
    persistNow(queueRef.current, {
      key: s.presentedKey,
      playedPath: s.playedPath,
      playerColor: s.playerColor,
      mistakes: mistakesRef.current,
      reveals: revealsRef.current,
      pendingMs: pendingResponseRef.current.ms,
      pendingCount: pendingResponseRef.current.count,
    });
    onEditDuringTraining(repIdToEdit, [...s.playedPath], {
      playedPath: [...s.playedPath],
      playerColor: s.playerColor,
      scope: s.scope,
      primaryRepId: repIdToEdit,
      mistakes: mistakesRef.current,
      reveals: revealsRef.current,
      pendingResponseMs: pendingResponseRef.current.ms,
      pendingResponseCount: pendingResponseRef.current.count,
    });
  }

  function resumeSession() {
    const q = queueRef.current;
    if (!q) return;
    setResumable(null);
    const { trie } = scopeLinesCache(q.scope.mode, q.scope.repId);
    presentNext(q, trie);
  }

  const lastMove = session && session.playedPath.length
    ? { from: session.playedPath[session.playedPath.length - 1].slice(0, 2), to: session.playedPath[session.playedPath.length - 1].slice(2, 4) }
    : null;

  const primaryRep = session
    ? repertoires.find((r) => r.id === (session.presentedRepId ?? inferPrimaryRep(session.trie, session.targetPath)))
    : undefined;

  if (phase === 'sessionDone' && doneStats) {
    return (
      <div className="view train-setup">
        <div className="setup-card session-done">
          <h1>Session Completed!</h1>
          <dl className="done-stats">
            <div><dt>Total variations</dt><dd>{doneStats.total}</dd></div>
            <div><dt>Successfully completed</dt><dd>{doneStats.completed}</dd></div>
            <div><dt>Failed attempts</dt><dd>{doneStats.failedAttempts}</dd></div>
            <div><dt>Total attempts</dt><dd>{doneStats.totalAttempts}</dd></div>
            <div><dt>Session time</dt><dd>{formatDuration(doneStats.durationMs)}</dd></div>
            {doneStats.avgResponseSec !== null && (
              <div><dt>Average response time</dt><dd>{doneStats.avgResponseSec.toFixed(1)}s</dd></div>
            )}
          </dl>
          <button
            className="btn primary big"
            onClick={() => {
              const scope = queueRef.current?.scope ?? { mode };
              startNewSession(scope.mode, scope.repId);
            }}
          >
            Start another session
          </button>
          <button className="btn big" onClick={() => { setPhase('setup'); setDoneStats(null); setQueue(null); }}>
            Exit training
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'setup' || !session) {
    return (
      <div className="view train-setup">
        <div className="setup-card">
          <h1>Training</h1>
          <p className="muted">
            Every variation in the selected scope is practiced once per session, in random order.
            Variations you miss come back after the unseen ones, until every variation has been
            completed correctly at least once.
          </p>

          {resumable && (
            <div className="resume-box">
              <p className="muted small">
                Session in progress: {resumable.completed} of {resumable.total} variations completed.
              </p>
              <button className="btn primary wide" onClick={resumeSession}>Resume session</button>
            </div>
          )}

          <div className="mode-toggle" role="tablist">
            <button className={mode === 'random' ? 'active' : ''} onClick={() => setMode('random')}>
              All repertoires
              <span className="small muted">{totalLines} variation(s)</span>
            </button>
            <button className={mode === 'specific' ? 'active' : ''} onClick={() => setMode('specific')}>
              Specific repertoire
              <span className="small muted">{repertoires.length} repertoire(s)</span>
            </button>
          </div>

          {mode === 'specific' && (
            <label className="field">
              <span>Repertoire</span>
              <select value={repId} onChange={(e) => setRepId(e.target.value)}>
                {repertoires.length === 0 && <option value="">No repertoires yet</option>}
                {repertoires.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({repLineCount(r.id)} variations)
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span>I play as</span>
            <select value={colorChoice} onChange={(e) => setColorChoice(e.target.value as 'auto' | 'w' | 'b')}>
              <option value="auto">Repertoire preference (auto)</option>
              <option value="w">White</option>
              <option value="b">Black</option>
            </select>
          </label>

          <button
            className="btn primary big"
            disabled={mode === 'random' ? totalLines === 0 : repLineCount(repId) === 0}
            onClick={() => startNewSession(mode, mode === 'specific' ? repId : undefined)}
          >
            Start new session
          </button>
          {(mode === 'random' ? totalLines === 0 : repLineCount(repId) === 0) && (
            <p className="muted small">Add at least one complete line in Build first.</p>
          )}
        </div>
      </div>
    );
  }

  const playerTurnNow = phase === 'playing' && isPlayerTurn(session.playerColor, session.playedPath) && !opponentThinking;
  const progressText = queue
    ? `${queue.completed.length} of ${queue.entries.length} completed · ${queue.failedAttempts} failed attempt${queue.failedAttempts === 1 ? '' : 's'}`
    : '';

  return (
    <div className="view split-view">
      <div className="board-area">
        <div className="board-col">
          <div className="player-row">
            <span>{session.playerColor === 'w' ? 'White — you' : 'Black — you'}</span>
            <span className="muted small">
              {primaryRep ? primaryRep.name : ''} · move {(Math.floor(session.playedPath.length / 2) + 1)}
            </span>
            {opponentThinking && <span className="thinking">Opponent is thinking…</span>}
          </div>
          <Board
            fen={chess.fen()}
            orientation={session.playerColor}
            settings={settings}
            movableColor={phase === 'playing' && playerTurnNow ? session.playerColor : null}
            onMove={handleUserMove}
            onIllegalMove={() => showNotice('illegal', 'Illegal move', 1600)}
            lastMove={lastMove}
            disabled={phase !== 'playing'}
          />
          <div className="session-bar">
            {phase === 'between' && (
              <span className="turn-you">{betweenClean ? 'Correct.' : 'Not clean — this variation will come back in the retry queue.'}</span>
            )}
            {phase === 'playing' && notice && (
              <span className="muted">{notice.text}</span>
            )}
            {phase === 'playing' && !notice && (
              <span className={playerTurnNow ? 'turn-you' : 'turn-opp'}>
                {playerTurnNow ? 'Your move.' : 'Opponent played.'}
              </span>
            )}
          </div>
        </div>
      </div>

      <aside className="side-panel">
          <div>
            <div className="panel-section">
              <h3>Variation</h3>
              <p className="stats-name">{primaryRep ? `${primaryRep.openingName || primaryRep.name}` : 'Training line'}</p>
              <StatsLine stats={targetStats} />
              <p className="muted small">{progressText}</p>
              {mistakes > 0 && <p className="muted small">Mistakes this line: {mistakes}</p>}
            </div>
            <div className="panel-section">
              {notice?.kind === 'wrong' && (
                <button className="btn wide" onClick={handleReveal}>
                  Reveal the expected move
                </button>
              )}
              <button className="btn wide" onClick={handleEdit} disabled={phase !== 'playing'} title="Pause and add a new branch at this position">
                Edit repertoire here
              </button>
              <button className="btn ghost wide" onClick={leaveToSetup}>Leave session</button>
            </div>
            <div className="panel-section grow">
              <h3>Moves</h3>
              <MoveList moves={moves} currentPly={session.playedPath.length} onJump={() => undefined} />
            </div>
            <p className="muted small">Any saved continuation at this position counts as correct.</p>
          </div>
      </aside>
    </div>
  );
}

function StatsLine({ stats }: { stats: VariationStats | null }) {
  if (!stats || stats.appearances === 0) {
    return <p className="muted small">First attempt at this variation.</p>;
  }
  const acc = accuracyPercent(stats);
  const avg = avgResponseSeconds(stats);
  const failed = stats.appearances - stats.successes;
  return (
    <p className="muted small stats-line">
      Appearances: {stats.appearances} · Completed correctly: {stats.successes} · Failed: {failed}
      {acc !== null ? ` · Accuracy: ${acc}%` : ''}
      {avg !== null ? ` · Avg response: ${avg.toFixed(1)}s` : ''}
    </p>
  );
}
