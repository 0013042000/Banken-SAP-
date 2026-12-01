import { describe, expect, it } from 'vitest';
import { makeConfig, makeTeam, MEDIUM, AVERAGE } from '../../football/__tests__/helpers.ts';
import { DT, NONE, Phase, PITCH_W, CENTER, TEAM_SIZE, createMatch, frameOf, step, teamOf, isKeeper, NEUTRAL_INPUT } from '../../football/sim/index.ts';
import type { Frame, MatchState, SimEvent, TeamId, TeamInput } from '../../football/sim/index.ts';
import { advanceMission, HARD_FROM, KEEP_SECONDS, startMission, type MissionId, type MissionProgress } from '../missions.ts';
import { keeperHasBall } from '../scenario.ts';
import { TOUR_STEPS } from '../steps.ts';
import { cleanTour, freshTour, nextStepIndex, ratedCount, TOUR_RELEASE, type TourState } from '../storage.ts';
import { feedbackText } from '../summary.ts';

const ME: TeamId = 0;
const BASE: Frame = frameOf(createMatch(makeConfig()));

const frame = (over: Partial<Frame>): Frame => ({ ...BASE, phase: Phase.Play, ...over });
const ballAt = (x: number, y: number, owner: number): Frame['ball'] => ({ pos: { x, y }, z: 0, owner, held: false });
const feed = (id: MissionId, from: MissionProgress, frames: readonly (readonly [Frame, readonly SimEvent[]])[]): MissionProgress =>
  frames.reduce((progress, [next, events]) => advanceMission(id, progress, { frame: next, events, myTeam: ME, dt: DT }), from);

describe('Aufgabe „Großes Feld“', () => {
  it('ist erst erfüllt, wenn die eigene Mannschaft den Ball im gegnerischen Strafraum führt', () => {
    const midfield = feed('feld', startMission('feld'), [[frame({ ball: ballAt(CENTER.x, CENTER.y, 4) }), []]]);
    expect(midfield.status).toBe('running');
    const loose = feed('feld', midfield, [[frame({ ball: ballAt(PITCH_W - 5, CENTER.y, NONE) }), []]]);
    expect(loose.status).toBe('running');
    const theirs = feed('feld', loose, [[frame({ ball: ballAt(PITCH_W - 5, CENTER.y, 7) }), []]]);
    expect(theirs.status).toBe('running');
    const done = feed('feld', theirs, [[frame({ ball: ballAt(PITCH_W - 5, CENTER.y, 4) }), []]]);
    expect(done.status).toBe('done');
  });

  it('zählt den eigenen Strafraum nicht', () => {
    const own = feed('feld', startMission('feld'), [[frame({ ball: ballAt(5, CENTER.y, 1) }), []]]);
    expect(own.status).toBe('running');
  });
});

describe('Aufgabe „Schuss aufladen“', () => {
  const shot: SimEvent = { type: 'shot', player: 4 };
  const charged = (level: number): Frame => frame({ ball: ballAt(80, 40, 4), charge: [level, 0] });

  it('braucht einen getippten und einen voll aufgeladenen Schuss', () => {
    const tapped = feed('schuss', startMission('schuss'), [[charged(0), []], [charged(0), [shot]]]);
    expect(tapped.checks.map((check) => check.done)).toEqual([true, false]);
    expect(tapped.status).toBe('running');
    const full = feed('schuss', tapped, [[charged(0.4), []], [charged(HARD_FROM + 0.1), []], [charged(0), [shot]]]);
    expect(full.status).toBe('done');
  });

  it('wertet einen halb aufgeladenen Schuss weder als getippt noch als voll', () => {
    const half = feed('schuss', startMission('schuss'), [[charged(0.5), []], [charged(0), [shot]]]);
    expect(half.checks.map((check) => check.done)).toEqual([false, false]);
  });

  it('vergisst eine abgebrochene Ladung (Ball verloren)', () => {
    const lost = feed('schuss', startMission('schuss'), [[charged(0.95), []], [charged(0), []], [charged(0), [shot]]]);
    expect(lost.checks.map((check) => check.done)).toEqual([true, false]);
  });

  it('ignoriert Schüsse des Gegners', () => {
    const theirs = feed('schuss', startMission('schuss'), [[charged(0), [{ type: 'shot', player: 8 }]]]);
    expect(theirs.checks.some((check) => check.done)).toBe(false);
  });
});

