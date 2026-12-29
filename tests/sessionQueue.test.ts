import { describe, expect, it } from 'vitest';
import {
  buildEntries,
  createSession,
  isSessionComplete,
  recordOutcome,
  remainingCount,
  takeNext,
  type SessionState,
} from '../src/domain/sessionQueue';

const LINES = [
  ['e2e4', 'c7c5', 'g1f3'],
  ['e2e4', 'e7e5', 'g1f3'],
  ['d2d4', 'd7d5', 'c2c4'],
  ['d2d4', 'g8f6', 'c2c4'],
  ['c2c4', 'e7e5'],
];

function freshSession(rng: () => number = Math.random): SessionState {
  const entries = buildEntries(LINES, () => 'rep1');
  return createSession({ mode: 'specific', repId: 'rep1' }, entries, rng, 1000);
}

describe('full-coverage sessions', () => {
  it('includes every variation exactly once, shuffled', () => {
    const s = freshSession(() => 0.42);
    expect(s.entries).toHaveLength(5);
    expect(new Set(s.unseen).size).toBe(5);
    expect([...s.unseen].sort()).toEqual(LINES.map((l) => l.join(' ')).sort());
    expect(s.completed).toEqual([]);
    expect(s.retry).toEqual([]);
  });

  it('deterministic rng gives a permutation (no dupes, no losses)', () => {
    for (const seed of [0, 0.25, 0.5, 0.99]) {
      const s = freshSession(() => seed);
      expect(new Set(s.unseen).size).toBe(5);
    }
  });

  it('success removes a variation permanently; it never repeats in the session', () => {
    let s = freshSession();
    const presented: string[] = [];
    let guard = 0;
    while (!isSessionComplete(s) && guard++ < 50) {
      const taken = takeNext(s);
      s = taken.state;
      const entry = taken.entry!;
      presented.push(entry.key);
      s = recordOutcome(s, true);
    }
    expect(isSessionComplete(s)).toBe(true);
    expect(new Set(presented).size).toBe(5); // each exactly once
    expect(s.completed).toHaveLength(5);
    expect(s.totalAttempts).toBe(5);
    expect(s.failedAttempts).toBe(0);
  });

  it('failures go to the retry queue and are retried only after unseen variations', () => {
    let s = freshSession();
    const order: { key: string; attempt: number }[] = [];
    const attempts = new Map<string, number>();

    // Fail everything the first time it appears, succeed on retry.
    let guard = 0;
    while (!isSessionComplete(s) && guard++ < 100) {
      const taken = takeNext(s);
      s = taken.state;
      const entry = taken.entry!;
      const n = (attempts.get(entry.key) ?? 0) + 1;
      attempts.set(entry.key, n);
      order.push({ key: entry.key, attempt: n });
      s = recordOutcome(s, n >= 2);
    }
    expect(isSessionComplete(s)).toBe(true);
    // First 5 presentations are the unseen pass (all distinct), next 5 are retries.
    const firstPass = order.slice(0, 5);
    expect(new Set(firstPass.map((o) => o.key)).size).toBe(5);
    expect(order.slice(5).every((o) => o.attempt === 2)).toBe(true);
    expect(s.totalAttempts).toBe(10);
    expect(s.failedAttempts).toBe(5);
    expect(remainingCount(s)).toBe(0);
  });

  it('failing again keeps the variation in the retry queue until it succeeds', () => {
    let s = freshSession();
    // Complete 4, fail 1 repeatedly three times, then succeed it.
    let targetKey: string | null = null;
    let fails = 0;
    let guard = 0;
    while (!isSessionComplete(s) && guard++ < 100) {
      const taken = takeNext(s);
      s = taken.state;
      if (!targetKey) targetKey = taken.entry!.key;
      const isTarget = taken.entry!.key === targetKey;
      const succeed = !isTarget || fails >= 3;
      if (isTarget && !succeed) fails++;
      s = recordOutcome(s, succeed);
    }
    expect(isSessionComplete(s)).toBe(true);
    expect(s.totalAttempts).toBe(8); // 4 other successes + 3 fails + 1 success
    expect(s.failedAttempts).toBe(3);
    expect(s.completed).toContain(targetKey!);
    expect(s.retry).toEqual([]);
  });

  it('a new session resets completion/retry state but keeps the full set', () => {
    const s1 = freshSession();
    const t1 = takeNext(s1).state;
    const s1done = recordOutcome(t1, true);
    expect(s1done.completed).toHaveLength(1);

    const s2 = createSession({ mode: 'specific', repId: 'rep1' }, s1.entries, () => 0.1);
    expect(s2.completed).toEqual([]);
    expect(s2.retry).toEqual([]);
    expect(s2.unseen).toHaveLength(5);
    expect(s2.totalAttempts).toBe(0);
  });

  it('recordOutcome on a success does not double-count the same variation', () => {
    let s = freshSession();
    const taken = takeNext(s);
    s = recordOutcome(taken.state, true);
    const key = s.completed[0];
    // Simulate a stray second record for the same key shape: completed stays unique.
    const again: SessionState = { ...s, currentKey: key };
    const after = recordOutcome(again, true);
    expect(after.completed.filter((k) => k === key)).toHaveLength(1);
  });
});
