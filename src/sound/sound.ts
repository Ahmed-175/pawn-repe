import type { MoveRec } from '../domain/types';

export type SoundKind = 'move' | 'capture' | 'check' | 'castle' | 'promotion' | 'error' | 'select';

const FILES: Record<SoundKind, string> = {
  move: 'Move.mp3',
  capture: 'Capture.mp3',
  check: 'Move.mp3', // bundled Check.mp3 is an empty placeholder; fall back to synth tone below
  castle: 'Move.mp3',
  promotion: 'Confirmation.mp3',
  error: 'Error.mp3',
  select: 'Select.mp3',
};

let enabled = true;
const cache = new Map<string, HTMLAudioElement>();

export function setSoundEnabled(v: boolean): void {
  enabled = v;
}

function synth(kind: SoundKind): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const freq = kind === 'error' ? 160 : kind === 'check' ? 880 : 520;
    osc.frequency.value = freq;
    osc.type = kind === 'error' ? 'sawtooth' : 'sine';
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (kind === 'error' ? 0.22 : 0.14));
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    setTimeout(() => void ctx.close().catch(() => undefined), 400);
  } catch { /* ignore */ }
}

export function playSound(kind: SoundKind): void {
  if (!enabled) return;
  const file = FILES[kind];
  const base = `${import.meta.env.BASE_URL}sounds/${file}`;
  let audio = cache.get(file);
  if (!audio) {
    audio = new Audio(base);
    cache.set(file, audio);
  }
  audio.currentTime = 0;
  const p = audio.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => synth(kind));
  }
}

/** Pick the right sound for a move just played in position `fenAfter`. */
export function soundForMove(rec: MoveRec, isCheck: boolean, isMate: boolean): SoundKind {
  if (isMate) return 'promotion';
  if (isCheck) return 'check';
  if (rec.flags.includes('k') || rec.flags.includes('q')) return 'castle';
  if (rec.promotion) return 'promotion';
  if (rec.flags.includes('c') || rec.flags.includes('e')) return 'capture';
  return 'move';
}
