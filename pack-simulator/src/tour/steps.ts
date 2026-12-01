/** Stationen des Rundgangs: Was war vorher, was ist jetzt anders, welche Aufgabe gehört dazu. */
import type { MissionId } from './missions.ts';

export interface TourStep {
  readonly id: MissionId;
  readonly title: string;
  /** Das hat Ariel damals gesagt (wörtlich aus seinem Feedback) – oder null, wenn die Änderung von Semon kam. */
  readonly quote: string | null;
  readonly who: 'Ariel' | 'Semon';
  /** Bild vom alten Stand. */
  readonly beforeImage: string;
  readonly beforeAlt: string;
  readonly before: string;
  readonly now: readonly string[];
  /** Frage auf der Bewertungsseite. */
  readonly question: string;
}

const HOCH = './tour/vorher-hoch.jpg';
const QUER = './tour/vorher-quer.jpg';

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'feld',
    title: 'Das Spielfeld ist größer',
    quote: 'Das Spielfeld ist viel zu klein. Wenn man mit einem Spieler rennt, ist man direkt im Aus.',
    who: 'Ariel',
    beforeImage: QUER,
    beforeAlt: 'Alter Stand: kleines Feld von oben, der Strafraum beginnt kurz hinter der Mittellinie',
    before: 'So sah es aus: Von der Mittellinie warst du nach zwei Sekunden am Strafraum.',
    now: ['Das Feld hat zwei Drittel mehr Fläche.', 'Laufwege und Pässe brauchen jetzt Zeit.', 'Die Kamera läuft mit dem Ball mit.'],
    question: 'Ist das Feld jetzt groß genug?',
  },
  {
    id: 'abwurf',
    title: 'Platz nach dem Torwart-Abwurf',
    quote: 'Wenn der Torwart den Ball passt, steht da direkt ein Spieler. Und wenn man über ihn rüber spielt, ist es im Aus.',
    who: 'Ariel',
    beforeImage: QUER,
    beforeAlt: 'Alter Stand: Gegner stehen eng an den eigenen Spielern',
    before: 'So war es: Der Gegner stand sofort am Mann, und hohe Bälle rollten ins Aus.',
    now: ['Solange der Torwart den Ball hat, decken die Gegner nicht eng.', 'Wer den Abwurf annimmt, ist kurz geschützt.', 'Hohe Bälle bleiben nach dem Aufkommen liegen.'],
    question: 'Hast du nach dem Abwurf jetzt genug Platz?',
  },
  {
    id: 'schuss',
    title: 'Schuss aufladen',
    quote: 'Könnte man einfügen, dass man doller schießt, wenn man lange hält, aber wenn man nur tippt, es sehr langsam ist?',
    who: 'Ariel',
    beforeImage: HOCH,
    beforeAlt: 'Alter Stand: Schusstaste ohne Kraftanzeige',
    before: 'So war es: Jeder Schuss war gleich fest, egal wie lange du gedrückt hast.',
    now: ['Kurz tippen: schwacher Schuss.', 'Halten: Der Balken über dem Spieler füllt sich.', 'Loslassen: Dann erst wird geschossen.'],
    question: 'Fühlt sich das Aufladen gut an?',
  },
  {
    id: 'tor',
    title: 'Echtes Stadion statt Kreise von oben',
    quote: null,
    who: 'Semon',
    beforeImage: HOCH,
    beforeAlt: 'Alter Stand: Spieler als Kreise von oben, die untere Bildschirmhälfte ist leer',
    before: 'So sah es aus: Kreise von oben, hochkant war die halbe Fläche leer.',
    now: [
      'Stadion mit Tribünen, Publikum und Flutlicht.',
      'Laufende Figuren, der Torwart hechtet.',
      'Das Bild füllt das ganze Handy, hochkant und quer.',
      'Nach einem Tor: Jubel, Netz wackelt, Wiederholung.',
    ],
    question: 'Wie findest du das Stadion und die Figuren?',
  },
];
