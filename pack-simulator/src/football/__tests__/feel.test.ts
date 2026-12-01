import { describe, expect, it } from 'vitest';
import { turnDelta, turnFor } from '../hold.ts';
import { decodeFrame, encodeFrame } from '../net/protocol.ts';
import { CENTER, NONE, Phase, PITCH_W, createMatch, frameOf, step, vec, NEUTRAL_INPUT } from '../sim/index.ts';
import type { MatchState } from '../sim/index.ts';
import { AUTO_SWITCH_MARGIN } from '../sim/tuning.ts';
import { AVERAGE, makeConfig, makeTeam } from './helpers.ts';

const base = (): MatchState => {
  const state = createMatch(makeConfig({ durationSec: 120, teams: [makeTeam('A', AVERAGE, 'human'), makeTeam('B', AVERAGE, 'ai')] }));
  return { ...state, phase: Phase.Play, phaseTime: 0 };
};
/** Stellt die eigenen Feldspieler 1–4 auf eine Linie und gibt den Ball einem Gegner an der genannten Stelle. */
const defending = (ballX: number, controlled: number): MatchState => {
  const state = base();
  const players = state.players.map((p, i) => {
    if (i >= 1 && i <= 4) return { ...p, pos: vec(20 + i * 15, CENTER.y), vel: vec(0, 0) };
    return i === 7 ? { ...p, pos: vec(ballX, CENTER.y + 3), vel: vec(0, 0) } : { ...p, pos: vec(PITCH_W - 4, 4 + i), vel: vec(0, 0), stun: 99 };
  });
  return { ...state, players, controlled: [controlled, state.controlled[1]], ball: { ...state.ball, pos: vec(ballX, CENTER.y + 3), owner: 7, held: false, protect: 9 } };
};

describe('Spielgefühl: automatischer Spielerwechsel beim Verteidigen', () => {
  it('übergibt die Steuerung an den deutlich näheren Mitspieler', () => {
    // Gesteuert wird Spieler 1 (x = 35), der Ball ist bei x = 80 direkt neben Spieler 4.
    const next = step(defending(80, 1), [NEUTRAL_INPUT, null]);
    expect(next.controlled[0]).toBe(4);
  });

  it('wechselt nicht, wenn der gesteuerte Spieler ähnlich nah ist', () => {
    // Ball zwischen Spieler 3 (x = 65) und Spieler 4 (x = 80): Spieler 3 bleibt, obwohl 4 ein wenig näher ist.
    const ballX = 65 + 7.5 + AUTO_SWITCH_MARGIN / 2 - 1;
    const next = step(defending(ballX, 3), [NEUTRAL_INPUT, null]);
    expect(next.controlled[0]).toBe(3);
  });

  it('wechselt nie, solange die eigene Mannschaft den Ball hat', () => {
    const state = defending(80, 1);
    const mine = { ...state, ball: { ...state.ball, owner: 1, pos: state.players[1]!.pos } };
    expect(step(mine, [NEUTRAL_INPUT, null]).controlled[0]).toBe(1);
  });
});

describe('Spielgefühl: Steuerung und Passziel', () => {
  it('lässt den selbst gesteuerten Spieler schneller antreten als einen Mitspieler der KI', () => {
    const state = base();
    const me = state.controlled[0];
    let human = { ...state, ball: { ...state.ball, pos: vec(5, 5), owner: NONE } };
    for (let i = 0; i < 6; i += 1) human = step(human, [{ ...NEUTRAL_INPUT, moveX: 1 }, null]);
    const speed = Math.hypot(human.players[me]!.vel.x, human.players[me]!.vel.y);
    // Nach einer Zehntelsekunde ist mit der schnelleren Beschleunigung schon mehr als die Hälfte des Tempos erreicht.
    expect(speed).toBeGreaterThan(9);
  });

  it('nennt im Bild den Mitspieler, zu dem ein Pass jetzt ginge – nur bei eigenem Ballbesitz', () => {
    const state = base();
    const me = 4;
    const players = state.players.map((p, i) => (i === me ? { ...p, pos: vec(60, 40), dir: vec(0, -1) } : (i === 2 ? { ...p, pos: vec(60, 18) } : p)));
    const owning = { ...state, players, controlled: [me, state.controlled[1]] as const, ball: { ...state.ball, owner: me, pos: vec(60, 40) } };
    expect(frameOf(owning).aim[0]).toBe(2);
    expect(frameOf(owning).aim[1]).toBe(NONE);
    expect(frameOf({ ...owning, ball: { ...owning.ball, owner: NONE } }).aim[0]).toBe(NONE);
  });

  it('schickt das Passziel mit, damit es auch online angezeigt wird', () => {
    const frame = { ...frameOf(base()), aim: [3, NONE] as const };
    expect(decodeFrame(encodeFrame(frame))?.aim).toEqual([3, NONE]);
    const broken = [...encodeFrame(frame)];
    broken[17] = 99;
    expect(decodeFrame(broken)?.aim[0]).toBe(NONE);
  });
});

describe('Quer spielen auf hochkant angezeigter Seite', () => {
  it('dreht das Bild nur, wenn die Seite hochkant ist und quer gespielt werden soll', () => {
    expect(turnFor('quer', 390, 760)).toBe(1);
    expect(turnFor('quer-andersrum', 390, 760)).toBe(-1);
    expect(turnFor('hochkant', 390, 760)).toBe(0);
    expect(turnFor('quer', 760, 390)).toBe(0);
  });

  it('rechnet Fingerbewegungen in die Richtung im gedrehten Bild um', () => {
    // Bild im Uhrzeigersinn gedreht: „rechts im Bild“ liegt auf dem Bildschirm unten.
    expect(turnDelta(0, 10, 1)).toEqual({ x: 10, y: -0 });
    expect(turnDelta(10, 0, 1)).toEqual({ x: 0, y: -10 });
    expect(turnDelta(0, 10, -1)).toEqual({ x: -10, y: 0 });
    expect(turnDelta(10, 0, -1)).toEqual({ x: -0, y: 10 });
    expect(turnDelta(3, 4, 0)).toEqual({ x: 3, y: 4 });
  });
});
