/**
 * Blickrichtung auf das Spiel. Die Kamera steht entweder seitlich (Querformat) oder hinter der eigenen
 * Mannschaft (Hochformat). Daraus ergibt sich, was „oben“ und „rechts“ am Joystick im Feld bedeuten.
 */
import type { TeamInput } from './sim/index.ts';

/** 'side' = Blick von der Seitenlinie, 'behind' = Blick in die eigene Angriffsrichtung. */
export type CameraMode = 'side' | 'behind';

/** Einheitsvektoren im Feld: wohin die Kamera schaut und was auf dem Bildschirm rechts ist. */
export interface ViewBasis {
  readonly forwardX: number;
  readonly forwardY: number;
  readonly rightX: number;
  readonly rightY: number;
}

interface BasisInput {
  readonly mode: CameraMode;
  /** Die zweite Mannschaft spielt im Feld nach links und sieht alles um 180° gedreht. */
  readonly flip: boolean;
}

const SIDE: ViewBasis = Object.freeze({ forwardX: 0, forwardY: -1, rightX: 1, rightY: 0 });
const BEHIND: ViewBasis = Object.freeze({ forwardX: 1, forwardY: 0, rightX: 0, rightY: 1 });

const turned = (basis: ViewBasis): ViewBasis => ({
  forwardX: -basis.forwardX, forwardY: -basis.forwardY, rightX: -basis.rightX, rightY: -basis.rightY,
});

export const basisFor = ({ mode, flip }: BasisInput): ViewBasis => {
  const basis = mode === 'behind' ? BEHIND : SIDE;
  return flip ? turned(basis) : basis;
};

/** Hochkant gehaltene Flächen bekommen den Blick von hinten, breite den Blick von der Seite. */
export const cameraModeFor = (width: number, height: number): CameraMode => (height > width ? 'behind' : 'side');

/**
 * Rechnet eine Eingabe vom Bildschirm ins Feld um: Joystick nach oben heißt „von der Kamera weg“,
 * nach rechts heißt „auf dem Bildschirm nach rechts“.
 */
export const orientInput = (input: TeamInput, basis: ViewBasis): TeamInput => ({
  ...input,
  moveX: basis.rightX * input.moveX - basis.forwardX * input.moveY,
  moveY: basis.rightY * input.moveX - basis.forwardY * input.moveY,
});
