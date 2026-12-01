/**
 * Spielsituation für die Aufgabe „Abwurf vom Torwart“: Der eigene Torwart hat den Ball in der Hand,
 * zwei Gegner stehen in der eigenen Hälfte. Im normalen Spiel müsste man darauf lange warten.
 */
import { CENTER, Phase, PITCH_W, TEAM_SIZE, vec, type MatchState, type TeamId, type Vec } from '../football/sim/index.ts';

/** Aufstellung aus Sicht einer nach rechts spielenden Mannschaft; x als Anteil der Feldlänge, y als Abstand von der Mitte. */
const MINE: readonly (readonly [number, number])[] = [[0.03, 0], [0.17, -9], [0.26, -21], [0.26, 21], [0.44, 4]];
const THEIRS: readonly (readonly [number, number])[] = [[0.97, 0], [0.56, 0], [0.36, -16], [0.36, 18], [0.25, 3]];

/** Die zweite Mannschaft spielt nach links: Für sie wird die Aufstellung an der Feldmitte gespiegelt. */
const place = (myTeam: TeamId, spot: readonly [number, number]): Vec => {
  const along = spot[0] * PITCH_W;
  return myTeam === 0 ? vec(along, CENTER.y + spot[1]) : vec(PITCH_W - along, CENTER.y - spot[1]);
};

export const keeperHasBall = (state: MatchState, myTeam: TeamId): MatchState => {
  const keeper = myTeam * TEAM_SIZE;
  const players = state.players.map((player, index) => {
    const mine = Math.floor(index / TEAM_SIZE) === myTeam;
    const spot = (mine ? MINE : THEIRS)[index % TEAM_SIZE];
    return spot ? { ...player, pos: place(myTeam, spot), hold: 0 } : player;
  });
  const keeperPos = players[keeper]?.pos ?? state.ball.pos;
  return {
    ...state,
    phase: Phase.Play,
    phaseTime: 0,
    players,
    ball: { ...state.ball, pos: keeperPos, vel: vec(0, 0), z: 0, vz: 0, owner: keeper, held: true, lastTeam: myTeam, lastPlayer: keeper },
  };
};
