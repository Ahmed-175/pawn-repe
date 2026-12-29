import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { parseInfoLine } = require('../electron/engine.cjs');

describe('Stockfish UCI info parsing', () => {
  it('parses a MultiPV cp line', () => {
    const line = 'info depth 18 multipv 2 score cp -15 nodes 123456 nps 999 pv d2d4 d7d5 c2c4';
    const p = parseInfoLine(line);
    expect(p).toEqual({ multipv: 2, depth: 18, scoreCp: -15, mate: null, pvUci: ['d2d4', 'd7d5', 'c2c4'] });
  });

  it('parses a mate score', () => {
    const line = 'info depth 22 multipv 1 score mate 3 nodes 1 pv e2e4';
    expect(parseInfoLine(line).mate).toBe(3);
    expect(parseInfoLine(line).scoreCp).toBeNull();
  });

  it('ignores lines without pv/multipv', () => {
    expect(parseInfoLine('info depth 5 seldepth 7 nodes 10')).toBeNull();
    expect(parseInfoLine('bestmove e2e4 ponder e7e5')).toBeNull();
  });
});
