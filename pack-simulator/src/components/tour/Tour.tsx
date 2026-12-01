import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import '../../football/football.css';
import { loadHold, turnFor, type Turn } from '../../football/hold';
import { bestFive, opponentName, pickOpponents, QUICK_SQUAD, selectedPlayers, toTeam } from '../../football/lineup';
import { createLocalMatch, type LocalMatch } from '../../football/match';
import type { MatchConfig } from '../../football/sim/index.ts';
import type { MissionId } from '../../tour/missions';
import { SCENES } from '../../tour/scenario';
import { TOUR_STEPS, type TourStep } from '../../tour/steps';
import {
  freshTour, loadTour, nextStepIndex, NOTE_MAX, RATINGS, saveTour,
  type Outcome, type Rating, type StepResult, type TourState,
} from '../../tour/storage';
import { feedbackText, RATING_ICON, RATING_LABEL } from '../../tour/summary';
import { MatchScreen, type MissionOutcome } from '../football/MatchScreen';
import './tour.css';

interface Props {
  readonly muted: boolean;
  /** Versionskennung der App, steht im Feedback-Text. */
  readonly build: string;
  readonly onClose: () => void;
}

type Stage = 'intro' | 'compare' | 'play' | 'final';

interface Attempt {
  readonly serial: number;
  readonly driver: LocalMatch;
}

const EASY = 0;
/** Länger als jedes Zeitfenster einer Aufgabe: Die Spieluhr soll den Rundgang nie beenden. */
const MATCH_SECONDS = 300;
const MAX_SEED = 2_147_483_647;
const STARS = [1, 2, 3, 4, 5] as const;
const COPIED_MS = 2500;
/** So lange steht die Vorher-Karte, bevor das Spiel von selbst beginnt. */
const COMPARE_MS = 9000;
const TOTAL_STEPS = TOUR_STEPS.length + 1;
const OUTCOME_OF: Readonly<Record<MissionOutcome['kind'], Outcome>> = { done: 'done', timeout: 'timeout', skip: 'skipped' };

/**
 * In der Tor-Station steht ein schwacher Torwart im Tor: Dort soll man Tor, Jubel und Wiederholung sicher zu sehen
 * bekommen. Beim Aufladen bleibt der Torwart normal stark, sonst gingen sogar getippte Schüsse rein.
 */
const WEAK_KEEPER = 40;
const WEAK_KEEPER_FOR: readonly MissionId[] = ['tor'];

/** Aufgaben laufen mit der eingebauten Auswahl gegen einen leichten Gegner: Es geht um die Neuerung, nicht ums Gewinnen. */
const missionConfig = (id: MissionId): MatchConfig => {
  const five = selectedPlayers(QUICK_SQUAD.players, bestFive(QUICK_SQUAD.players)) ?? QUICK_SQUAD.players.slice(0, 5);
  const mine = toTeam('Deine Elf', five);
  const opponents = toTeam(opponentName(Math.random), pickOpponents(five, EASY, Math.random));
  const weak = WEAK_KEEPER_FOR.includes(id);
  const theirs = { ...opponents, players: opponents.players.map((spec, slot) => (weak && slot === 0 ? { ...spec, keeping: WEAK_KEEPER } : spec)) };
  return {
    seed: Math.floor(Math.random() * MAX_SEED) + 1,
    durationSec: MATCH_SECONDS,
    teams: [{ ...mine, control: 'human', difficulty: 1 }, { ...theirs, control: 'ai', difficulty: EASY }],
  };
};

const newAttempt = (id: MissionId, serial: number): Attempt =>
  ({ serial, driver: createLocalMatch(missionConfig(id), 0, SCENES[id].initial ?? undefined) });

const startStage = (tour: TourState): Stage => {
  if (!tour.started) return 'intro';
  return nextStepIndex(tour) >= TOUR_STEPS.length ? 'final' : 'compare';
};