describe('Aufgabe „Abwurf vom Torwart“', () => {
  const thrown: SimEvent = { type: 'pass', player: 0 };
  const held = (owner: number, count: number): (readonly [Frame, readonly SimEvent[]])[] =>
    Array.from({ length: count }, () => [frame({ ball: ballAt(30, 30, owner) }), []] as const);

  it('ist geschafft, wenn ein Feldspieler den Abwurf annimmt und den Ball lange genug behält', () => {
    const start = feed('abwurf', startMission('abwurf'), [[frame({ ball: ballAt(4, 40, 0) }), [thrown]]]);
    expect(start.checks[0]?.done).toBe(true);
    const almost = feed('abwurf', start, held(2, Math.round(KEEP_SECONDS / DT) - 5));
    expect(almost.status).toBe('running');
    expect(feed('abwurf', almost, held(2, 10)).status).toBe('done');
  });

  it('scheitert, wenn der Gegner den Ball erobert oder er ins Aus geht', () => {
    const start = feed('abwurf', startMission('abwurf'), [[frame({ ball: ballAt(4, 40, 0) }), [thrown]]]);
    expect(feed('abwurf', start, held(8, 1)).status).toBe('failed');
    expect(feed('abwurf', start, [[frame({ phase: Phase.Restart, ball: ballAt(30, 0, NONE) }), []]]).status).toBe('failed');
  });

  it('zählt Ballbesitz vor dem Abwurf nicht', () => {
    expect(feed('abwurf', startMission('abwurf'), held(2, 400)).status).toBe('running');
  });
});

describe('Aufgabe „Tor und Wiederholung“', () => {
  it('ist erst nach dem Jubel erledigt und zählt Eigentore und Gegentore nicht', () => {
    const goalPhase = frame({ phase: Phase.Goal });
    const own = feed('tor', startMission('tor'), [[goalPhase, [{ type: 'goal', team: 0, player: 7, own: true }]], [frame({ phase: Phase.Kickoff }), []]]);
    expect(own.status).toBe('running');
    const against = feed('tor', startMission('tor'), [[goalPhase, [{ type: 'goal', team: 1, player: 7, own: false }]]]);
    expect(against.status).toBe('running');
    const scored = feed('tor', startMission('tor'), [[goalPhase, [{ type: 'goal', team: 0, player: 4, own: false }]]]);
    expect(scored.status).toBe('running');
    expect(feed('tor', scored, [[frame({ phase: Phase.Kickoff }), []]]).status).toBe('done');
  });
});

describe('Spielsituation „Torwart hat den Ball“', () => {
  const config = (seed: number) => makeConfig({ seed, durationSec: 120, teams: [makeTeam('A', AVERAGE, 'human'), makeTeam('B', AVERAGE, 'ai', MEDIUM)] });
  /** Einfacher Mensch: drückt immer Richtung Ball und läuft mit Ball geradeaus Richtung gegnerisches Tor. */
  const human = (state: MatchState): TeamInput => {
    const me = state.players[state.controlled[0]];
    if (!me) return NEUTRAL_INPUT;
    const owned = state.ball.owner !== NONE && teamOf(state.ball.owner) === 0 && !isKeeper(state.ball.owner);
    const dx = owned ? 1 : state.ball.pos.x - me.pos.x;
    const dy = owned ? 0 : state.ball.pos.y - me.pos.y;
    const length = Math.hypot(dx, dy) || 1;
    return { ...NEUTRAL_INPUT, moveX: dx / length, moveY: dy / length };
  };
  const play = (seed: number): MissionProgress => {
    let state = keeperHasBall(createMatch(config(seed)), 0);
    let progress = startMission('abwurf');
    for (let i = 0; i < 60 * 12 && progress.status === 'running'; i += 1) {
      state = step(state, [human(state), null]);
      progress = advanceMission('abwurf', progress, { frame: frameOf(state), events: state.events, myTeam: 0, dt: DT });
    }
    return progress;
  };

  it('beginnt im laufenden Spiel mit dem Ball in der Hand des eigenen Torwarts', () => {
    const state = keeperHasBall(createMatch(config(3)), 0);
    expect(state.phase).toBe(Phase.Play);
    expect(state.ball.owner).toBe(0);
    expect(state.ball.held).toBe(true);
    const gaps = state.players.slice(1, TEAM_SIZE).map((mate) => Math.min(...state.players.slice(TEAM_SIZE).map((p) => Math.hypot(p.pos.x - mate.pos.x, p.pos.y - mate.pos.y))));
    expect(Math.min(...gaps)).toBeGreaterThan(8);
  });

  it('spiegelt die Aufstellung für die zweite Mannschaft', () => {
    const state = keeperHasBall(createMatch(config(3)), 1);
    expect(state.ball.owner).toBe(TEAM_SIZE);
    expect(state.players[TEAM_SIZE]?.pos.x).toBeGreaterThan(PITCH_W * 0.9);
  });

  it('lässt sich lösen, obwohl der Spieler dem hohen Ball entgegenläuft', () => {
    // Der einfache Mensch im Test drückt die ganze Zeit Richtung Ball. Ohne Annahmehilfe flog der Abwurf über ihn ins Aus.
    const results = [11, 22, 33, 44, 55, 66, 77, 88].map(play);
    expect(results.every((progress) => progress.memo.thrown)).toBe(true);
    expect(results.every((progress) => progress.memo.received)).toBe(true);
    expect(results.filter((progress) => progress.status === 'done').length).toBeGreaterThanOrEqual(7);
  });
});

