/** Rückmeldungen aus dem ersten Test (Ariel): Feldgröße, Abwurf, Ball ins Aus, aufladbarer Schuss. */
import { describe, expect, it } from 'vitest';
import { CENTER, NONE, PITCH_H, PITCH_W, TEAM_SIZE } from '../sim/constants.ts';
import { roomAhead, shotPower } from '../sim/actions.ts';
import { frameOf } from '../sim/frame.ts';
import { decodeFrame, encodeFrame } from '../net/protocol.ts';
import { keeperOf, Phase, teamOf, withBall, withPlayer, type MatchState, type TeamInput } from '../sim/model.ts';
import { step } from '../sim/step.ts';
import * as T from '../sim/tuning.ts';
import { dist, len, vec } from '../sim/vec.ts';
import { AVERAGE, makeConfig, makeTeam, openPlay, run, seconds } from './helpers.ts';

const HOME = 0;
const AWAY = 1;
const STRIKER = TEAM_SIZE - 1;
const IDLE: TeamInput = { moveX: 0, moveY: 0, pass: false, shoot: false, switchOrTackle: false };
const HOLD_SHOOT: TeamInput = { ...IDLE, shoot: true };
const PASS: TeamInput = { ...IDLE, pass: true };

/** Mensch (Heim) hat den Ball allein in der Feldmitte, alle anderen stehen abseits. */
const humanOnBall = (): MatchState => {
  const config = makeConfig({ durationSec: 60, teams: [makeTeam('A', AVERAGE, 'human'), makeTeam('B', AVERAGE, 'ai')] });
  const base = openPlay(CENTER, vec(0, 0), HOME, config, [STRIKER]);
  const placed = withPlayer(base, STRIKER, { pos: vec(CENTER.x - T.CARRY_DIST, CENTER.y), dir: vec(1, 0) });
  return { ...withBall(placed, { owner: STRIKER, lastTeam: HOME, lastPlayer: STRIKER }), controlled: [STRIKER, keeperOf(AWAY)] };
};

/** Hält die Schusstaste `ticks` Schritte lang und lässt dann los; liefert den Zustand direkt nach dem Schuss. */
const shootAfter = (ticks: number): MatchState => {
  const held = Array.from({ length: ticks }).reduce<MatchState>((s) => step(s, [HOLD_SHOOT, null]), humanOnBall());
  return step(held, [IDLE, null]);
};

describe('Feldgröße', () => {
  it('das Feld ist größer als vorher (100 × 62), Tore bleiben gleich groß', () => {
    expect(PITCH_W).toBeGreaterThanOrEqual(125);
    expect(PITCH_H).toBeGreaterThanOrEqual(76);
  });

  it('ein Sprint von der Mittellinie bis zur Torlinie dauert mindestens drei Sekunden', () => {
    const fastest = T.BASE_SPEED * (T.SPEED_FLOOR + T.SPEED_SPAN);
    expect((PITCH_W / 2) / fastest).toBeGreaterThan(3);
  });
});

