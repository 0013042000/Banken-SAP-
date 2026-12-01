import { describe, expect, it } from 'vitest';
import { makeConfig, makeTeam, MEDIUM, AVERAGE } from '../../football/__tests__/helpers.ts';
import { DT, NONE, Phase, PITCH_W, CENTER, TEAM_SIZE, createMatch, frameOf, step, teamOf, isKeeper, NEUTRAL_INPUT } from '../../football/sim/index.ts';
import type { Frame, MatchState, SimEvent, TeamId, TeamInput } from '../../football/sim/index.ts';
import { advanceMission, HARD_FROM, KEEP_SECONDS, MISSION_SECONDS, startMission, type MissionId, type MissionProgress } from '../missions.ts';
import { attackBall, keeperHasBall, midfieldBall, SCENES } from '../scenario.ts';
import { TOUR_STEPS } from '../steps.ts';
import { cleanTour, freshTour, nextStepIndex, playedCount, ratedCount, TOUR_RELEASE, type TourState } from '../storage.ts';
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

  it('stellt die Lage neu und beginnt von vorn, wenn der Gegner den Ball erobert oder er ins Aus geht', () => {
    const start = feed('abwurf', startMission('abwurf'), [[frame({ ball: ballAt(4, 40, 0) }), [thrown]]]);
    const lost = feed('abwurf', start, held(8, 40));
    expect(lost.status).toBe('running');
    expect(lost.checks.map((check) => check.done)).toEqual([false, false, false]);
    const flags = held(8, 40).reduce<boolean[]>((seen, [next, events], i) => {
      const before = i === 0 ? start : feed('abwurf', start, held(8, i));
      return [...seen, advanceMission('abwurf', before, { frame: next, events, myTeam: ME, dt: DT }).restage];
    }, []);
    expect(flags.filter(Boolean).length).toBe(1);
    const out = feed('abwurf', start, Array.from({ length: 40 }, () => [frame({ phase: Phase.Restart, ball: ballAt(30, 0, NONE) }), []] as const));
    expect(out.memo.thrown).toBe(false);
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

describe('Zeitfenster und Neustellen', () => {
  const idle = (count: number): (readonly [Frame, readonly SimEvent[]])[] =>
    Array.from({ length: count }, () => [frame({ ball: ballAt(CENTER.x, CENTER.y, 4) }), []] as const);
  const ticks = (sec: number): number => Math.round(sec / DT);

  it('endet nach dem Zeitfenster von selbst, auch wenn die Aufgabe nicht geschafft ist', () => {
    const almost = feed('feld', startMission('feld'), idle(ticks(MISSION_SECONDS) - 5));
    expect(almost.status).toBe('running');
    expect(almost.used).toBeGreaterThan(0.95);
    expect(feed('feld', almost, idle(10)).status).toBe('timeout');
  });

  it('zählt Anstoß-Countdown und Unterbrechungen nicht zum Zeitfenster', () => {
    const waiting = Array.from({ length: ticks(MISSION_SECONDS) + 60 }, () => [frame({ phase: Phase.Kickoff }), []] as const);
    const after = feed('feld', startMission('feld'), waiting);
    expect(after.status).toBe('running');
    expect(after.used).toBe(0);
  });

  it('lässt nach einem Tor Jubel und Wiederholung zu Ende laufen, auch wenn die Zeit dabei abläuft', () => {
    const late = feed('tor', startMission('tor'), idle(ticks(MISSION_SECONDS) - 5));
    const scored = feed('tor', late, [[frame({ phase: Phase.Goal }), [{ type: 'goal', team: 0, player: 4, own: false }]]]);
    const waiting = feed('tor', scored, idle(60));
    expect(waiting.status).toBe('done');
  });

  it('bittet nach kurzem Ballverlust genau einmal um eine neue Lage und behält Teilerfolge', () => {
    const shot: SimEvent = { type: 'shot', player: 4 };
    const tapped = feed('schuss', startMission('schuss'), [[frame({ ball: ballAt(90, 40, 4) }), []], [frame({ ball: ballAt(90, 40, NONE) }), [shot]]]);
    const theirs = Array.from({ length: ticks(1.5) }, () => [frame({ ball: ballAt(125, 40, 5, ) }), []] as const);
    let progress = tapped;
    let asked = 0;
    theirs.forEach(([next, events]) => {
      progress = advanceMission('schuss', progress, { frame: next, events, myTeam: ME, dt: DT });
      if (progress.restage) asked += 1;
    });
    expect(asked).toBe(1);
    expect(progress.checks.map((check) => check.done)).toEqual([true, false]);
  });

  it('stellt nichts neu, solange die eigene Mannschaft den Ball hat oder er frei ist', () => {
    let progress = startMission('feld');
    let asked = 0;
    [...idle(ticks(5)), ...Array.from({ length: ticks(5) }, () => [frame({ ball: ballAt(70, 40, NONE) }), []] as const)].forEach(([next, events]) => {
      progress = advanceMission('feld', progress, { frame: next, events, myTeam: ME, dt: DT });
      if (progress.restage) asked += 1;
    });
    expect(asked).toBe(0);
  });
});

describe('Gestellte Spielsituationen', () => {
  const base = createMatch(makeConfig({ seed: 5, durationSec: 120, teams: [makeTeam('A', AVERAGE, 'human'), makeTeam('B', AVERAGE, 'ai', MEDIUM)] }));

  it('gibt dem eigenen Stürmer den Ball an der Mittellinie bzw. vor dem Strafraum und macht ihn zum gesteuerten Spieler', () => {
    const mid = midfieldBall(base, 0);
    const attack = attackBall(base, 0);
    [mid, attack].forEach((state) => {
      expect(state.phase).toBe(Phase.Play);
      expect(state.ball.owner).toBe(4);
      expect(state.ball.held).toBe(false);
      expect(state.controlled[0]).toBe(4);
      expect(state.ball.protect).toBeGreaterThan(0);
    });
    expect(mid.players[4]?.pos.x).toBeCloseTo(PITCH_W * 0.5);
    expect(attack.players[4]?.pos.x).toBeGreaterThan(PITCH_W * 0.6);
    expect(attack.players[4]?.pos.x).toBeLessThan(PITCH_W - 18);
  });

  it('behält beim Neustellen Spielstand, Uhr und Zufallsfolge', () => {
    const later = { ...base, score: [2, 1] as const, timeLeft: 77, tick: 900 };
    const staged = attackBall(later, 0);
    expect(staged.score).toEqual([2, 1]);
    expect(staged.timeLeft).toBe(77);
    expect(staged.tick).toBe(900);
    expect(staged.rng).toBe(later.rng);
  });

  it('läuft nach dem Stellen ohne Fehler weiter und lässt den Stürmer in zwei Sekunden Richtung Tor laufen', () => {
    let state = attackBall(base, 0);
    const startX = state.players[4]?.pos.x ?? 0;
    for (let i = 0; i < 120; i += 1) state = step(state, [{ ...NEUTRAL_INPUT, moveX: 1 }, null]);
    expect(state.players.every((player) => Number.isFinite(player.pos.x) && Number.isFinite(player.pos.y))).toBe(true);
    expect((state.players[state.controlled[0]]?.pos.x ?? 0)).toBeGreaterThan(startX + 15);
  });

  it('hat für jede Aufgabe eine Lage zum Neustellen; nur die erste beginnt mit echtem Anstoß', () => {
    expect(SCENES.feld.initial).toBeNull();
    (['abwurf', 'schuss', 'tor'] as const).forEach((id) => expect(SCENES[id].initial).not.toBeNull());
    (['feld', 'abwurf', 'schuss', 'tor'] as const).forEach((id) => expect(SCENES[id].restage(base).phase).toBe(Phase.Play));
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
  const played = (): TourState => {
    const base = freshTour();
    return {
      ...base, started: true, stars: 4, wish: 'Elfmeter',
      results: {
        ...base.results,
        feld: { outcome: 'done', seconds: 12.4, tries: 1, rating: 'top', note: '' },
        abwurf: { outcome: 'timeout', seconds: null, tries: 1, rating: 'gleich', note: '' },
        schuss: { outcome: 'skipped', seconds: null, tries: 1, rating: null, note: '' },
      },
    };
  };

  it('macht bei der ersten noch nicht gespielten Station weiter', () => {
    expect(nextStepIndex(freshTour())).toBe(0);
    expect(nextStepIndex(played())).toBe(3);
    expect(playedCount(played())).toBe(3);
    expect(ratedCount(played())).toBe(2);
  });

  it('verwirft beschädigte Daten und Stände eines alten Rundgangs', () => {
    expect(cleanTour(null)).toEqual(freshTour());
    expect(cleanTour({ release: 'r3-stadion', started: true, finished: true })).toEqual(freshTour());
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
    expect(cleanTour(JSON.parse(JSON.stringify(played())))).toEqual(played());
  });

  it('schreibt einen lesbaren Feedback-Text mit Version, Bewertungen, Ausgang jeder Aufgabe und Wunsch', () => {
    const text = feedbackText(played(), 'abc1234');
    expect(text).toContain('Version abc1234');
    expect(text).toContain('1. Das Spielfeld ist größer: 🤩 Viel besser');
    expect(text).toContain('Aufgabe geschafft in 12 s');
    expect(text).toContain('2. Platz nach dem Torwart-Abwurf: 😐 Kein Unterschied');
    expect(text).toContain('Ausprobiert, Aufgabe in der Zeit nicht geschafft');
    expect(text).toContain('Aufgabe übersprungen');
    expect(text).toContain('noch nicht bewertet');
    expect(text).toContain('Aufgabe nicht gespielt');
    expect(text).toContain('Gesamt: ★★★★☆');
    expect(text).toContain('Das fehlt mir noch: Elfmeter');
  });

  it('hat für jede Station ein Vorher-Bild, ein Kurzwort für die Schrittleiste und höchstens drei kurze Neuerungen', () => {
    expect(TOUR_STEPS.length).toBe(4);
    TOUR_STEPS.forEach((step) => {
      expect(step.beforeImage).toMatch(/^\.\/tour\/vorher-(hoch|quer)\.jpg$/);
      expect(step.short.length).toBeLessThanOrEqual(8);
      expect(step.now.length).toBeGreaterThan(0);
      expect(step.now.length).toBeLessThanOrEqual(3);
      step.now.forEach((line) => expect(line.length).toBeLessThanOrEqual(40));
    });
  });
});
