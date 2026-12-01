/**
 * Die zehn Spielerfiguren im Spiel. Jede Figur ist der gegliederte Avatar aus dem Walkout, hier mit Laufzyklus,
 * der sich aus der tatsächlich zurückgelegten Strecke ergibt, und kurzen Einzelbewegungen für Schuss, Grätsche,
 * Parade und Jubel. Es sind stilisierte Figuren, keine Nachbildungen echter Spieler.
 */
import { CircleGeometry, Group, Mesh, MeshBasicMaterial, type Texture } from 'three';
import { lookFor, numberFor, type Kit, type Look } from '../../data/looks';
import { PLAYER_BY_ID } from '../../data/players';
import { createAvatar, type Avatar } from '../../walkout/avatar';
import { celebrationPose, idlePose, locomotionPose, mix, type Pose } from '../../walkout/pose';
import { isKeeper, teamOf, type FramePlayer, type TeamId } from '../sim/index.ts';
import { dazedPose, divePose, diveReach, holdPose, kickPose, savePose, sadPose, tacklePose } from './poses';
import { HALF_H, HALF_W } from './stadium';

/** Die Figuren sind größer als maßstäblich, damit man sie auf dem Handy gut erkennt. */
export const FIGURE_SCALE = 3.1;
export const FIGURE_HEIGHT = 1.8 * FIGURE_SCALE;

export type Mood = 'play' | 'cheer' | 'sad';
export type Action = 'kick' | 'tackle' | 'save' | 'dive';

/** Punkt im Feld, auf den sich eine Bewegung richtet (z. B. der Ball beim Hechtsprung). */
export interface Target {
  readonly x: number;
  readonly y: number;
}

export interface FigureFrame {
  readonly player: FramePlayer;
  /** Torwart hat den Ball in den Händen. */
  readonly holding: boolean;
  readonly mood: Mood;
  /** Diese Figur hat das Tor geschossen und jubelt mit ihrer eigenen Pose. */
  readonly scorer: boolean;
  /** Ballposition im Feld: Die Figur schaut dem Ball nach. */
  readonly ball: Target;
}

export interface Figure {
  readonly root: Group;
  readonly update: (frame: FigureFrame, dt: number, time: number) => void;
  readonly act: (action: Action, power: number, target?: Target) => void;
  readonly dispose: () => void;
}

interface ActionState { kind: Action; at: number; power: number; side: number }

const HOME_KIT: Kit = { shirt: '#1f8fff', trim: '#ffffff', shorts: '#0d2a6e', socks: '#1f8fff' };
const AWAY_KIT: Kit = { shirt: '#ff3355', trim: '#ffffff', shorts: '#ffffff', socks: '#ff3355' };
const HOME_KEEPER: Kit = { shirt: '#b8ff3a', trim: '#10131c', shorts: '#10131c', socks: '#b8ff3a' };
const AWAY_KEEPER: Kit = { shirt: '#ffa52b', trim: '#10131c', shorts: '#10131c', socks: '#ffa52b' };
const SLOT_NUMBERS = ['1', '4', '7', '11', '9'] as const;

const NEUTRAL_LOOK: Look = {
  skin: '#e9bf9d', hair: 'kurz', hairColor: '#2b1d14', build: 'normal', height: 1, beard: false, headband: false, celebration: 'arme',
};

const ACTION_SECONDS: Readonly<Record<Action, number>> = { kick: 0.42, tackle: 0.55, save: 0.6, dive: 0.95 };
const DIVE_ROLL = 1.2;
const DIVE_SLIDE = 0.75;
const HEAD_TURN_MAX = 0.95;
const HEAD_EASE = 8;
/** Radiant Schrittphase je Feldeinheit: ein voller Zyklus sind zwei Schritte. */
const STRIDE = 0.92;
const TELEPORT = 6;
const FULL_SPEED = 19;
const WALK_BLEND_SPEED = 2.5;
const SPEED_EASE = 0.22;
const TURN_RATE = 14;
const FULL_TURN = Math.PI * 2;
const SHADOW_R = 4.4;

const kitFor = (team: TeamId, keeper: boolean, myTeam: TeamId): Kit => {
  const home = team === myTeam;
  if (keeper) return home ? HOME_KEEPER : AWAY_KEEPER;
  return home ? HOME_KIT : AWAY_KIT;
};

const shortestTurn = (from: number, to: number): number => {
  const delta = ((to - from + Math.PI) % FULL_TURN + FULL_TURN) % FULL_TURN - Math.PI;
  return delta;
};

const actionPose = (state: ActionState, u: number): Pose => {
  if (state.kind === 'kick') return kickPose(u, state.power);
  if (state.kind === 'tackle') return tacklePose(u);
  if (state.kind === 'dive') return divePose(u);
  return savePose(u);
};