describe('Aufladbarer Schuss', () => {
  it('beim Drücken passiert noch nichts – geschossen wird beim Loslassen', () => {
    const pressed = step(humanOnBall(), [HOLD_SHOOT, null]);
    expect(pressed.ball.owner).toBe(STRIKER);
    expect(pressed.charge[HOME]).toBeGreaterThan(0);
    const released = step(pressed, [IDLE, null]);
    expect(released.ball.owner).toBe(NONE);
    expect(released.events.some((e) => e.type === 'shot')).toBe(true);
    expect(released.charge[HOME]).toBe(0);
  });

  it('kurz tippen schießt deutlich schwächer als lange halten', () => {
    const tap = len(shootAfter(1).ball.vel);
    const full = len(shootAfter(seconds(1)).ball.vel);
    expect(tap).toBeGreaterThan(0);
    expect(tap).toBeLessThan(full * 0.5);
  });

  it('die Kraft steigt mit der Haltezeit und ist ab der vollen Ladung gedeckelt', () => {
    const speeds = [1, seconds(0.3), seconds(0.6), seconds(T.CHARGE_FULL), seconds(2)].map((t) => len(shootAfter(t).ball.vel));
    expect(speeds[1]).toBeGreaterThan(speeds[0]);
    expect(speeds[2]).toBeGreaterThan(speeds[1]);
    expect(speeds[3]).toBeGreaterThan(speeds[2]);
    expect(speeds[4]).toBeCloseTo(speeds[3], 0);
    expect(shotPower(0)).toBeCloseTo(T.SHOT_SOFT);
    expect(shotPower(99)).toBe(1);
  });

  it('die Ladung zählt nur mit Ball und verfällt bei Ballverlust', () => {
    const charging = run(humanOnBall(), seconds(0.4), [HOLD_SHOOT, null]).state;
    expect(charging.charge[HOME]).toBeGreaterThan(0);
    // Der gegnerische Torwart hat den Ball (weit weg, in der Hand) – der Stürmer kann ihn nicht sofort zurückholen.
    const keeperPos = charging.players[keeperOf(AWAY)].pos;
    const lost = withBall(charging, { owner: keeperOf(AWAY), held: true, pos: keeperPos, lastTeam: AWAY });
    expect(step(lost, [HOLD_SHOOT, null]).charge[HOME]).toBe(0);
  });

  it('die Stärke wird mitgeschickt, damit der Balken auch online stimmt', () => {
    const charging = run(humanOnBall(), seconds(0.4), [HOLD_SHOOT, null]).state;
    const frame = frameOf(charging);
    expect(frame.charge[HOME]).toBeGreaterThan(0.3);
    expect(frame.charge[HOME]).toBeLessThan(0.7);
    expect(decodeFrame(encodeFrame(frame))?.charge[HOME]).toBeCloseTo(frame.charge[HOME], 2);
  });
});

describe('Ball in den freien Raum', () => {
  it('rollt nicht mehr ins Aus, auch wenn man Richtung Seitenlinie spielt', () => {
    const start = humanOnBall();
    const nearLine = withPlayer(
      withBall(start, { pos: vec(CENTER.x, PITCH_H - 12) }),
      STRIKER, { pos: vec(CENTER.x - T.CARRY_DIST, PITCH_H - 12), dir: vec(0, 1) },
    );
    const towardsLine: TeamInput = { ...PASS, moveY: 1 };
    const kicked = step(nearLine, [towardsLine, null]);
    expect(kicked.ball.owner).toBe(NONE);
    const later = run(kicked, seconds(6), [IDLE, null]).state;
    expect(later.phase).toBe(Phase.Play);
    expect(later.ball.pos.y).toBeLessThan(PITCH_H);
  });

  it('roomAhead misst den Platz bis zum Feldrand', () => {
    expect(roomAhead(vec(CENTER.x, CENTER.y), vec(0, 1))).toBeCloseTo(PITCH_H - CENTER.y - T.KICK_EDGE_GAP);
    expect(roomAhead(vec(10, 10), vec(-1, 0))).toBeCloseTo(10 - T.KICK_EDGE_GAP);
  });
});

