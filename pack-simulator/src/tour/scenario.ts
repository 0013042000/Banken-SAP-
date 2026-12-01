/**
 * Spielsituationen für die Aufgaben des Rundgangs. Im normalen Spiel müsste man auf manche Lage lange warten
 * (Torwart hat den Ball) oder sie nach jedem Ballverlust erst wieder erarbeiten. Hier wird sie direkt gestellt.
 */
import { CENTER, NONE, Phase, PITCH_W, TEAM_SIZE, vec, type MatchState, type TeamId, type Vec } from '../football/sim/index.ts';
import type { MissionId } from './missions.ts';

/** Aufstellung aus Sicht einer nach rechts spielenden Mannschaft: x als Anteil der Feldlänge, y als Abstand von der Mitte. */
type Spot = readonly [number, number];
interface Lineup {
  readonly mine: readonly Spot[];
  readonly theirs: readonly Spot[];
}

/** Abwurf: eigener Torwart am Ball, zwei Gegner in der eigenen Hälfte, aber mit Abstand zu den Mitspielern. */
const KEEPER: Lineup = {
  mine: [[0.03, 0], [0.17, -9], [0.26, -21], [0.26, 21], [0.44, 4]],
  theirs: [[0.97, 0], [0.56, 0], [0.36, -16], [0.36, 18], [0.25, 3]],
};
/** Mittelfeld: eigener Stürmer am Ball an der Mittellinie, der Weg zum Strafraum ist lang, aber nicht verstellt. */
const MIDFIELD: Lineup = {
  mine: [[0.03, 0], [0.3, -4], [0.46, -24], [0.46, 24], [0.5, 0]],
  theirs: [[0.97, 0], [0.82, 6], [0.66, -20], [0.66, 22], [0.62, -3]],
};
/** Angriff: eigener Stürmer am Ball vor dem Strafraum, nur noch ein Verteidiger und der Torwart vor ihm. */
const ATTACK: Lineup = {
  mine: [[0.03, 0], [0.4, 0], [0.64, -26], [0.64, 26], [0.72, 0]],
  theirs: [[0.97, 0], [0.8, 27], [0.6, -14], [0.6, 16], [0.56, 2]],
};

const FRONT_SLOT = 4;
/** Kurze Schonfrist am Start, damit man die Lage erst erfassen kann. */
const CALM_SECONDS = 1.2;

/** Die zweite Mannschaft spielt nach links: Für sie wird die Aufstellung an der Feldmitte gespiegelt. */
const place = (myTeam: TeamId, spot: Spot): Vec => {
  const along = spot[0] * PITCH_W;
  return myTeam === 0 ? vec(along, CENTER.y + spot[1]) : vec(PITCH_W - along, CENTER.y - spot[1]);
};

const arrange = (state: MatchState, myTeam: TeamId, lineup: Lineup): MatchState => {
  const forward = vec(myTeam === 0 ? 1 : -1, 0);
  const players = state.players.map((player, index) => {
    const mine = Math.floor(index / TEAM_SIZE) === myTeam;
    const spot = (mine ? lineup.mine : lineup.theirs)[index % TEAM_SIZE];
    if (!spot) return player;
    return { ...player, pos: place(myTeam, spot), vel: vec(0, 0), dir: mine ? forward : vec(-forward.x, 0), hold: 0, stun: 0, kickLock: 0 };
  });
  return { ...state, phase: Phase.Play, phaseTime: 0, players, charge: [0, 0], prevButtons: [0, 0] };
};

const giveBall = (state: MatchState, owner: number, held: boolean): MatchState => {
  const team = Math.floor(owner / TEAM_SIZE);
  const pos = state.players[owner]?.pos ?? state.ball.pos;
  return {
    ...state,
    ball: {
      ...state.ball, pos, vel: vec(0, 0), z: 0, vz: 0, owner, held, lastTeam: team, lastPlayer: owner, kicker: NONE,
      shot: false, judged: false, beaten: false, passTo: NONE, age: 0, protect: held ? 0 : CALM_SECONDS, crossY: NONE,
    },
  };
};

export const keeperHasBall = (state: MatchState, myTeam: TeamId): MatchState =>
  giveBall(arrange(state, myTeam, KEEPER), myTeam * TEAM_SIZE, true);

const strikerHasBall = (state: MatchState, myTeam: TeamId, lineup: Lineup): MatchState => {
  const striker = myTeam * TEAM_SIZE + FRONT_SLOT;
  const staged = giveBall(arrange(state, myTeam, lineup), striker, false);
  const controlled: readonly [number, number] = myTeam === 0 ? [striker, staged.controlled[1]] : [staged.controlled[0], striker];
  return { ...staged, controlled };
};

export const midfieldBall = (state: MatchState, myTeam: TeamId): MatchState => strikerHasBall(state, myTeam, MIDFIELD);
export const attackBall = (state: MatchState, myTeam: TeamId): MatchState => strikerHasBall(state, myTeam, ATTACK);

export interface Scene {
  /** Ausgangslage beim Start der Aufgabe; ohne Angabe beginnt sie mit einem normalen Anstoß. */
  readonly initial: ((state: MatchState) => MatchState) | null;
  /** Lage, die nach einem Ballverlust neu gestellt wird. */
  readonly restage: (state: MatchState) => MatchState;
}

/** Die erste Aufgabe beginnt mit echtem Anstoß (samt Kameraanflug), alle weiteren direkt in ihrer Situation. */
export const SCENES: Readonly<Record<MissionId, Scene>> = {
  feld: { initial: null, restage: (state) => midfieldBall(state, 0) },
  abwurf: { initial: (state) => keeperHasBall(state, 0), restage: (state) => keeperHasBall(state, 0) },
  schuss: { initial: (state) => attackBall(state, 0), restage: (state) => attackBall(state, 0) },
  tor: { initial: (state) => attackBall(state, 0), restage: (state) => attackBall(state, 0) },
};
