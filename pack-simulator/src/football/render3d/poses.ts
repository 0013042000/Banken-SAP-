/** Zusätzliche Körperhaltungen für das Spiel: Schuss, Grätsche, Parade, Ball in den Händen, benommen, enttäuscht. */
import { REST, type Pose } from '../../walkout/pose';

const pose = (over: Partial<Pose>): Pose => ({ ...REST, ...over });
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => { const c = clamp01(x); return c * c * (3 - 2 * c); };
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

const WIND_UP = 0.35;

/** Schuss oder Pass mit rechts: ausholen, durchziehen, ausschwingen. u läuft von 0 bis 1. */
export const kickPose = (u: number, power: number): Pose => {
  const back = smooth(u / WIND_UP) * (1 - smooth((u - WIND_UP) / 0.15));
  const through = smooth((u - WIND_UP) / 0.25) * (1 - smooth((u - 0.75) / 0.25));
  const reach = lerp(0.7, 1.25, power);
  return pose({
    hipRx: 0.75 * back - reach * through, knR: 1.3 * back + 0.15 * through,
    hipLx: -0.12 * through, knL: 0.22,
    spineX: 0.1 * back - 0.14 * through, spineY: 0.3 * back - 0.25 * through,
    shLx: -0.7 * back + 0.5 * through, shLz: 0.5, shRx: 0.6 * back - 0.4 * through, shRz: 0.45, elL: 0.7, elR: 0.6,
    rootY: 0.05 * through,
  });
};

/** Grätsche: tief nach vorn, ein Bein gestreckt. */
export const tacklePose = (u: number): Pose => {
  const down = smooth(u / 0.25) * (1 - smooth((u - 0.7) / 0.3));
  return pose({
    rootY: -0.38 * down, slideZ: 0.5 * down, spineX: -0.35 * down, hipRx: -1.25 * down, knR: 0.1, hipLx: -0.5 * down, knL: 1.5 * down,
    shLz: 0.9 * down + 0.1, shRz: 0.9 * down + 0.1, elL: 0.5, elR: 0.5,
  });
};

/** Parade: Arme hochreißen, kurzer Sprung. */
export const savePose = (u: number): Pose => {
  const up = smooth(u / 0.2) * (1 - smooth((u - 0.6) / 0.4));
  return pose({
    rootY: 0.35 * up, shLx: -2.6 * up, shRx: -2.6 * up, shLz: 0.35 + 0.5 * up, shRz: 0.35 + 0.5 * up, elL: 0.2, elR: 0.2,
    hipLz: 0.25 * up, hipRz: 0.25 * up, knL: 0.3 * up, knR: 0.3 * up, headX: -0.2 * up,
  });
};

/** Torwart hält den Ball vor der Brust. */
export const holdPose = (t: number): Pose => pose({
  shLx: -1.05, shRx: -1.05, shLz: -0.22, shRz: -0.22, elL: 1.15, elR: 1.15, spineX: 0.06 + 0.015 * Math.sin(t * 2),
});

/** Kurz benommen nach einem verlorenen Zweikampf. */
export const dazedPose = (t: number): Pose => pose({
  spineX: 0.42, headX: 0.3, shLz: 0.25, shRz: 0.25, shLx: -0.3, shRx: -0.3, elL: 0.5, elR: 0.5, knL: 0.35, knR: 0.35,
  rootY: -0.06, spineZ: 0.06 * Math.sin(t * 9),
});

/** Gegentor: Hände in die Hüften, Blick nach unten. */
export const sadPose = (t: number): Pose => pose({
  headX: 0.38, spineX: 0.14, shLz: 0.55, shRz: 0.55, elL: 1.5, elR: 1.5, shLx: 0.25, shRx: 0.25, spineY: 0.03 * Math.sin(t * 1.3),
});

/** Hechtsprung des Torwarts: Arme gestreckt über den Kopf, Körper lang. Die Schräglage setzt die Figur selbst. */
export const divePose = (u: number): Pose => {
  const out = smooth(u / 0.18) * (1 - smooth((u - 0.72) / 0.28));
  return pose({
    shLx: -2.85 * out, shRx: -2.85 * out, shLz: 0.18, shRz: 0.18, elL: 0.12, elR: 0.12,
    hipLz: 0.12 * out, hipRz: 0.3 * out, knL: 0.25 * out, knR: 0.55 * out, headX: -0.25 * out, rootY: 0.28 * out,
  });
};

/** Wie weit der Hechtsprung gerade ausgeführt ist (0 = steht, 1 = liegt quer in der Luft). */
export const diveReach = (u: number): number => smooth(u / 0.22) * (1 - smooth((u - 0.7) / 0.3));
