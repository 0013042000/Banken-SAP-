import { useMemo, useRef, useState, type ReactElement } from 'react';
import '../../football/football.css';
import { bestFive, opponentName, pickOpponents, QUICK_SQUAD, selectedPlayers, toTeam } from '../../football/lineup';
import { createLocalMatch, type LocalMatch } from '../../football/match';
import type { MatchConfig, MatchState } from '../../football/sim/index.ts';
import type { MissionId } from '../../tour/missions';
import { keeperHasBall } from '../../tour/scenario';
import { TOUR_STEPS, type TourStep } from '../../tour/steps';
import {
  freshTour, loadTour, nextStepIndex, NOTE_MAX, RATINGS, saveTour,
  type Rating, type StepResult, type TourState,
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

type Stage = 'intro' | 'compare' | 'play' | 'rate' | 'final';

interface Attempt {
  readonly serial: number;
  readonly driver: LocalMatch;
}

const EASY = 0;
const MISSION_SECONDS = 300;
const MAX_SEED = 2_147_483_647;
const STARS = [1, 2, 3, 4, 5] as const;
const COPIED_MS = 2500;

/** Aufgaben laufen mit der eingebauten Auswahl gegen einen leichten Gegner: Es geht um die Neuerung, nicht ums Gewinnen. */
const missionConfig = (): MatchConfig => {
  const five = selectedPlayers(QUICK_SQUAD.players, bestFive(QUICK_SQUAD.players)) ?? QUICK_SQUAD.players.slice(0, 5);
  const mine = toTeam('Deine Elf', five);
  const theirs = toTeam(opponentName(Math.random), pickOpponents(five, EASY, Math.random));
  return {
    seed: Math.floor(Math.random() * MAX_SEED) + 1,
    durationSec: MISSION_SECONDS,
    teams: [{ ...mine, control: 'human', difficulty: 1 }, { ...theirs, control: 'ai', difficulty: EASY }],
  };
};

const PREPARE: Readonly<Partial<Record<MissionId, (state: MatchState) => MatchState>>> = {
  abwurf: (state) => keeperHasBall(state, 0),
};

const newAttempt = (id: MissionId, serial: number): Attempt =>
  ({ serial, driver: createLocalMatch(missionConfig(), 0, PREPARE[id]) });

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

/** Geführter Rundgang: zeigt je Station den alten Stand, lässt die Neuerung im echten Spiel ausprobieren und fragt nach dem Urteil. */
export const Tour = ({ muted, build, onClose }: Props): ReactElement => {
  const [tour, setTourState] = useState<TourState>(loadTour);
  const [stage, setStage] = useState<Stage>(() => startStage(loadTour()));
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [copied, setCopied] = useState<'yes' | 'manual' | null>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);

  // Die laufende Station wird eigens gemerkt: Sobald sie bewertet ist, zeigt der gespeicherte Stand schon auf die nächste.
  const [index, setIndex] = useState(() => Math.min(nextStepIndex(loadTour()), TOUR_STEPS.length - 1));
  const step: TourStep = TOUR_STEPS[index] ?? TOUR_STEPS[0];
  const result = tour.results[step.id];
  const summary = useMemo(() => feedbackText(tour, build), [tour, build]);

  const update = (next: TourState): void => {
    setTourState(next);
    saveTour(next);
  };
  const patchResult = (patch: Partial<StepResult>): void =>
    update({ ...tour, results: { ...tour.results, [step.id]: { ...result, ...patch } } });

  const play = (): void => {
    patchResult({ tries: result.tries + 1 });
    setAttempt((previous) => newAttempt(step.id, (previous?.serial ?? 0) + 1));
    setStage('play');
  };

  const onMission = (outcome: MissionOutcome): void => {
    if (outcome.kind === 'retry') { play(); return; }
    patchResult(outcome.kind === 'done' ? { outcome: 'done', seconds: outcome.seconds } : { outcome: result.outcome ?? 'skipped' });
    setAttempt(null);
    setStage('rate');
  };

  /** Bewertung steht: weiter zur nächsten unbewerteten Station oder zum Abschluss. */
  const next = (): void => {
    const upcoming = nextStepIndex(tour);
    if (upcoming >= TOUR_STEPS.length) { setStage('final'); return; }
    setIndex(upcoming);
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
      <div className="tour tour-play" data-testid="tour" data-stage="play">
        <MatchScreen
          key={attempt.serial}
          driver={attempt.driver}
          muted={muted}
          online={false}
          notice={null}
          statusLabel={null}
          mission={step.id}
          onMission={onMission}
          onEnded={play}
          onQuit={() => { setAttempt(null); setStage('compare'); }}
        />
      </div>
    );
  }

  return (
    <div className="tour" data-testid="tour" data-stage={stage} role="dialog" aria-label="Rundgang: Was ist neu?">
      <div className="tour-inner">
        {stage !== 'intro' && (
          <ol className="tour-dots" aria-label="Fortschritt">
            {TOUR_STEPS.map((entry, i) => (
              <li key={entry.id} className={tour.results[entry.id].rating ? 'is-done' : (i === index && stage !== 'final' ? 'is-now' : '')}>{i + 1}</li>
            ))}
            <li className={stage === 'final' ? 'is-now' : ''}>★</li>
          </ol>
        )}

        {stage === 'intro' && (
          <>
            <p className="tour-kicker">Neu für dich</p>
            <h2 className="tour-title">Hallo Ariel! Dein Feedback ist eingebaut.</h2>
            <p className="tour-text">Du hast gesagt, was dich am Fußball stört. Seitdem hat sich viel geändert. Damit du es wirklich siehst, gehst du jetzt vier Stationen durch:</p>
            <ol className="tour-plan">
              <li><b>Vorher:</b> ein Bild, wie es war, und was du dazu gesagt hast.</li>
              <li><b>Ausprobieren:</b> eine kleine Aufgabe im echten Spiel.</li>
              <li><b>Bewerten:</b> ein Tipp auf einen Smiley.</li>
            </ol>
            <p className="tour-text">Am Ende bekommst du einen fertigen Text, den du Semon schickst. Dauert etwa fünf Minuten.</p>
            <button type="button" className="btn btn-primary btn-big" onClick={() => { update({ ...tour, started: true }); setStage('compare'); }}>Rundgang starten</button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Später</button>
          </>
        )}

        {stage === 'compare' && (
          <>
            <p className="tour-kicker">Station {index + 1} von {TOUR_STEPS.length}</p>
            <h2 className="tour-title">{step.title}</h2>
            {step.quote && (
              <blockquote className="tour-quote">
                <span>Das hast du gesagt:</span>
                „{step.quote}“
              </blockquote>
            )}
            {!step.quote && <p className="tour-quote tour-quote-plain"><span>Das fand {step.who}:</span>Das sah noch nicht nach Fußball aus.</p>}
            <figure className="tour-before">
              <img src={step.beforeImage} alt={step.beforeAlt} loading="lazy" />
              <figcaption><b>Vorher</b>{step.before}</figcaption>
            </figure>
            <div className="tour-now">
              <b>Jetzt neu</b>
              <ul>{step.now.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
            <button type="button" className="btn btn-primary btn-big" data-testid="tour-try" onClick={play}>Jetzt ausprobieren ▶</button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Rundgang unterbrechen</button>
          </>
        )}

        {stage === 'rate' && (
          <>
            <p className="tour-kicker">Station {index + 1} von {TOUR_STEPS.length} · {result.outcome === 'done' ? `geschafft in ${Math.round(result.seconds ?? 0)} s` : 'Aufgabe übersprungen'}</p>
            <h2 className="tour-title">{step.question}</h2>
            <div className="tour-ratings" role="group" aria-label="Bewertung">
              {RATINGS.map((rating: Rating) => (
                <button key={rating} type="button" className={`tour-rating${result.rating === rating ? ' is-picked' : ''}`} aria-pressed={result.rating === rating} data-rating={rating}
                  onClick={() => patchResult({ rating })}>
                  <span aria-hidden="true">{RATING_ICON[rating]}</span>{RATING_LABEL[rating]}
                </button>
              ))}
            </div>
            <label className="tour-label" htmlFor="tour-note">Was stört dich noch? (freiwillig)</label>
            <textarea id="tour-note" className="tour-input" rows={2} maxLength={NOTE_MAX} value={result.note} onChange={(event) => patchResult({ note: event.target.value })} />
            <button type="button" className="btn btn-primary btn-big" data-testid="tour-next" disabled={!result.rating} onClick={next}>Weiter</button>
            <button type="button" className="btn btn-secondary" onClick={play}>Nochmal ausprobieren</button>
            {!result.rating && <p className="tour-hint">Tipp erst auf einen Smiley.</p>}
          </>
        )}

        {stage === 'final' && (
          <>
            <p className="tour-kicker">Geschafft</p>
            <h2 className="tour-title">Wie findest du das Spiel jetzt insgesamt?</h2>
            <div className="tour-stars" role="group" aria-label="Gesamtnote in Sternen">
              {STARS.map((value) => (
                <button key={value} type="button" className={`tour-star${(tour.stars ?? 0) >= value ? ' is-on' : ''}`} aria-label={`${value} von 5 Sternen`} aria-pressed={tour.stars === value}
                  onClick={() => update({ ...tour, stars: value, finished: true })}>★</button>
              ))}
            </div>
            <label className="tour-label" htmlFor="tour-wish">Was fehlt dir am meisten?</label>
            <textarea id="tour-wish" className="tour-input" rows={3} maxLength={NOTE_MAX} value={tour.wish} onChange={(event) => update({ ...tour, wish: event.target.value, finished: true })} />
            <label className="tour-label" htmlFor="tour-summary">Dein Feedback für Semon</label>
            <textarea id="tour-summary" ref={summaryRef} className="tour-input tour-summary" rows={9} readOnly value={summary} data-testid="tour-summary" />
            <button type="button" className="btn btn-primary btn-big" data-testid="tour-copy" onClick={() => { void copy(); }}>
              {copied === 'yes' ? 'Kopiert ✔' : 'Feedback kopieren'}
            </button>
            {copied === 'manual' && <p className="tour-hint">Kopieren ist hier gesperrt. Der Text ist markiert: lange drücken und „Kopieren“ wählen.</p>}
            {typeof navigator.share === 'function' && (
              <button type="button" className="btn btn-secondary btn-big" onClick={() => { void share(); }}>Teilen …</button>
            )}
            <p className="tour-text">Schick den Text an Semon, zum Beispiel per WhatsApp.</p>
            <button type="button" className="btn btn-ghost" data-testid="tour-done" onClick={() => { update({ ...tour, finished: true }); onClose(); }}>Fertig, zurück zum Spiel</button>
            <button type="button" className="btn btn-ghost" onClick={() => { update({ ...freshTour(), started: true }); setIndex(0); setStage('compare'); }}>Rundgang von vorn beginnen</button>
          </>
        )}
      </div>
    </div>
  );
};