describe('Abwurf des Torwarts', () => {
  const keeperHolding = (): MatchState => {
    const config = makeConfig({ seed: 99, durationSec: 60 });
    const keeper = keeperOf(HOME);
    const base: MatchState = { ...step(openPlay(CENTER, vec(0, 0), HOME, config, Array.from({ length: TEAM_SIZE * 2 }, (_, i) => i)), [null, null]), phase: Phase.Play };
    const keeperPos = base.players[keeper].pos;
    return withBall(base, { pos: keeperPos, owner: keeper, held: true, lastTeam: HOME, lastPlayer: keeper, protect: 0 });
  };

  it('solange der Torwart den Ball hält, deckt kein Gegner eng – die Feldspieler haben Platz', () => {
    const settled = run(keeperHolding(), seconds(T.KEEPER_HOLD - 0.1), [null, null]).state;
    expect(settled.ball.owner).toBe(keeperOf(HOME));
    const mates = [1, 2, 3, 4];
    const opponents = [6, 7, 8, 9];
    const nearestOpponent = mates.map((m) => Math.min(...opponents.map((o) => dist(settled.players[m].pos, settled.players[o].pos))));
    expect(Math.min(...nearestOpponent)).toBeGreaterThan(T.MARK_GAP + 1);
  });

  it('wer den Abwurf annimmt, behält den Ball erst einmal sicher', () => {
    const thrown = run(keeperHolding(), seconds(T.KEEPER_HOLD + 0.2), [null, null]).state;
    expect(thrown.ball.passTo).not.toBe(NONE);
    expect(thrown.ball.owner).toBe(NONE);
    let state = thrown;
    for (let i = 0; i < seconds(3) && (state.ball.owner === NONE || state.ball.owner === keeperOf(HOME)); i++) state = step(state, [null, null]);
    expect(teamOf(state.ball.owner)).toBe(HOME);
    expect(state.ball.protect).toBeGreaterThan(T.TRAP_PROTECT);
    const soon = run(state, seconds(T.KEEPER_RECEIVE_PROTECT * 0.8), [null, null]).state;
    expect(soon.ball.owner === NONE || teamOf(soon.ball.owner) === HOME).toBe(true);
  });

  it('läuft der Angespielte weg, holen sich die Gegner den liegenden Ball – das Spiel bleibt nicht stehen', () => {
    const config = makeConfig({ seed: 3, durationSec: 60, teams: [makeTeam('A', AVERAGE, 'human'), makeTeam('B', AVERAGE, 'ai')] });
    const keeper = keeperOf(HOME);
    const base: MatchState = { ...step(openPlay(CENTER, vec(0, 0), HOME, config, Array.from({ length: TEAM_SIZE * 2 }, (_, i) => i)), [null, null]), phase: Phase.Play };
    const holding = withBall(base, { pos: base.players[keeper].pos, owner: keeper, held: true, lastTeam: HOME, lastPlayer: keeper, protect: 0 });
    // Der gesteuerte Spieler läuft stur in die Gegenrichtung, statt den Abwurf anzunehmen.
    const away: TeamInput = { ...IDLE, moveX: -1, moveY: 1 };
    const later = run(holding, seconds(8), [away, null]).state;
    expect(later.ball.owner !== NONE || later.phase !== Phase.Play).toBe(true);
  });

  it('der Abwurf landet beim Mitspieler und rollt nicht ins Aus – über viele Spielstände', () => {
    const outcomes = [1, 2, 3, 5, 8, 13, 21, 34].map((seed) => {
      const config = makeConfig({ seed, durationSec: 60 });
      const keeper = keeperOf(HOME);
      const base: MatchState = { ...step(openPlay(CENTER, vec(0, 0), HOME, config, Array.from({ length: TEAM_SIZE * 2 }, (_, i) => i)), [null, null]), phase: Phase.Play };
      const shuffled = run(base, seconds(1 + (seed % 4) * 0.5), [null, null]).state;
      const holding = withBall(shuffled, { pos: shuffled.players[keeper].pos, owner: keeper, held: true, lastTeam: HOME, lastPlayer: keeper, protect: 0 });
      let state = run(holding, seconds(T.KEEPER_HOLD + 0.1), [null, null]).state;
      for (let i = 0; i < seconds(4) && state.phase === Phase.Play && (state.ball.owner === NONE || state.ball.owner === keeper); i++) state = step(state, [null, null]);
      return state.phase === Phase.Play && state.ball.owner !== NONE && teamOf(state.ball.owner) === HOME;
    });
    expect(outcomes.filter(Boolean).length).toBeGreaterThanOrEqual(7);
  });
});