describe('Stand und Auswertung des Rundgangs', () => {
  const rated = (): TourState => {
    const base = freshTour();
    return {
      ...base, started: true, stars: 4, wish: 'Elfmeter',
      results: {
        ...base.results,
        feld: { outcome: 'done', seconds: 12.4, tries: 1, rating: 'top', note: 'Viel mehr Platz' },
        abwurf: { outcome: 'skipped', seconds: null, tries: 3, rating: 'gleich', note: '' },
      },
    };
  };

  it('beginnt mit der ersten Station und zählt bewertete Stationen', () => {
    expect(nextStepIndex(freshTour())).toBe(0);
    expect(nextStepIndex(rated())).toBe(2);
    expect(ratedCount(rated())).toBe(2);
  });

  it('verwirft beschädigte Daten und Stände eines alten Rundgangs', () => {
    expect(cleanTour(null)).toEqual(freshTour());
    expect(cleanTour({ release: 'alt', started: true })).toEqual(freshTour());
    const messy = cleanTour({ release: TOUR_RELEASE, started: true, stars: 9, wish: 7, results: { feld: { outcome: 'x', rating: 'top', tries: -2, seconds: 'nie', note: 'a'.repeat(900) } } });
    expect(messy.stars).toBeNull();
    expect(messy.wish).toBe('');
    expect(messy.results.feld.outcome).toBeNull();
    expect(messy.results.feld.rating).toBe('top');
    expect(messy.results.feld.tries).toBe(0);
    expect(messy.results.feld.note.length).toBe(300);
    expect(messy.results.tor.rating).toBeNull();
  });

  it('übersteht Speichern und Laden unverändert', () => {
    expect(cleanTour(JSON.parse(JSON.stringify(rated())))).toEqual(rated());
  });

  it('schreibt einen lesbaren Feedback-Text mit Version, Bewertungen, Zeiten und Wunsch', () => {
    const text = feedbackText(rated(), 'abc1234');
    expect(text).toContain('Version abc1234');
    expect(text).toContain('1. Das Spielfeld ist größer: 🤩 Viel besser');
    expect(text).toContain('Aufgabe geschafft in 12 s');
    expect(text).toContain('„Viel mehr Platz“');
    expect(text).toContain('Aufgabe übersprungen');
    expect(text).toContain('noch nicht bewertet');
    expect(text).toContain('Gesamt: ★★★★☆');
    expect(text).toContain('Das fehlt mir noch: Elfmeter');
  });

  it('hat für jede Station ein Vorher-Bild und mindestens eine Neuerung', () => {
    expect(TOUR_STEPS.length).toBe(4);
    TOUR_STEPS.forEach((step) => {
      expect(step.beforeImage).toMatch(/^\.\/tour\/vorher-(hoch|quer)\.jpg$/);
      expect(step.now.length).toBeGreaterThan(0);
    });
  });
});
