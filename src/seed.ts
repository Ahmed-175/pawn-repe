import { Chess } from 'chess.js';
import type { MoveRec } from './domain/types';
import { uciOf } from './domain/types';
import type { PawnApi } from './storage/api';

export function sanLine(sans: string[]): MoveRec[] {
  const chess = new Chess();
  return sans.map((san) => {
    const m = chess.move(san);
    return {
      san: m.san,
      uci: uciOf(m.from, m.to, (m as { promotion?: string }).promotion ?? null),
      from: m.from,
      to: m.to,
      promotion: (m as { promotion?: string }).promotion ?? null,
      fen: m.after,
      color: m.color as 'w' | 'b',
      flags: m.flags,
    };
  });
}

let inFlight: Promise<void> | null = null;

/** Create starter repertoires on first run so training is usable immediately. */
export function seedIfEmpty(api: PawnApi): Promise<void> {
  // Guard against React StrictMode double-mounting in dev (concurrent calls share one run).
  if (inFlight) return inFlight;
  inFlight = seedInner(api).catch((e) => { inFlight = null; throw e; });
  return inFlight;
}

async function seedInner(api: PawnApi): Promise<void> {
  const reps = await api.listRepertoires();
  if (reps.length > 0) return;

  const sicilian = await api.createRepertoire({
    name: 'Sicilian Defense',
    description: 'Starter repertoire (sample) — edit or delete freely.',
    colorPref: 'black',
    openingName: 'Sicilian Defense',
  });
  const sicilianLines = [
    ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
    ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6'],
    ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e6'],
    ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5'],
  ];
  for (const line of sicilianLines) await api.addLine(sicilian.id, sanLine(line));

  const queens = await api.createRepertoire({
    name: "Queen's Gambit",
    description: 'Starter repertoire (sample) — edit or delete freely.',
    colorPref: 'white',
    openingName: "Queen's Gambit",
  });
  const queenLines = [
    ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O'],
    ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'e3', 'e6', 'Bd3'],
    ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'd5'],
  ];
  for (const line of queenLines) await api.addLine(queens.id, sanLine(line));

  const french = await api.createRepertoire({
    name: 'French Defense',
    description: 'Starter repertoire (sample) — edit or delete freely.',
    colorPref: 'black',
    openingName: 'French Defense',
  });
  const frenchLines = [
    ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'],
    ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6', 'Ngf3', 'c5'],
    ['e4', 'e6', 'd4', 'd5', 'e5', 'c5'],
  ];
  for (const line of frenchLines) await api.addLine(french.id, sanLine(line));
}
