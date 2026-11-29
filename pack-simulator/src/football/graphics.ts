/** Gewählte Darstellung des Spiels: räumliches Stadion oder die einfache Draufsicht für schwache Geräte. */
import { webglSupported } from '../walkout/support';

export type Graphics = '3d' | '2d';

const KEY = 'fps.match.gfx.v1';
const TEST_KEY = '__FB_RENDER__';

const isGraphics = (value: unknown): value is Graphics => value === '3d' || value === '2d';

/** Nur für automatische Browsertests: `window.__FB_RENDER__ = '2d'` erzwingt die Draufsicht. */
const forced = (): Graphics | null => {
  const raw = (globalThis as Record<string, unknown>)[TEST_KEY];
  return isGraphics(raw) ? raw : null;
};

export const loadGraphics = (): Graphics => {
  const test = forced();
  if (test) return test;
  if (!webglSupported()) return '2d';
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return isGraphics(raw) ? raw : '3d';
  } catch {
    return '3d';
  }
};

export const saveGraphics = (value: Graphics): void => {
  try {
    globalThis.localStorage?.setItem(KEY, value);
  } catch {
    // Speicher gesperrt oder voll: Die Wahl gilt dann nur für dieses Spiel.
  }
};
