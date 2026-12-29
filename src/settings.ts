import { useEffect, useState } from 'react';
import { setSoundEnabled } from './sound/sound';

export interface Settings {
  pieceSet: 'alpha' | 'cooke';
  boardTheme: 'green' | 'brown' | 'blue' | 'gray';
  sound: boolean;
  showEvalBar: boolean;
  showEngineMoves: boolean;
  engineDepth: number;
  showCoords: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  pieceSet: 'alpha',
  boardTheme: 'green',
  sound: true,
  showEvalBar: true,
  showEngineMoves: true,
  engineDepth: 18,
  showCoords: true,
};

const KEY = 'pawn/settings/v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
  setSoundEnabled(s.sound);
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  useEffect(() => { saveSettings(settings); }, [settings]);
  const update = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));
  return [settings, update];
}

export const BOARD_THEMES: Record<Settings['boardTheme'], { light: string; dark: string; name: string }> = {
  green: { light: '#EEEED2', dark: '#769656', name: 'Green' },
  brown: { light: '#F0D9B5', dark: '#B58863', name: 'Brown' },
  blue: { light: '#DEE3E6', dark: '#8CA2AD', name: 'Blue' },
  gray: { light: '#E8E8E8', dark: '#9A9A9A', name: 'Gray' },
};

export function pieceUrl(set: Settings['pieceSet'], color: 'w' | 'b', piece: string): string {
  return `${import.meta.env.BASE_URL}pieces/${set}/${color}${piece.toUpperCase()}.svg`;
}
