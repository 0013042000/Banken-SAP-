/** Menschliche Steuerung: Tasten, aktiver Spieler, Passziel. */
import { NONE } from './constants.ts';
import { IDLE, lunge, shotPower, type Action } from './actions.ts';
import { aiIntent, interceptPoint, laneOpen, moveTo, teamViews, type Intent } from './ai.ts';
import {
  ALL_PLAYERS, isKeeper, nearestFieldPlayer, setPair, teamOf, withBall,
  type MatchState, type Pair, type StepTools, type TeamId, type TeamInput,
} from './model.ts';
import * as T from './tuning.ts';
import { dist, dot, len, sub, unit, vec, type Vec } from './vec.ts';

const PASS_BIT = 1;
const SHOOT_BIT = 2;
const SWITCH_BIT = 4;

export type Inputs = readonly [TeamInput, TeamInput];

export const buttonsOf = (input: TeamInput): number =>
  (input.pass ? PASS_BIT : 0) | (input.shoot ? SHOOT_BIT : 0) | (input.switchOrTackle ? SWITCH_BIT : 0);

/** Tasten, die in diesem Schritt neu gedrückt wurden (steigende Flanke). */
export const pressedNow = (input: TeamInput, previous: number): number => buttonsOf(input) & ~previous;

/** Tasten, die in diesem Schritt losgelassen wurden (fallende Flanke). */
export const releasedNow = (input: TeamInput, previous: number): number => previous & ~buttonsOf(input);

/** Wird gerade die Schusstaste gehalten? */
export const holdsShoot = (input: TeamInput): boolean => input.shoot;

/**
 * Haltezeit der Schusstaste je Mannschaft: zählt nur, solange der gesteuerte Spieler den Ball hat.
 * Loslassen löst den Schuss aus (siehe humanAction); danach und bei Ballverlust beginnt sie wieder bei 0.
 */
export const nextCharge = (state: MatchState, inputs: Inputs, dt: number): Pair => [0, 1].map((team) => {
  const owner = state.ball.owner;
  const human = state.config.teams[team as TeamId].control === 'human';
  const owns = human && owner !== NONE && owner === state.controlled[team as TeamId] && !state.ball.held;
  return owns && holdsShoot(inputs[team as TeamId]) ? Math.min(T.CHARGE_FULL, state.charge[team as TeamId] + dt) : 0;
}) as unknown as Pair;

/** Sagt der Oberfläche, ob die dritte Taste gerade „Ball holen“ oder „Wechsel“ bedeutet. */
export const isNearestToBall = (positions: readonly Vec[], team: TeamId, ball: Vec, controlled: number): boolean =>
  nearestFieldPlayer(positions, team, ball) === controlled;

/**
 * Aktiver Spieler: bei Ballbesitz der Ballführende, bei einem Pass der Angespielte.
 * Die Wechseltaste holt beim Verteidigen den ballnächsten Spieler; ist der schon aktiv,
 * geht er mit einem Antritt auf den Ball.
 */
export const updateControl = (state: MatchState, team: TeamId, pressed: number, tools: StepTools): MatchState => {
  if (state.config.teams[team].control !== 'human') return state;
  const { ball } = state;
  const positions = state.players.map((p) => p.pos);
  const weOwn = ball.owner !== NONE && teamOf(ball.owner) === team;
  const wantsSwitch = Boolean(pressed & SWITCH_BIT) && !weOwn;
  const called = ball.passTo !== NONE && teamOf(ball.passTo) === team && !isKeeper(ball.passTo) && !wantsSwitch;
  const nearest = nearestFieldPlayer(positions, team, ball.pos);
  const previous = state.controlled[team];
  const valid = previous !== NONE && teamOf(previous) === team && !isKeeper(previous);
  // Ohne Ball springt die Steuerung von selbst zum deutlich näheren Mitspieler – wie man es von Fußballspielen kennt.
  const far = valid && nearest !== previous
    && dist(positions[previous], ball.pos) > dist(positions[nearest], ball.pos) + T.AUTO_SWITCH_MARGIN;
  const kept = valid && !(far && !weOwn) ? previous : nearest;
  const byPass = called ? ball.passTo : kept;
  const automatic = weOwn && !isKeeper(ball.owner) ? ball.owner : byPass;
  if (!wantsSwitch) return { ...state, controlled: setPair(state.controlled, team, automatic) };
  const switched = { ...state, controlled: setPair(state.controlled, team, nearest) };
  const passWasOurs = ball.passTo !== NONE && teamOf(ball.passTo) === team;
  const released = passWasOurs ? withBall(switched, { passTo: NONE }) : switched;
  return nearest === automatic ? lunge(released, nearest, tools) : released;
};

