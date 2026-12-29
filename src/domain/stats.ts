/** Per-variation training statistics. Deliberately simple — no scheduling, no ratings. */

export interface VariationStats {
  repertoireId: string;
  lineKey: string; // UCI moves joined by space; identifies the variation (root-to-leaf line)
  appearances: number; // total attempts (sessions that ended, completed or not)
  successes: number; // completed correctly (whole line, no mistakes, no reveals)
  totalResponseMs: number;
  responseCount: number;
  updatedAt: number;
}

export interface AttemptOutcome {
  success: boolean;
  totalResponseMs: number;
  responseCount: number;
}

export function lineKeyOf(ucis: string[]): string {
  return ucis.join(' ');
}

/** Accuracy as an integer percentage, or null when there are no attempts yet. */
export function accuracyPercent(s: VariationStats): number | null {
  if (s.appearances === 0) return null;
  return Math.round((s.successes / s.appearances) * 100);
}

/** Average response time in seconds, or null when no timed moves were recorded. */
export function avgResponseSeconds(s: VariationStats): number | null {
  if (s.responseCount === 0) return null;
  return s.totalResponseMs / s.responseCount / 1000;
}

export function emptyStats(repertoireId: string, lineKey: string, now: number): VariationStats {
  return {
    repertoireId, lineKey,
    appearances: 0, successes: 0, totalResponseMs: 0, responseCount: 0,
    updatedAt: now,
  };
}

/** Fold one finished attempt into the stats. Called exactly once per session. */
export function applyAttempt(
  current: VariationStats | null,
  repertoireId: string,
  lineKey: string,
  outcome: AttemptOutcome,
  now: number,
): VariationStats {
  const base = current ?? emptyStats(repertoireId, lineKey, now);
  return {
    ...base,
    repertoireId,
    lineKey,
    appearances: base.appearances + 1,
    successes: base.successes + (outcome.success ? 1 : 0),
    totalResponseMs: base.totalResponseMs + Math.max(0, Math.round(outcome.totalResponseMs)),
    responseCount: base.responseCount + Math.max(0, outcome.responseCount),
    updatedAt: now,
  };
}