const copyText = async (text: string, field: HTMLTextAreaElement | null): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Zwischenablage gesperrt (z. B. in eingebetteten Seiten): Text markieren, damit man ihn von Hand kopieren kann.
    field?.focus();
    field?.select();
    return false;
  }
};

/** Niedriger als das gilt ein quer liegender Bildschirm als „flach“ und bekommt die zweispaltige Karte. */
const LOW_HEIGHT = 520;

interface Screen {
  /** Vierteldrehung, mit der Karten und Spiel quer gezeigt werden, obwohl die Seite hochkant steht. */
  readonly turn: Turn;
  /** Breite, flache Fläche: Karten werden zweispaltig. */
  readonly wide: boolean;
}

const readScreen = (): Screen => {
  const turn = turnFor(loadHold(), window.innerWidth, window.innerHeight);
  return { turn, wide: turn !== 0 || (window.innerWidth > window.innerHeight && window.innerHeight < LOW_HEIGHT) };
};

/** Dauer der Vorher-Karte; Browsertests dürfen sie über `window.__TOUR_COMPARE_MS__` verkürzen. */
const compareMs = (): number => {
  const raw = (globalThis as Record<string, unknown>).__TOUR_COMPARE_MS__;
  return typeof raw === 'number' && raw >= 0 ? raw : COMPARE_MS;
};

/**
 * Geführter Rundgang als ein durchlaufender Ablauf: Vorher-Karte, kurzes Spiel mit Aufgabe, nächste Station –
 * alles von selbst. Getippt wird nur am Anfang und im letzten Schritt bei der Bewertung.
 */
