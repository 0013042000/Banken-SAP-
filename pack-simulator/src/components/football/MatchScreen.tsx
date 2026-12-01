import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { createMatchAudio, type MatchAudio } from '../../football/audio';
import { loadGraphics, saveGraphics, type Graphics } from '../../football/graphics';
import { HOLD_LABEL, loadHold, saveHold, type Hold, type Turn } from '../../football/hold';
import { goalText, hudOf, sameHud, type Hud } from '../../football/hud';
import { createInput } from '../../football/input';
import { testSpeed, type MatchDriver } from '../../football/match';
import { createRadar } from '../../football/radar';
import { createRenderer, type PlayerLook, type Renderer, type RenderView } from '../../football/render';
import { useTurn } from '../../football/useTurn';
import { basisFor, cameraModeFor, orientInput, type CameraMode } from '../../football/view';
import { lookFor } from '../../data/looks';
import { PLAYER_BY_ID } from '../../data/players';
import { CENTER, NONE, Phase, PITCH_W, TICKS_PER_SECOND, type Frame, type SimEvent, type TeamInput } from '../../football/sim/index.ts';
import { advanceMission, MISSION_TEXT, startMission, type MissionId, type MissionProgress } from '../../tour/missions';
import { markWebglFailed } from '../../walkout/support';
import { Modal } from '../Modal';

interface Props {
  readonly driver: MatchDriver;
  readonly muted: boolean;
  /** Online läuft das Spiel im Menü weiter; gegen den Computer hält die Pause die Uhr an. */
  readonly online: boolean;
  /** Hinweis über dem Feld, z. B. „Verbindung wird wiederhergestellt …“. */
  readonly notice: string | null;
  /** Kleiner Verbindungsstatus in der Kopfzeile (nur online). */
  readonly statusLabel: string | null;
  readonly onEnded: () => void;
  readonly onQuit: () => void;
  /** Aufgabe aus dem Rundgang: wird über dem Feld angezeigt und am laufenden Spiel geprüft. */
  readonly mission?: MissionId | null;
  /** Kurze Zeile über der Aufgabe, z. B. „Schritt 2 von 5“. */
  readonly missionTag?: string;
  /** Wird kurz nach Erfolg oder Ablauf der Zeit von selbst aufgerufen – der Rundgang läuft ohne Tippen weiter. */
  readonly onMission?: (outcome: MissionOutcome) => void;
  /** Ball verloren: Die Aufgabe bittet darum, ihre Spielsituation neu zu stellen. */
  readonly onRestage?: () => void;
}

/** Ausgang einer Aufgabe: geschafft (mit Spielsekunden), Zeit abgelaufen oder übersprungen. */
export type MissionOutcome =
  | { readonly kind: 'done'; readonly seconds: number }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'skip' };

/** Ein Bild der letzten Sekunden samt seiner Ereignisse, für die Wiederholung nach einem Tor. */
interface Taped {
  readonly frame: Frame;
  readonly events: readonly SimEvent[];
}

interface Replay {
  readonly tape: readonly Taped[];
  readonly startedMs: number;
  shown: number;
}

interface LockedStyles {
  readonly overflow: string;
  readonly overscroll: string;
}

const ENDED_DELAY_MS = 2600;
const PERCENT = 100;
/** Wiederholung: die letzten Sekunden vor dem Tor, in halber Geschwindigkeit, erst nach kurzem Jubel. */
const TAPE_SECONDS = 3.6;
const REPLAY_RATE = 0.5;
const REPLAY_AFTER_MS = 1100;
const MS = 1000;
const CROWD_EVERY = 8;
/** So lange steht „Geschafft!“ bzw. „Zeit um“, bevor es von selbst weitergeht. */
const MISSION_RESULT_MS = 2000;

/** Stimmung: je näher der Ball an einem der Tore, desto lauter das Publikum. */
const excitement = (frame: Frame): number => {
  if (frame.phase === Phase.Goal) return 1;
  const fromGoal = Math.min(frame.ball.pos.x, PITCH_W - frame.ball.pos.x);
  const narrow = 1 - Math.min(1, Math.abs(frame.ball.pos.y - CENTER.y) / CENTER.y);
  return Math.max(0, 1 - fromGoal / CENTER.x) * (0.5 + 0.5 * narrow);
};

