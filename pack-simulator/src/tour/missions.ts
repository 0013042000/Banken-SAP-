/**
 * Aufgaben des Rundgangs. Jede Aufgabe beobachtet das laufende Spiel (Bilder und Ereignisse) und meldet,
 * wie weit sie erfüllt ist. So muss man jede Neuerung wirklich selbst ausführen, statt nur darüber zu lesen.
 */
import {
  BOX_DEPTH, BOX_HALF, CENTER, NONE, Phase, PITCH_W, isKeeper, teamOf,
  type Frame, type SimEvent, type TeamId,
} from '../football/sim/index.ts';

export type MissionId = 'feld' | 'abwurf' | 'schuss' | 'tor';
export type MissionStatus = 'running' | 'done' | 'failed';

export interface MissionCheck {
  readonly label: string;
  readonly done: boolean;
}

/** Was sich eine Aufgabe über mehrere Bilder merkt. */
interface Memo {
  readonly seconds: number;
  /** Ladestärke (0–1) im vorigen Bild. */
  readonly lastCharge: number;
  readonly soft: boolean;
  readonly hard: boolean;
  readonly thrown: boolean;
  readonly received: boolean;
  readonly kept: number;
  readonly inBox: boolean;
  readonly scored: boolean;
  readonly restarted: boolean;
}

export interface MissionProgress {
  readonly status: MissionStatus;
  readonly checks: readonly MissionCheck[];
  /** Sekunden seit Beginn der Aufgabe (Spielzeit). */
  readonly seconds: number;
  readonly memo: Memo;
}

export interface MissionInput {
  readonly frame: Frame;
  readonly events: readonly SimEvent[];
  readonly myTeam: TeamId;
  /** Vergangene Spielzeit seit dem letzten Aufruf in Sekunden. */
  readonly dt: number;
}

export interface MissionText {
  readonly title: string;
  readonly task: string;
  /** Hinweis, falls es nicht klappt. */
  readonly retry: string;
}

/** Tippen: so wenig Ladung gilt als „nur getippt“. Voll: ab hier ist der Balken rot. */
export const SOFT_BELOW = 0.3;
export const HARD_FROM = 0.8;
/** So lange muss der Ball nach dem Abwurf in den eigenen Reihen bleiben. */
export const KEEP_SECONDS = 1.8;

export const MISSION_TEXT: Readonly<Record<MissionId, MissionText>> = {
  feld: {
    title: 'Großes Feld',
    task: 'Lauf mit dem Ball bis in den gegnerischen Strafraum.',
    retry: 'Ball verloren? Hol ihn dir mit „Wechsel“ zurück und lauf weiter.',
  },
  abwurf: {
    title: 'Abwurf vom Torwart',
    task: 'Dein Torwart wirft ab. Nimm den Ball an und behalte ihn.',
    retry: 'Der Ball ging verloren. Lauf dem Abwurf entgegen und dreh dann vom Gegner weg.',
  },
  schuss: {
    title: 'Schuss aufladen',
    task: 'Schieß einmal nur getippt und einmal voll aufgeladen.',
    retry: 'Für den festen Schuss die Taste halten, bis der Balken rot ist, dann loslassen.',
  },
  tor: {
    title: 'Tor und Wiederholung',
    task: 'Schieß ein Tor und schau dir Jubel und Wiederholung an.',
    retry: 'Lauf nah ans Tor und lade den Schuss voll auf.',
  },
};

const EMPTY: Memo = Object.freeze({
  seconds: 0, lastCharge: 0, soft: false, hard: false, thrown: false, received: false, kept: 0, inBox: false, scored: false, restarted: false,
});

const mineHasBall = (frame: Frame, myTeam: TeamId): boolean => frame.ball.owner !== NONE && teamOf(frame.ball.owner) === myTeam;
const theirsHasBall = (frame: Frame, myTeam: TeamId): boolean => frame.ball.owner !== NONE && teamOf(frame.ball.owner) !== myTeam;

