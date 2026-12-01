import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT } from '../sim/index.ts';
import { basisFor, cameraModeFor, orientInput } from '../view.ts';

const stick = (moveX: number, moveY: number) => ({ ...NEUTRAL_INPUT, moveX, moveY });
const UP = stick(0, -1);
const RIGHT = stick(1, 0);

describe('Blickrichtung und Steuerung', () => {
  it('wählt hochkant den Blick von hinten und quer den Blick von der Seite', () => {
    expect(cameraModeFor(390, 760)).toBe('behind');
    expect(cameraModeFor(760, 340)).toBe('side');
  });

  it('lässt die Steuerung im Querformat unverändert', () => {
    const basis = basisFor({ mode: 'side', flip: false });
    expect(orientInput(RIGHT, basis)).toMatchObject({ moveX: 1, moveY: 0 });
    expect(orientInput(UP, basis)).toMatchObject({ moveX: 0, moveY: -1 });
  });

  it('dreht im Querformat für die zweite Mannschaft um 180 Grad', () => {
    const basis = basisFor({ mode: 'side', flip: true });
    expect(orientInput(RIGHT, basis)).toMatchObject({ moveX: -1, moveY: -0 });
    expect(orientInput(UP, basis)).toMatchObject({ moveX: -0, moveY: 1 });
  });

  it('führt hochkant mit „oben“ zum gegnerischen Tor', () => {
    const basis = basisFor({ mode: 'behind', flip: false });
    expect(orientInput(UP, basis).moveX).toBe(1);
    expect(orientInput(UP, basis).moveY).toBeCloseTo(0);
    expect(orientInput(RIGHT, basis).moveY).toBe(1);
  });

  it('führt hochkant auch die zweite Mannschaft mit „oben“ zu ihrem Ziel (nach links im Feld)', () => {
    const basis = basisFor({ mode: 'behind', flip: true });
    expect(orientInput(UP, basis).moveX).toBe(-1);
    expect(orientInput(RIGHT, basis).moveY).toBe(-1);
  });

  it('lässt Tasten unberührt', () => {
    const basis = basisFor({ mode: 'behind', flip: false });
    const out = orientInput({ ...UP, pass: true, shoot: true }, basis);
    expect(out.pass).toBe(true);
    expect(out.shoot).toBe(true);
  });
});
