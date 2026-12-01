/**
 * Wie das Handy beim Spielen gehalten wird. Standard ist quer: Das Spiel läuft dann immer von links nach rechts,
 * auch wenn der Bildschirm selbst nicht mitdreht (Drehsperre, eingebettete Seite). Dazu wird das Bild um eine
 * Vierteldrehung gedreht gezeichnet, sobald die Seite hochkant angezeigt wird.
 */
export type Hold = 'quer' | 'quer-andersrum' | 'hochkant';
/** Vierteldrehung des Bilds im Uhrzeigersinn (1), gegen den Uhrzeigersinn (-1) oder keine (0). */
export type Turn = -1 | 0 | 1;

const KEY = 'fps.match.hold.v1';
const HOLDS: readonly Hold[] = ['quer', 'quer-andersrum', 'hochkant'];

export const HOLD_LABEL: Readonly<Record<Hold, string>> = {
  quer: 'Quer', 'quer-andersrum': 'Quer, andersherum', hochkant: 'Hochkant',
};

export const loadHold = (): Hold => {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return HOLDS.find((hold) => hold === raw) ?? 'quer';
  } catch {
    return 'quer';
  }
};

export const saveHold = (hold: Hold): void => {
  try {
    globalThis.localStorage?.setItem(KEY, hold);
  } catch {
    // Speicher gesperrt oder voll: Die Wahl gilt dann nur für dieses Spiel.
  }
};

/** Gedreht wird nur, wenn die Seite hochkant angezeigt wird und quer gespielt werden soll. */
export const turnFor = (hold: Hold, width: number, height: number): Turn => {
  if (hold === 'hochkant' || width >= height) return 0;
  return hold === 'quer' ? 1 : -1;
};

/**
 * Rechnet eine Fingerbewegung auf dem Bildschirm in die Richtung im gedrehten Bild um.
 * Bei einer Vierteldrehung im Uhrzeigersinn zeigt „rechts im Bild“ auf dem Bildschirm nach unten.
 */
export const turnDelta = (dx: number, dy: number, turn: Turn): { readonly x: number; readonly y: number } => {
  if (turn === 1) return { x: dy, y: -dx };
  if (turn === -1) return { x: -dy, y: dx };
  return { x: dx, y: dy };
};