/** Ball im gegnerischen Strafraum, aus Sicht der eigenen Mannschaft. */
const ballInTheirBox = (frame: Frame, myTeam: TeamId): boolean => {
  const { pos } = frame.ball;
  const depth = myTeam === 0 ? PITCH_W - pos.x : pos.x;
  return depth <= BOX_DEPTH && Math.abs(pos.y - CENTER.y) <= BOX_HALF;
};

const myShots = (input: MissionInput): number =>
  input.events.filter((event) => event.type === 'shot' && teamOf(event.player) === input.myTeam).length;

const CHECKS: Readonly<Record<MissionId, (memo: Memo) => readonly MissionCheck[]>> = {
  feld: (memo) => [{ label: 'Mit dem Ball im Strafraum', done: memo.inBox }],
  abwurf: (memo) => [
    { label: 'Torwart wirft ab', done: memo.thrown },
    { label: 'Ball angenommen', done: memo.received },
    { label: 'Ball behalten', done: memo.kept >= KEEP_SECONDS },
  ],
  schuss: (memo) => [
    { label: 'Nur getippt', done: memo.soft },
    { label: 'Voll aufgeladen', done: memo.hard },
  ],
  tor: (memo) => [
    { label: 'Tor geschossen', done: memo.scored },
    { label: 'Jubel und Wiederholung gesehen', done: memo.scored && memo.restarted },
  ],
};

const STEPS: Readonly<Record<MissionId, (memo: Memo, input: MissionInput) => Memo>> = {
  feld: (memo, { frame, myTeam }) => ({
    ...memo,
    inBox: memo.inBox || (frame.phase === Phase.Play && mineHasBall(frame, myTeam) && ballInTheirBox(frame, myTeam)),
  }),
  abwurf: (memo, { frame, events, myTeam, dt }) => {
    const thrown = memo.thrown
      || events.some((event) => event.type === 'pass' && teamOf(event.player) === myTeam && isKeeper(event.player));
    const fieldPlayerHasIt = mineHasBall(frame, myTeam) && !isKeeper(frame.ball.owner);
    const received = memo.received || (thrown && fieldPlayerHasIt);
    return { ...memo, thrown, received, kept: thrown && fieldPlayerHasIt ? memo.kept + dt : memo.kept };
  },
  schuss: (memo, input) => {
    const shots = myShots(input);
    const charge = input.frame.charge[input.myTeam] ?? 0;
    return {
      ...memo,
      soft: memo.soft || (shots > 0 && memo.lastCharge < SOFT_BELOW),
      hard: memo.hard || (shots > 0 && memo.lastCharge >= HARD_FROM),
      // Bewertet wird mit dem Wert des vorigen Bilds: Im Bild des Schusses selbst ist die Ladung schon wieder null.
      lastCharge: charge,
    };
  },
  tor: (memo, { frame, events, myTeam }) => {
    const scored = memo.scored || events.some((event) => event.type === 'goal' && event.team === myTeam && !event.own);
    return { ...memo, scored, restarted: memo.restarted || (scored && frame.phase !== Phase.Goal) };
  },
};

/** Gescheitert ist nur der Abwurf: wenn der Gegner den Ball erobert oder er ins Aus geht, bevor er sicher ist. */
const failed = (id: MissionId, memo: Memo, { frame, myTeam }: MissionInput): boolean =>
  id === 'abwurf' && memo.thrown && memo.kept < KEEP_SECONDS && (theirsHasBall(frame, myTeam) || frame.phase === Phase.Restart);

const progress = (id: MissionId, memo: Memo, status: MissionStatus): MissionProgress =>
  ({ status, checks: CHECKS[id](memo), seconds: memo.seconds, memo });

export const startMission = (id: MissionId): MissionProgress => progress(id, EMPTY, 'running');

export const advanceMission = (id: MissionId, previous: MissionProgress, input: MissionInput): MissionProgress => {
  if (previous.status !== 'running') return previous;
  const memo: Memo = { ...STEPS[id](previous.memo, input), seconds: previous.memo.seconds + input.dt };
  const checks = CHECKS[id](memo);
  if (checks.every((check) => check.done)) return progress(id, memo, 'done');
  return progress(id, memo, failed(id, memo, input) ? 'failed' : 'running');
};
