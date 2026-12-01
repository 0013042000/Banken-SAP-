/** Baut aus den Bewertungen den Text, den Ariel an Semon schickt. */
import { TOUR_STEPS } from './steps.ts';
import type { Rating, StepResult, TourState } from './storage.ts';

export const RATING_LABEL: Readonly<Record<Rating, string>> = {
  top: 'Viel besser', gut: 'Besser', gleich: 'Kein Unterschied', schlechter: 'Schlechter',
};
export const RATING_ICON: Readonly<Record<Rating, string>> = { top: '🤩', gut: '🙂', gleich: '😐', schlechter: '👎' };

const STAR = '★';
const NO_STAR = '☆';
const MAX_STARS = 5;

const tried = (result: StepResult): string => {
  if (result.outcome === 'skipped') return 'Aufgabe übersprungen';
  if (result.outcome !== 'done') return 'Aufgabe nicht gespielt';
  const time = result.seconds === null ? '' : ` in ${Math.round(result.seconds)} s`;
  const tries = result.tries > 1 ? `, ${result.tries} Versuche` : '';
  return `Aufgabe geschafft${time}${tries}`;
};

const stepLines = (state: TourState): readonly string[] => TOUR_STEPS.flatMap((step, index) => {
  const result = state.results[step.id];
  const verdict = result.rating ? `${RATING_ICON[result.rating]} ${RATING_LABEL[result.rating]}` : 'noch nicht bewertet';
  const note = result.note.trim() ? [`   „${result.note.trim()}“`] : [];
  return [`${index + 1}. ${step.title}: ${verdict}`, `   ${tried(result)}`, ...note];
});

export const starLine = (stars: number | null): string =>
  (stars === null ? 'keine Angabe' : STAR.repeat(stars) + NO_STAR.repeat(MAX_STARS - stars));

/** Vollständiger Feedback-Text mit Versionskennung, damit klar ist, welcher Stand bewertet wurde. */
export const feedbackText = (state: TourState, build: string): string => [
  `Ariels Feedback zu Ariel's Epic Packs (Version ${build})`,
  '',
  ...stepLines(state),
  '',
  `Gesamt: ${starLine(state.stars)}`,
  `Das fehlt mir noch: ${state.wish.trim() || 'nichts eingetragen'}`,
].join('\n');
