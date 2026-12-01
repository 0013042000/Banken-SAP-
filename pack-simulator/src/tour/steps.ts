/** Stationen des Rundgangs: Was war vorher, was ist jetzt anders, welche Aufgabe gehört dazu. */
import type { MissionId } from './missions.ts';

export interface TourStep {
  readonly id: MissionId;
  readonly title: string;
  /** Ein Wort für die Schrittleiste. */
  readonly short: string;
  readonly icon: string;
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
    short: 'Feld',
    icon: '📏',
    quote: 'Das Spielfeld ist viel zu klein. Wenn man mit einem Spieler rennt, ist man direkt im Aus.',
    who: 'Ariel',
    beforeImage: QUER,
    beforeAlt: 'Alter Stand: kleines Feld von oben, der Strafraum beginnt kurz hinter der Mittellinie',
    before: 'Von der Mittellinie warst du nach zwei Sekunden am Strafraum.',
    now: ['Zwei Drittel mehr Fläche', 'Laufwege brauchen jetzt Zeit', 'Die Kamera läuft mit'],
    question: 'Ist das Feld jetzt groß genug?',
  },
  {
    id: 'abwurf',
    title: 'Platz nach dem Torwart-Abwurf',
    short: 'Abwurf',
    icon: '🧤',
    quote: 'Wenn der Torwart den Ball passt, steht da direkt ein Spieler. Und wenn man über ihn rüber spielt, ist es im Aus.',
    who: 'Ariel',
    beforeImage: QUER,
    beforeAlt: 'Alter Stand: Gegner stehen eng an den eigenen Spielern',
    before: 'Der Gegner stand sofort am Mann, hohe Bälle rollten ins Aus.',
    now: ['Gegner halten Abstand', 'Zwei Sekunden Ruhe nach der Annahme', 'Hohe Bälle bleiben im Feld'],
    question: 'Hast du nach dem Abwurf jetzt genug Platz?',
  },
  {
    id: 'schuss',
    title: 'Schuss aufladen',
    short: 'Schuss',
    icon: '💥',
    quote: 'Könnte man einfügen, dass man doller schießt, wenn man lange hält, aber wenn man nur tippt, es sehr langsam ist?',
    who: 'Ariel',
    beforeImage: HOCH,
    beforeAlt: 'Alter Stand: Schusstaste ohne Kraftanzeige',
    before: 'Jeder Schuss war gleich fest, egal wie lange du gedrückt hast.',
    now: ['Tippen: schwacher Schuss', 'Halten: Der Balken füllt sich', 'Loslassen: Schuss'],
    question: 'Fühlt sich das Aufladen gut an?',
  },
  {
    id: 'tor',
    title: 'Echtes Stadion statt Kreise von oben',
    short: 'Stadion',
    icon: '🏟️',
    quote: null,
    who: 'Semon',
    beforeImage: HOCH,
    beforeAlt: 'Alter Stand: Spieler als Kreise von oben, die untere Bildschirmhälfte ist leer',
    before: 'Kreise von oben, hochkant war die halbe Fläche leer.',
    now: ['Stadion mit Publikum und Flutlicht', 'Laufende Figuren, der Torwart hechtet', 'Nach dem Tor: Jubel und Wiederholung'],
    question: 'Wie findest du das Stadion und die Figuren?',
  },
];
