/** Stand des Rundgangs im Gerätespeicher: welche Station erledigt ist und wie sie bewertet wurde. */
import type { MissionId } from './missions.ts';
import { TOUR_STEPS } from './steps.ts';

/** Kennung dieses Rundgangs. Ein neuer Rundgang (neue Änderungen) bekommt eine neue Kennung und beginnt von vorn. */
export const TOUR_RELEASE = 'r4-ablauf';
const KEY = 'fps.tour.v1';

export type Rating = 'top' | 'gut' | 'gleich' | 'schlechter';
/** 'timeout' = ausprobiert, aber im Zeitfenster nicht alles geschafft. */
export type Outcome = 'done' | 'timeout' | 'skipped';

export interface StepResult {
  readonly outcome: Outcome | null;
  /** Spielsekunden bis zum Erfolg (nur bei erledigten Aufgaben). */
  readonly seconds: number | null;
  readonly tries: number;
  readonly rating: Rating | null;
  readonly note: string;
}

export interface TourState {
  readonly release: string;
  readonly started: boolean;
  readonly finished: boolean;
  readonly results: Readonly<Record<MissionId, StepResult>>;
  /** Gesamtnote in Sternen (1–5) oder null. */
  readonly stars: number | null;
  readonly wish: string;
}

export const RATINGS: readonly Rating[] = ['top', 'gut', 'gleich', 'schlechter'];
const OUTCOMES: readonly (Outcome | null)[] = ['done', 'timeout', 'skipped', null];
const MAX_STARS = 5;
export const NOTE_MAX = 300;

const EMPTY_RESULT: StepResult = Object.freeze({ outcome: null, seconds: null, tries: 0, rating: null, note: '' });

export const freshTour = (): TourState => ({
  release: TOUR_RELEASE,
  started: false,
  finished: false,
  results: Object.fromEntries(TOUR_STEPS.map((step) => [step.id, EMPTY_RESULT])) as Record<MissionId, StepResult>,
  stars: null,
  wish: '',
});

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string => (typeof value === 'string' ? value.slice(0, NOTE_MAX) : '');
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

const cleanResult = (raw: unknown): StepResult => {
  if (!isRecord(raw)) return EMPTY_RESULT;
  const outcome = OUTCOMES.find((candidate) => candidate === raw.outcome) ?? null;
  const rating = RATINGS.find((candidate) => candidate === raw.rating) ?? null;
  const seconds = typeof raw.seconds === 'number' && Number.isFinite(raw.seconds) && raw.seconds >= 0 ? raw.seconds : null;
  return { outcome, seconds: outcome === 'done' ? seconds : null, tries: count(raw.tries), rating, note: text(raw.note) };
};

/** Liest einen gespeicherten Stand; Unbekanntes, Beschädigtes oder ein alter Rundgang ergeben einen frischen Stand. */
export const cleanTour = (raw: unknown): TourState => {
  if (!isRecord(raw) || raw.release !== TOUR_RELEASE) return freshTour();
  const results = isRecord(raw.results) ? raw.results : {};
  const stars = typeof raw.stars === 'number' && Number.isInteger(raw.stars) && raw.stars >= 1 && raw.stars <= MAX_STARS ? raw.stars : null;
  return {
    release: TOUR_RELEASE,
    started: raw.started === true,
    finished: raw.finished === true,
    results: Object.fromEntries(TOUR_STEPS.map((step) => [step.id, cleanResult(results[step.id])])) as Record<MissionId, StepResult>,
    stars,
    wish: text(raw.wish),
  };
};

export const loadTour = (): TourState => {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return raw ? cleanTour(JSON.parse(raw)) : freshTour();
  } catch {
    return freshTour();
  }
};

export const saveTour = (state: TourState): void => {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    // Speicher gesperrt oder voll: Der Rundgang läuft weiter, wird nur nicht gemerkt.
  }
};

/** Erste Station, die noch nicht gespielt wurde; nach der letzten folgt die Bewertung. */
export const nextStepIndex = (state: TourState): number => {
  const index = TOUR_STEPS.findIndex((step) => state.results[step.id].outcome === null);
  return index < 0 ? TOUR_STEPS.length : index;
};

export const playedCount = (state: TourState): number => TOUR_STEPS.filter((step) => state.results[step.id].outcome !== null).length;
export const ratedCount = (state: TourState): number => TOUR_STEPS.filter((step) => state.results[step.id].rating !== null).length;