/** Mitspieler in Blickrichtung; ohne passenden Mitspieler geht der Ball in den freien Raum. */
const choosePass = (state: MatchState, player: number, aim: Vec, stickActive: boolean): Action => {
  const team = teamOf(player);
  const from = state.players[player].pos;
  const rated = ALL_PLAYERS.filter((i) => teamOf(i) === team && i !== player).map((mate) => {
    const to = state.players[mate].pos;
    const facing = dot(unit(sub(to, from), aim), aim);
    const blocked = laneOpen(state, from, to, team, T.LANE_WIDTH) ? 0 : T.BLOCK_PENALTY;
    const keeper = isKeeper(mate) ? T.KEEPER_PENALTY : 0;
    return { mate, facing, score: facing * T.AIM_WEIGHT - Math.abs(dist(from, to) - T.PASS_IDEAL) * T.DIST_WEIGHT - blocked - keeper };
  });
  const inView = rated.filter((r) => r.facing > T.AIM_MIN_COS);
  const pool = inView.length || stickActive ? inView : rated;
  if (!pool.length) return { kind: 'kick', dir: aim };
  const best = pool.reduce((a, b) => (b.score > a.score ? b : a), pool[0]);
  return { kind: 'pass', target: best.mate, lob: false };
};

/**
 * Mitspieler, zu dem ein Pass jetzt ginge (in Blickrichtung des Ballführenden), oder NONE.
 * Nur für die Anzeige: So sieht man vor dem Drücken, wer den Ball bekommt.
 */
export const passTargetOf = (state: MatchState, team: TeamId): number => {
  const player = state.controlled[team];
  const human = state.config.teams[team].control === 'human';
  if (!human || player === NONE || state.ball.owner !== player || state.ball.held) return NONE;
  const choice = choosePass(state, player, state.players[player].dir, false);
  return choice.kind === 'pass' ? choice.target : NONE;
};

const humanAction = (state: MatchState, player: number, aim: Vec, stickActive: boolean, pressed: number, released: number): Action => {
  // Geschossen wird beim Loslassen: Je länger gehalten, desto fester.
  const charge = state.charge[teamOf(player)];
  if (released & SHOOT_BIT && charge > 0) return { kind: 'shoot', aim, errorScale: 1, power: shotPower(charge) };
  return pressed & PASS_BIT ? choosePass(state, player, aim, stickActive) : IDLE;
};

/**
 * Wunsch des menschlich gesteuerten Spielers; ein angespielter Spieler läuft dem Ball von selbst entgegen.
 * Bei hohen Bällen gilt das auch gegen den Joystick: Wer dem Ball entgegenläuft, steht sonst unter der Flugbahn,
 * der Ball fliegt über ihn hinweg und rollt ins Aus. Sobald der Ball unten ist, steuert wieder der Mensch.
 */
const humanIntent = (state: MatchState, player: number, input: TeamInput, pressed: number, released: number): Intent => {
  const p = state.players[player];
  const stick = vec(input.moveX, input.moveY);
  const stickActive = len(stick) > T.STICK_DEAD;
  const aim = stickActive ? unit(stick, p.dir) : p.dir;
  const owns = state.ball.owner === player;
  const called = state.ball.owner === NONE && state.ball.passTo === player;
  const receiving = called && (!stickActive || state.ball.z > T.RECEIVE_ASSIST_Z);
  return {
    move: receiving ? moveTo(p.pos, interceptPoint(state, player).point) : stick,
    act: owns ? humanAction(state, player, aim, stickActive, pressed, released) : IDLE,
    think: NONE,
  };
};

/** Wünsche aller zehn Spieler: Menschen über ihre Eingabe, alle anderen über die KI. */
export const computeIntents = (state: MatchState, inputs: Inputs, pressed: Pair, released: Pair, tools: StepTools): readonly Intent[] => {
  const views = teamViews(state);
  return ALL_PLAYERS.map((i) => {
    const team = teamOf(i);
    return i === views[team].human
      ? humanIntent(state, i, inputs[team], pressed[team], released[team])
      : aiIntent(state, i, views[team], tools);
  });
};