export const Tour = ({ muted, build, onClose }: Props): ReactElement => {
  const [tour, setTourState] = useState<TourState>(loadTour);
  const [stage, setStage] = useState<Stage>(() => startStage(loadTour()));
  const [index, setIndex] = useState(() => Math.min(nextStepIndex(loadTour()), TOUR_STEPS.length - 1));
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [copied, setCopied] = useState<'yes' | 'manual' | null>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const [screen, setScreen] = useState<Screen>(readScreen);

  useEffect(() => {
    const update = (): void => setScreen(readScreen());
    window.addEventListener('resize', update);
    return (): void => window.removeEventListener('resize', update);
  }, []);

  const step: TourStep = TOUR_STEPS[index] ?? TOUR_STEPS[0];
  const summary = useMemo(() => feedbackText(tour, build), [tour, build]);
  const position = stage === 'final' ? TOTAL_STEPS : index + 1;

  const update = useCallback((next: TourState): void => {
    setTourState(next);
    saveTour(next);
  }, []);
  const patchResult = (id: MissionId, patch: Partial<StepResult>): void =>
    update({ ...tour, results: { ...tour.results, [id]: { ...tour.results[id], ...patch } } });

  const play = useCallback((): void => {
    setAttempt((previous) => newAttempt(step.id, (previous?.serial ?? 0) + 1));
    setStage('play');
  }, [step.id]);

  // Die Vorher-Karte bleibt kurz stehen, dann beginnt das Spiel von selbst.
  useEffect(() => {
    if (stage !== 'compare') return undefined;
    const timer = setTimeout(play, compareMs());
    return (): void => clearTimeout(timer);
  }, [stage, index, play]);

  const onMission = (outcome: MissionOutcome): void => {
    const result = tour.results[step.id];
    const seconds = outcome.kind === 'done' ? outcome.seconds : null;
    patchResult(step.id, { outcome: OUTCOME_OF[outcome.kind], seconds, tries: result.tries + 1 });
    setAttempt(null);
    // Im Pause-Menü kann die Haltung des Handys geändert worden sein.
    setScreen(readScreen());
    if (index + 1 >= TOUR_STEPS.length) { setStage('final'); return; }
    setIndex(index + 1);
    setStage('compare');
  };

  const share = async (): Promise<void> => {
    try {
      await navigator.share({ text: summary });
    } catch {
      // Teilen abgebrochen oder nicht erlaubt: Der Text steht weiter zum Kopieren bereit.
    }
  };
  const copy = async (): Promise<void> => {
    const ok = await copyText(summary, summaryRef.current);
    setCopied(ok ? 'yes' : 'manual');
    if (ok) setTimeout(() => setCopied(null), COPIED_MS);
  };

  if (stage === 'play' && attempt) {
    return (
      <div className="tour tour-play" data-testid="tour" data-stage="play" data-step={position}>
        <MatchScreen
          key={attempt.serial}
          driver={attempt.driver}
          muted={muted}
          online={false}
          notice={null}
          statusLabel={null}
          mission={step.id}
          missionTag={`Schritt ${position} von ${TOTAL_STEPS} · ${step.short}`}
          onMission={onMission}
          onRestage={() => attempt.driver.restage(SCENES[step.id].restage)}
          onEnded={() => onMission({ kind: 'timeout' })}
          onQuit={onClose}
        />
      </div>
    );
  }

  const countdown: CSSProperties = { animationDuration: `${compareMs()}ms` };

  return (
    <div className="tour" data-testid="tour" data-stage={stage} data-step={position} data-turn={stage === 'compare' ? screen.turn : 0}
      data-wide={stage === 'compare' && screen.wide ? 1 : 0} role="dialog" aria-label="Rundgang: Was ist neu?">
      <div className="tour-inner" key={`${stage}-${index}`}>
        {stage !== 'intro' && (
          <ol className="tour-steps" aria-label={`Schritt ${position} von ${TOTAL_STEPS}`}>
            {TOUR_STEPS.map((entry, i) => (
              <li key={entry.id} className={i + 1 < position ? 'is-done' : (i + 1 === position ? 'is-now' : '')}>
                <span className="tour-step-dot" aria-hidden="true">{i + 1 < position ? '✔' : entry.icon}</span>
                <span className="tour-step-name">{entry.short}</span>
              </li>
            ))}
            <li className={stage === 'final' ? 'is-now' : ''}>
              <span className="tour-step-dot" aria-hidden="true">⭐</span>
              <span className="tour-step-name">Urteil</span>
            </li>
          </ol>
        )}

        {stage === 'intro' && (
          <>
            <span className="tour-ball" aria-hidden="true">⚽</span>
            <p className="tour-kicker">Neu für dich</p>
            <h2 className="tour-title">Hallo Ariel!<br />Dein Feedback ist eingebaut.</h2>
            <p className="tour-text">In fünf kurzen Schritten siehst du, was sich geändert hat. Du musst nichts durchklicken:</p>
            <ol className="tour-plan">
              <li><span aria-hidden="true">👀</span><b>Vorher</b> So war es, und das hast du dazu gesagt.</li>
              <li><span aria-hidden="true">🎮</span><b>Spielen</b> Etwa 30 Sekunden ausprobieren. Dann geht es von selbst weiter.</li>
              <li><span aria-hidden="true">⭐</span><b>Urteil</b> Ganz am Ende sagst du, wie du es findest.</li>
            </ol>
            {screen.turn !== 0 && (
              <p className="tour-turn" data-testid="tour-turn"><span aria-hidden="true">📱</span>Dreh dein Handy jetzt quer. Gespielt wird wie im Fernsehen von links nach rechts.</p>
            )}
            <button type="button" className="btn btn-primary btn-big" onClick={() => { update({ ...tour, started: true }); setStage('compare'); }}>Los geht’s</button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Später</button>
          </>
        )}

        {stage === 'compare' && (
          <>
            <h2 className="tour-title">{step.title}</h2>
            <div className="tour-said">
              <span className="tour-avatar" aria-hidden="true">{step.who.charAt(0)}</span>
              <p className="tour-bubble">
                <b>{step.who} damals</b>
                {step.quote ? `„${step.quote}“` : 'Das sah noch nicht nach Fußball aus.'}
              </p>
            </div>
            <figure className="tour-before">
              <span className="tour-ribbon">Vorher</span>
              <img src={step.beforeImage} alt={step.beforeAlt} />
              <figcaption>{step.before}</figcaption>
            </figure>
            <div className="tour-now">
              <span className="tour-ribbon tour-ribbon-now">Jetzt</span>
              <ul>{step.now.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
            <button type="button" className="tour-go" data-testid="tour-try" onClick={play}>
              <span className="tour-go-fill" style={countdown} aria-hidden="true" />
              <span className="tour-go-text">🎮 Gleich spielst du selbst …</span>
              <span className="tour-go-sub">Tippen startet sofort</span>
            </button>
          </>
        )}

        {stage === 'final' && (
          <>
            <h2 className="tour-title">Wie findest du es jetzt?</h2>
            {screen.turn !== 0 && <p className="tour-turn"><span aria-hidden="true">📱</span>Jetzt kannst du das Handy wieder hochkant halten.</p>}
            <p className="tour-text">Tipp bei jeder Sache auf einen Smiley.</p>
            <ul className="tour-verdicts">
              {TOUR_STEPS.map((entry) => {
                const result = tour.results[entry.id];
                return (
                  <li key={entry.id} className="tour-verdict" data-step-id={entry.id}>
                    <span className="tour-verdict-name"><span aria-hidden="true">{entry.icon}</span> {entry.title}</span>
                    <span className="tour-verdict-picks" role="group" aria-label={entry.title}>
                      {RATINGS.map((rating: Rating) => (
                        <button key={rating} type="button" className={`tour-pick${result.rating === rating ? ' is-picked' : ''}`} aria-pressed={result.rating === rating}
                          aria-label={RATING_LABEL[rating]} data-rating={rating} onClick={() => patchResult(entry.id, { rating })}>{RATING_ICON[rating]}</button>
                      ))}
                    </span>
                    <span className="tour-verdict-said">{result.rating ? RATING_LABEL[result.rating] : 'noch offen'}</span>
                  </li>
                );
              })}
            </ul>
            <p className="tour-label">Und insgesamt?</p>
            <div className="tour-stars" role="group" aria-label="Gesamtnote in Sternen">
              {STARS.map((value) => (
                <button key={value} type="button" className={`tour-star${(tour.stars ?? 0) >= value ? ' is-on' : ''}`} aria-label={`${value} von 5 Sternen`} aria-pressed={tour.stars === value}
                  onClick={() => update({ ...tour, stars: value, finished: true })}>★</button>
              ))}
            </div>
            <label className="tour-label" htmlFor="tour-wish">Was nervt noch oder fehlt dir?</label>
            <textarea id="tour-wish" className="tour-input" rows={3} maxLength={NOTE_MAX} placeholder="Schreib einfach, was dir einfällt" value={tour.wish}
              onChange={(event) => update({ ...tour, wish: event.target.value, finished: true })} />
            <label className="tour-label" htmlFor="tour-summary">Dein Feedback für Semon</label>
            <textarea id="tour-summary" ref={summaryRef} className="tour-input tour-summary" rows={8} readOnly value={summary} data-testid="tour-summary" />
            <button type="button" className="btn btn-primary btn-big" data-testid="tour-copy" onClick={() => { void copy(); }}>
              {copied === 'yes' ? 'Kopiert ✔' : 'Feedback kopieren'}
            </button>
            {copied === 'manual' && <p className="tour-hint">Kopieren ist hier gesperrt. Der Text ist markiert: lange drücken und „Kopieren“ wählen.</p>}
            {typeof navigator.share === 'function' && (
              <button type="button" className="btn btn-secondary btn-big" onClick={() => { void share(); }}>Teilen …</button>
            )}
            <p className="tour-text">Schick den Text an Semon, zum Beispiel per WhatsApp.</p>
            <button type="button" className="btn btn-ghost" data-testid="tour-done" onClick={() => { update({ ...tour, finished: true }); onClose(); }}>Fertig, zurück zum Spiel</button>
            <button type="button" className="btn btn-ghost" onClick={() => { update({ ...freshTour(), started: true }); setIndex(0); setStage('compare'); }}>Rundgang nochmal ansehen</button>
          </>
        )}
      </div>
    </div>
  );
};