const sameChecks = (a: MissionProgress, b: MissionProgress): boolean =>
  a.status === b.status && a.checks.every((check, i) => check.done === b.checks[i]?.done);
const HOLDS: readonly Hold[] = ['quer', 'quer-andersrum', 'hochkant'];
/** So lange steht der Hinweis „Handy quer halten“ zu Spielbeginn. */
const TURN_HINT_MS = 4500;
const GRAPHICS: readonly { readonly value: Graphics; readonly label: string }[] = [
  { value: '3d', label: '3D-Stadion' },
  { value: '2d', label: 'Einfach' },
];

/**
 * Sperrt Scrollen und Gummiband-Effekt der Seite, solange das Spiel läuft, und stellt danach alles wieder her.
 * Gesperrt wird bewusst am Wurzelelement und nicht am body: Der Pause-Dialog (Modal) merkt sich body.style.overflow
 * selbst und würde beim gemeinsamen Schließen sonst einen veralteten Wert zurückschreiben.
 */
const lockPageScroll = (): (() => void) => {
  const root = document.documentElement;
  const before: LockedStyles = { overflow: root.style.overflow, overscroll: root.style.overscrollBehavior };
  root.style.setProperty('overflow', 'hidden');
  root.style.setProperty('overscroll-behavior', 'none');
  const blockZoom = (event: Event): void => event.preventDefault();
  document.addEventListener('gesturestart', blockZoom);
  return (): void => {
    root.style.setProperty('overflow', before.overflow);
    root.style.setProperty('overscroll-behavior', before.overscroll);
    document.removeEventListener('gesturestart', blockZoom);
  };
};

/** Das eigentliche Spiel: Feld, Anzeige, Touch-Steuerung, Pause. Füllt den ganzen Bildschirm. */
const NEUTRAL_LOOK: PlayerLook = { skin: '#e9bf9d', hair: '#2b1d14', bald: false };
/** Haut- und Haarfarbe des stilisierten Avatars zu einer Karte. */
const lookOfCard = (cardId: string): PlayerLook => {
  const card = PLAYER_BY_ID.get(cardId);
  if (!card) return NEUTRAL_LOOK;
  const look = lookFor(card);
  return { skin: look.skin, hair: look.hairColor, bald: look.hair === 'glatze' };
};

