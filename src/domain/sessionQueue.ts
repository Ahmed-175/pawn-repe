import { lineKeyOf } from './stats';

/**
 * Full-coverage training sessions.
 *
 * A session contains every eligible variation exactly once (shuffled).
 * Variations are presented unseen-first; a failed attempt moves the
 * variation to the retry queue, which is only presented once no unseen
 * variations remain. A variation leaves the session only by being
 * completed correctly at least once. Completing a session (all variations
 * succeeded) is the only way it ends successfully; starting a new session
 * rebuilds the full queue from scratch — history is never carried over.
 */

export interface QueueEntry {
  key: string; // lineKeyOf(ucis)
  ucis: string[];
  repertoireId?: string;
}

export interface SessionState {
  scope: { mode: 'random' | 'specific'; repId?: string };
  entries: QueueEntry[];
  unseen: string[]; // keys, in presentation order (index 0 = next)
  retry: string[]; // keys that failed at least once and have not yet succeeded
  completed: string[];
  totalAttempts: number;
  failedAttempts: number;
  startedAt: number;
  currentKey: string | null;
}

export type Rng = () => number;

export function shuffle<T>(arr: T[], rng: Rng = Math.random): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function buildEntries(
  lineUcis: string[][],
  repertoireOf: (ucis: string[]) => string | undefined,
): QueueEntry[] {
  const seen = new Set<string>();
  const entries: QueueEntry[] = [];
  for (const ucis of lineUcis) {
    const key = lineKeyOf(ucis);
    if (seen.has(key)) continue; // same line via several repertoires = one variation
    seen.add(key);
    entries.push({ key, ucis, repertoireId: repertoireOf(ucis) });
  }
  return entries;
}

export function createSession(
  scope: SessionState['scope'],
  entries: QueueEntry[],
  rng: Rng = Math.random,
  now: number = Date.now(),
): SessionState {
  return {
    scope,
    entries,
    unseen: shuffle(entries.map((e) => e.key), rng),
    retry: [],
    completed: [],
    totalAttempts: 0,
    failedAttempts: 0,
    startedAt: now,
    currentKey: null,
  };
}

export function entryByKey(state: SessionState, key: string): QueueEntry | undefined {
  return state.entries.find((e) => e.key === key);
}

/** Pop the next key to present: unseen first, then the retry queue. */
export function takeNext(state: SessionState): { state: SessionState; entry: QueueEntry | null } {
  if (state.unseen.length > 0) {
    const [key, ...rest] = state.unseen;
    return { state: { ...state, unseen: rest, currentKey: key }, entry: entryByKey(state, key) ?? null };
  }
  if (state.retry.length > 0) {
    const [key, ...rest] = state.retry;
    return { state: { ...state, retry: rest, currentKey: key }, entry: entryByKey(state, key) ?? null };
  }
  return { state: { ...state, currentKey: null }, entry: null };
}

/**
 * Record the outcome of the currently presented variation.
 * Success: permanently completed for this session.
 * Failure: appended to the retry queue (retried after all unseen variations).
 */
export function recordOutcome(state: SessionState, success: boolean): SessionState {
  const key = state.currentKey;
  if (!key) return state;
  const completed = success && !state.completed.includes(key)
    ? [...state.completed, key]
    : state.completed;
  const retry = success ? state.retry.filter((k) => k !== key) : [...state.retry, key];
  return {
    ...state,
    completed,
    retry,
    currentKey: null,
    totalAttempts: state.totalAttempts + 1,
    failedAttempts: state.failedAttempts + (success ? 0 : 1),
  };
}

export function isSessionComplete(state: SessionState): boolean {
  return (
    state.entries.length > 0 &&
    state.completed.length >= state.entries.length &&
    state.unseen.length === 0 &&
    state.retry.length === 0 &&
    state.currentKey === null
  );
}

export function remainingCount(state: SessionState): number {
  return state.unseen.length + state.retry.length + (state.currentKey ? 1 : 0);
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}