export const createFigure = (index: number, cardId: string, myTeam: TeamId, shadowMap: Texture): Figure => {
  const card = PLAYER_BY_ID.get(cardId);
  const look = card ? lookFor(card) : NEUTRAL_LOOK;
  const keeper = isKeeper(index);
  const number = card && !keeper ? numberFor(card) : (SLOT_NUMBERS[index % SLOT_NUMBERS.length] ?? '9');
  const avatar: Avatar = createAvatar({ look, kit: kitFor(teamOf(index), keeper, myTeam), number: keeper ? '1' : number, keeper });

  const root = new Group();
  const turn = new Group();
  turn.scale.setScalar(FIGURE_SCALE);
  // Schräglage für den Hechtsprung: kippt die ganze Figur zur Seite, ohne die Laufrichtung zu ändern.
  const tilt = new Group();
  tilt.add(avatar.root);
  turn.add(tilt);
  root.add(turn);

  const shadowGeo = new CircleGeometry(SHADOW_R, 20);
  const shadowMat = new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, opacity: 0.8 });
  const shadow = new Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.06;
  root.add(shadow);

  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let phase = index * 1.7;
  let speed = 0;
  let yaw = teamOf(index) === 0 ? Math.PI / 2 : -Math.PI / 2;
  let action: ActionState | null = null;
  let moodSince = 0;
  let mood: Mood = 'play';
  let headYaw = 0;

  /** Kopfdrehung zum Ball, begrenzt auf das, was ein Hals hergibt. */
  const lookAtBall = (frame: FigureFrame, dt: number): number => {
    const { pos } = frame.player;
    const wanted = frame.mood === 'play' && !frame.player.dazed
      ? Math.max(-HEAD_TURN_MAX, Math.min(HEAD_TURN_MAX, shortestTurn(yaw, Math.atan2(frame.ball.x - pos.x, frame.ball.y - pos.y))))
      : 0;
    headYaw += (wanted - headYaw) * Math.min(1, dt * HEAD_EASE);
    return headYaw;
  };

  const basePose = (frame: FigureFrame, time: number): Pose => {
    if (frame.mood === 'cheer') return celebrationPose(frame.scorer ? look.celebration : 'einarm', time - moodSince, false);
    if (frame.mood === 'sad') return mix(idlePose(time), sadPose(time), Math.min(1, (time - moodSince) * 2.5));
    if (frame.player.dazed) return dazedPose(time);
    const run = locomotionPose(phase, Math.min(1, speed / FULL_SPEED));
    const moving = mix(idlePose(time + index), run, Math.min(1, speed / WALK_BLEND_SPEED));
    return frame.holding ? { ...moving, ...pickArms(holdPose(time)) } : moving;
  };

  return {
    root,
    update: (frame, dt, time): void => {
      const { pos, dir } = frame.player;
      const moved = Number.isNaN(lastX) ? 0 : Math.hypot(pos.x - lastX, pos.y - lastY);
      const step = moved > TELEPORT ? 0 : moved;
      lastX = pos.x; lastY = pos.y;
      phase += step * STRIDE;
      speed += ((dt > 0 ? step / dt : 0) - speed) * SPEED_EASE;
      if (frame.mood !== mood) { mood = frame.mood; moodSince = time; }

      root.position.set(pos.x - HALF_W, 0, pos.y - HALF_H);
      const target = Math.atan2(dir.x, dir.y);
      yaw += shortestTurn(yaw, target) * Math.min(1, dt * TURN_RATE);
      turn.rotation.y = yaw;

      const plain = basePose(frame, time);
      const base: Pose = { ...plain, headY: plain.headY + lookAtBall(frame, dt) };
      if (action && Number.isNaN(action.at)) action.at = time;
      const u = action ? (time - action.at) / ACTION_SECONDS[action.kind] : 1;
      if (!action || u >= 1) {
        action = null;
        tilt.rotation.z = 0;
        tilt.position.x = 0;
        avatar.apply(base);
        return;
      }
      const reach = action.kind === 'dive' ? diveReach(u) * action.side : 0;
      tilt.rotation.z = -reach * DIVE_ROLL;
      tilt.position.x = reach * DIVE_SLIDE;
      avatar.apply(mix(base, actionPose(action, u), Math.min(1, u * 8) * Math.min(1, (1 - u) * 5)));
    },
    act: (kind, power, target): void => {
      // Seite des Hechtsprungs: links oder rechts aus Sicht der Figur, je nachdem wo der Ball ist.
      const across = target ? (target.x - lastX) * Math.cos(yaw) - (target.y - lastY) * Math.sin(yaw) : 0;
      action = { kind, at: Number.NaN, power, side: across >= 0 ? 1 : -1 };
    },
    dispose: (): void => {
      avatar.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      root.removeFromParent();
    },
  };
};

/** Nur die Armwinkel einer Pose: Der Torwart läuft normal weiter, hält dabei aber den Ball. */
const pickArms = (p: Pose): Partial<Pose> => ({
  shLx: p.shLx, shRx: p.shRx, shLz: p.shLz, shRz: p.shRz, elL: p.elL, elR: p.elR,
});