export const MatchScreen = ({
  driver, muted, online, notice, statusLabel, onEnded, onQuit, mission = null, missionTag, onMission, onRestage,
}: Props): ReactElement => {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const radarRef = useRef<HTMLCanvasElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const tagNameRef = useRef<HTMLSpanElement>(null);
  const tagPowerRef = useRef<HTMLSpanElement>(null);
  const tagFillRef = useRef<HTMLElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const passRef = useRef<HTMLButtonElement>(null);
  const shootRef = useRef<HTMLButtonElement>(null);
  const swapRef = useRef<HTMLButtonElement>(null);
  const audioRef = useRef<MatchAudio | null>(null);
  const pausedRef = useRef(false);
  const endedRef = useRef(onEnded);
  const mutedRef = useRef(muted);

  const [hud, setHud] = useState<Hud | null>(null);
  const [paused, setPausedState] = useState(false);
  const [graphics, setGraphicsState] = useState<Graphics>(loadGraphics);
  const [loading, setLoading] = useState(true);
  const [replaying, setReplaying] = useState(false);
  const [hold, setHoldState] = useState<Hold>(loadHold);
  const turn = useTurn(hold);
  const turnRef = useRef<Turn>(turn);
  const [turnHint, setTurnHint] = useState(true);
  useEffect(() => { turnRef.current = turn; }, [turn]);
  useEffect(() => {
    const timer = setTimeout(() => setTurnHint(false), TURN_HINT_MS);
    return (): void => clearTimeout(timer);
  }, []);
  const chooseHold = (next: Hold): void => {
    saveHold(next);
    setHoldState(next);
  };
  const [task, setTask] = useState<MissionProgress | null>(() => (mission ? startMission(mission) : null));
  const skipReplayRef = useRef(false);
  const timeBarRef = useRef<HTMLElement>(null);
  const missionRef = useRef(onMission);
  const restageRef = useRef(onRestage);
  useEffect(() => {
    missionRef.current = onMission;
    restageRef.current = onRestage;
  }, [onMission, onRestage]);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen] = useState(() => document.fullscreenEnabled);

  useEffect(() => { endedRef.current = onEnded; }, [onEnded]);
  useEffect(() => {
    mutedRef.current = muted;
    audioRef.current?.setMuted(muted);
  }, [muted]);

  const setPaused = useCallback((next: boolean): void => {
    pausedRef.current = next;
    driver.setPaused(next && !online);
    setPausedState(next);
  }, [driver, online]);

  useEffect(() => lockPageScroll(), []);

  useEffect(() => {
    const audio = createMatchAudio(mutedRef.current);
    audioRef.current = audio;
    audio.unlock();
    return (): void => {
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onFullscreen = (): void => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onFullscreen);
    return (): void => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

  const chooseGraphics = (next: Graphics): void => {
    if (next === graphics) return;
    saveGraphics(next);
    setLoading(true);
    setGraphicsState(next);
  };

  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    const tag = tagRef.current;
    const parts = {
      stickZone: zoneRef.current, stickBase: baseRef.current, stickKnob: knobRef.current,
      pass: passRef.current, shoot: shootRef.current, swap: swapRef.current,
    };
    const { stickZone, stickBase, stickKnob, pass, shoot, swap } = parts;
    if (!root || !stage || !tag || !stickZone || !stickBase || !stickKnob || !pass || !shoot || !swap) return undefined;

    const { meta } = driver;
    const flip = meta.myTeam === 1;
    const specs = [...meta.teams[0].players, ...meta.teams[1].players];
    const names = specs.map((p) => p.name);
    const looks = specs.map((spec) => lookOfCard(spec.id));
    // Jede Darstellung bekommt eine eigene Zeichenfläche: Ein Canvas kann nicht von 3D auf 2D wechseln.
    const canvas = document.createElement('canvas');
    canvas.className = 'fb-canvas';
    canvas.setAttribute('aria-label', 'Spielfeld');
    stage.append(canvas);
    const radar = radarRef.current ? createRadar(radarRef.current) : null;

    let renderer: Renderer | null = null;
    let mode: CameraMode = 'side';
    let disposed = false;
    let lastGoal: string | null = null;
    let shown: Hud | null = null;
    let endTimer: ReturnType<typeof setTimeout> | null = null;
    let raf = 0;
    let taggedPlayer = NONE;

    const input = createInput({ stickZone, stickBase, stickKnob, pass, shoot, swap }, () => {
      audioRef.current?.unlock();
      setPaused(!pausedRef.current);
    }, () => !pausedRef.current, () => turnRef.current);
    const sample = (): TeamInput => orientInput(input.sample(), basisFor({ mode, flip }));
    const resize = (): void => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      // Die Draufsicht zeigt das Feld immer quer; nur die räumliche Darstellung dreht die Kamera hinter die Mannschaft.
      mode = graphics === '3d' ? cameraModeFor(width, height) : 'side';
      root.dataset.view = mode;
      renderer?.resize(width, height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);

    const onEvent = (event: SimEvent): void => {
      audioRef.current?.play(event);
      renderer?.onEvent(event);
      if (event.type === 'goal') lastGoal = goalText(event, meta);
    };

    /** Name und Schusskraft folgen dem gesteuerten Spieler (nur räumliche Darstellung). */
    const placeTag = (frame: Frame): void => {
      const at = renderer?.anchor() ?? null;
      tag.hidden = at === null;
      if (!at) return;
      tag.style.setProperty('transform', `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) translate(-50%, -100%)`);
      const player = frame.controlled[meta.myTeam];
      if (player !== taggedPlayer && tagNameRef.current) {
        taggedPlayer = player;
        tagNameRef.current.textContent = names[player] ?? '';
      }
      const level = frame.charge[meta.myTeam] ?? 0;
      tagPowerRef.current?.classList.toggle('is-on', level > 0);
      tagFillRef.current?.style.setProperty('width', `${Math.round(level * PERCENT)}%`);
    };

    const speed = testSpeed();
    let tape: Taped[] = [];
    let replay: Replay | null = null;
    let replayDueMs: number | null = null;
    let progress: MissionProgress | null = mission ? startMission(mission) : null;
    let lastTick: number | null = null;
    let frameCount = 0;
    let missionTimer: ReturnType<typeof setTimeout> | null = null;

    /** Zeichnet die Aufnahme der letzten Sekunden noch einmal ab, langsamer und aus anderer Kamera. */
    const showReplay = (running: Replay, now: number, view: RenderView): void => {
      const first = running.tape[0];
      const active = renderer;
      if (!first || !active) return;
      const wantedTick = first.frame.tick + ((now - running.startedMs) / MS) * TICKS_PER_SECOND * REPLAY_RATE * speed;
      const upTo = running.tape.findIndex((entry) => entry.frame.tick >= wantedTick);
      const index = upTo < 0 ? running.tape.length - 1 : upTo;
      running.tape.slice(running.shown, index + 1).forEach((entry) => entry.events.forEach((event) => active.onEvent(event)));
      running.shown = index + 1;
      const entry = running.tape[index] ?? first;
      active.draw(entry.frame, { ...view, replay: true });
      radar?.draw(entry.frame, basisFor({ mode, flip }), meta.myTeam);
      tag.hidden = true;
      if (upTo >= 0 && !skipReplayRef.current) return;
      replay = null;
      skipReplayRef.current = false;
      setReplaying(false);
      driver.setPaused(pausedRef.current && !online);
    };

    /** Nach einem Tor startet die Wiederholung, sobald der erste Jubel durch ist. Online läuft das Spiel weiter. */
    const maybeReplay = (frame: Frame, events: readonly SimEvent[], now: number): void => {
      if (online) return;
      if (events.some((event) => event.type === 'goal')) replayDueMs = now + REPLAY_AFTER_MS / speed;
      if (replayDueMs === null || now < replayDueMs) return;
      replayDueMs = null;
      if (frame.phase !== Phase.Goal || tape.length < 2) return;
      replay = { tape, startedMs: now, shown: 0 };
      tape = [];
      skipReplayRef.current = false;
      setReplaying(true);
      (globalThis as Record<string, unknown>).__sawReplay = true;
      driver.setPaused(true);
    };

    /** Prüft die Aufgabe des Rundgangs am laufenden Spiel; bei Erfolg oder Fehlschlag hält das Spiel an. */
    const checkMission = (frame: Frame, events: readonly SimEvent[]): void => {
      if (!mission || !progress || progress.status !== 'running') return;
      const dt = lastTick === null ? 0 : Math.max(0, frame.tick - lastTick) / TICKS_PER_SECOND;
      const next = advanceMission(mission, progress, { frame, events, myTeam: meta.myTeam, dt });
      const changed = !sameChecks(progress, next);
      progress = next;
      if (changed) setTask(next);
      timeBarRef.current?.style.setProperty('width', `${Math.round((1 - next.used) * PERCENT)}%`);
      if (next.restage) restageRef.current?.();
      if (next.status === 'running') return;
      // Erfolg oder Zeit um: kurz anzeigen, dann läuft der Rundgang von selbst weiter.
      driver.setPaused(true);
      const outcome: MissionOutcome = next.status === 'done' ? { kind: 'done', seconds: next.seconds } : { kind: 'timeout' };
      missionTimer = setTimeout(() => missionRef.current?.(outcome), MISSION_RESULT_MS / speed);
    };

    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop);
      if (!renderer) return;
      const view: RenderView = { flip, myTeam: meta.myTeam, names, looks, camera: mode };
      if (replay) { showReplay(replay, now, view); return; }
      const frame = driver.advance(now, sample);
      const events = driver.drainEvents();
      events.forEach(onEvent);
      tape = [...tape.filter((entry) => entry.frame.tick > frame.tick - TAPE_SECONDS * TICKS_PER_SECOND), { frame, events }];
      checkMission(frame, events);
      lastTick = frame.tick;
      maybeReplay(frame, events, now);
      frameCount += 1;
      if (frameCount % CROWD_EVERY === 0) audioRef.current?.crowd(excitement(frame));
      renderer.draw(frame, view);
      placeTag(frame);
      radar?.draw(frame, basisFor({ mode, flip }), meta.myTeam);
      const next = hudOf(frame, meta, lastGoal);
      if (!shown || !sameHud(shown, next)) {
        shown = next;
        setHud(next);
      }
      if (frame.phase === Phase.Ended && endTimer === null) {
        endTimer = setTimeout(() => endedRef.current(), ENDED_DELAY_MS);
      }
    };

    const start = (ready: Renderer): void => {
      if (disposed) { ready.dispose(); return; }
      renderer = ready;
      resize();
      setLoading(false);
      raf = requestAnimationFrame(loop);
    };
    /** Räumliche Darstellung nicht möglich (kein WebGL, Paket nicht ladbar, Kontext verloren): Draufsicht nehmen. */
    const fallBack = (): void => {
      if (disposed) return;
      markWebglFailed();
      setGraphicsState('2d');
    };

    if (graphics === '3d') {
      import('../../football/render3d/scene')
        .then((scene) => start(scene.createRenderer3d(canvas, { cardIds: specs.map((p) => p.id), myTeam: meta.myTeam, onLost: fallBack })))
        .catch(fallBack);
    } else {
      start(createRenderer(canvas));
    }

    return (): void => {
      disposed = true;
      cancelAnimationFrame(raf);
      if (endTimer !== null) clearTimeout(endTimer);
      if (missionTimer !== null) clearTimeout(missionTimer);
      observer.disconnect();
      input.dispose();
      renderer?.dispose();
      canvas.remove();
    };
  }, [driver, graphics, mission, online, setPaused]);

  const toggleFullscreen = async (): Promise<void> => {
    audioRef.current?.unlock();
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await rootRef.current?.requestFullscreen();
    } catch {
      // Vollbild abgelehnt oder nicht unterstützt: Das Spiel läuft normal weiter.
    }
  };

  const { meta } = driver;
  const mine = meta.teams[meta.myTeam];
  const theirs = meta.teams[meta.myTeam ? 0 : 1];

  return (
    <div className="fb-match" ref={rootRef} data-gfx={graphics} data-turn={turn} data-ball={hud?.ball} data-phase={hud?.phase} data-charge={hud?.charge ?? 0} onPointerDown={() => audioRef.current?.unlock()}>
      <div className="fb-stage" ref={stageRef} />

      <header className="fb-top">
        <div className="fb-board" aria-live="polite">
          <span className="fb-side fb-team-mine"><span className="fb-team">{mine.name}</span></span>
          <span className="fb-goals" data-testid="fb-score">{hud?.mine ?? 0} : {hud?.theirs ?? 0}</span>
          <span className="fb-side fb-team-theirs"><span className="fb-team">{theirs.name}</span></span>
          <span className="fb-clock" data-testid="fb-clock">{hud?.clock ?? ''}</span>
        </div>
        <div className="fb-tools">
          {statusLabel && <span className="fb-conn">{statusLabel}</span>}
          {canFullscreen && (
            <button type="button" className="fb-hud-btn" onClick={() => { void toggleFullscreen(); }} aria-label={fullscreen ? 'Vollbild verlassen' : 'Vollbild'}>
              {fullscreen ? '🗗' : '⛶'}
            </button>
          )}
          {/* pointerup zusätzlich zu click: Direkt nach einer Wischbewegung unterdrücken Browser den Klick eines Tipps. */}
          <button type="button" className="fb-hud-btn" onClick={() => setPaused(true)} onPointerUp={() => setPaused(true)} aria-label="Pause">⏸</button>
        </div>
      </header>

      <canvas className="fb-radar" ref={radarRef} aria-hidden="true" />
      <div className="fb-tag" ref={tagRef} hidden>
        <span className="fb-tag-name" ref={tagNameRef} />
        <span className="fb-tag-power" ref={tagPowerRef}><i ref={tagFillRef} /></span>
      </div>
      {hud?.banner && !replaying && (
        <div className="fb-banner" data-testid="fb-banner">
          <strong>{hud.banner}</strong>
          {hud.detail && <span>{hud.detail}</span>}
        </div>
      )}
      {notice && <div className="fb-notice-box" role="status">{notice}</div>}

      <div className="fb-controls">
        <div className="fb-stick-zone" ref={zoneRef}>
          <div className="fb-stick-base" ref={baseRef}><div className="fb-stick-knob" ref={knobRef} /></div>
        </div>
        <div className="fb-buttons">
          <button type="button" tabIndex={-1} className="fb-action fb-action-swap" ref={swapRef}>{hud?.swapLabel ?? 'Wechsel'}</button>
          <button type="button" tabIndex={-1} className="fb-action fb-action-pass" ref={passRef}>Pass</button>
          <button type="button" tabIndex={-1} className="fb-action fb-action-shoot" ref={shootRef}>Schuss<small className="fb-action-hint">halten</small></button>
        </div>
      </div>

      {mission && task && (
        <div className="fb-mission" data-testid="fb-mission" data-status={task.status}>
          {missionTag && <span className="fb-mission-tag">{missionTag}</span>}
          <strong>{MISSION_TEXT[mission].task}</strong>
          <ul>
            {task.checks.map((check) => (
              <li key={check.label} className={check.done ? 'is-done' : ''}>{check.done ? '✔' : '○'} {check.label}</li>
            ))}
          </ul>
          <span className="fb-mission-time" aria-hidden="true"><i ref={timeBarRef} /></span>
        </div>
      )}
      {replaying && (
        <button type="button" className="fb-replay" data-testid="fb-replay" onClick={() => { skipReplayRef.current = true; }}>
          <span className="fb-replay-badge">● Wiederholung</span>
          <span className="fb-replay-skip">Tippen zum Überspringen</span>
        </button>
      )}
      {mission && task && task.status !== 'running' && !replaying && (
        <div className="fb-mission-end" data-testid="fb-mission-end" data-status={task.status} role="status">
          <span className="fb-mission-mark" aria-hidden="true">{task.status === 'done' ? '✔' : '⏱'}</span>
          <strong>{task.status === 'done' ? 'Geschafft!' : 'Zeit um'}</strong>
          <p>{task.status === 'done' ? MISSION_TEXT[mission].title : 'Macht nichts. Du hast gesehen, wie es jetzt ist.'}</p>
          <span className="fb-mission-next">Gleich geht es weiter …</span>
        </div>
      )}

      {turn !== 0 && turnHint && !loading && (
        <div className="fb-turn-hint" role="note" data-testid="fb-turn-hint">📱 Handy quer halten</div>
      )}
      {loading && <div className="fb-loading" role="status">Stadion wird aufgebaut …</div>}

      {paused && (
        <Modal title={online ? 'Spielmenü' : 'Pause'} onClose={() => setPaused(false)}>
          <p className="modal-text">
            {online ? 'Online läuft das Spiel weiter, während dieses Menü offen ist.' : 'Das Spiel ist angehalten.'}
          </p>
          <p className="fb-keys">Schuss: kurz tippen = schwach, halten = fester (Balken über dem Spieler), Schuss beim Loslassen.</p>
          <p className="fb-keys">Tastatur: WASD/Pfeile laufen · J oder Leertaste Pass · K Schuss halten · L Wechsel/Ball holen · P Pause</p>
          <div className="fb-row" role="group" aria-label="Handy halten">
            <span className="fb-sub">Handy</span>
            {HOLDS.map((value) => (
              <button key={value} type="button" className={`btn btn-chip${hold === value ? ' active' : ''}`} aria-pressed={hold === value} onClick={() => chooseHold(value)}>{HOLD_LABEL[value]}</button>
            ))}
          </div>
          <div className="fb-row" role="group" aria-label="Grafik">
            <span className="fb-sub">Grafik</span>
            {GRAPHICS.map(({ value, label }) => (
              <button key={value} type="button" className={`btn btn-chip${graphics === value ? ' active' : ''}`} aria-pressed={graphics === value} onClick={() => chooseGraphics(value)}>{label}</button>
            ))}
          </div>
          <p className="fb-keys">Ruckelt das Spiel, hilft „Einfach“: die Draufsicht ohne Stadion.</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => setPaused(false)}>Weiter</button>
            {mission && <button type="button" className="btn btn-secondary" onClick={() => onMission?.({ kind: 'skip' })}>Aufgabe überspringen</button>}
            <button type="button" className="btn btn-danger" onClick={onQuit}>{mission ? 'Rundgang verlassen' : 'Spiel beenden'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
};
