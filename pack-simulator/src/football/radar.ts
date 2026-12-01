/**
 * Übersichtskarte: zeigt das ganze Feld klein mit allen Spielern und dem Ball. Sie ist so gedreht wie die
 * Kamera, damit „oben“ auf der Karte dieselbe Richtung ist wie „oben“ im Spiel.
 */
import { BOX_DEPTH, BOX_HALF, CENTER, CENTER_R, NONE, PITCH_H, PITCH_W, teamOf, type Frame, type TeamId, type Vec } from './sim/index.ts';
import type { ViewBasis } from './view.ts';

export interface Radar {
  readonly draw: (frame: Frame, basis: ViewBasis, myTeam: TeamId) => void;
}

const MAX_RATIO = 2;
const PAD = 5;
const DOT = 3.1;
const BALL_DOT = 2.3;
const FULL_TURN = Math.PI * 2;
const FIELD = 'rgba(12,58,32,0.78)';
const LINE = 'rgba(255,255,255,0.55)';
const MINE = '#3aa5ff';
const THEIRS = '#ff4466';
const ACTIVE = '#ffd23f';
const BALL = '#ffffff';

const NO_RADAR: Radar = Object.freeze({ draw: (): void => undefined });

export const createRadar = (canvas: HTMLCanvasElement): Radar => {
  const context = canvas.getContext('2d');
  if (!context) return NO_RADAR;
  const ctx = context;
  let sized = '';

  return {
    draw: (frame, basis, myTeam): void => {
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (!cssW || !cssH) return;
      const ratio = Math.min(MAX_RATIO, globalThis.devicePixelRatio || 1);
      const key = `${cssW}x${cssH}@${ratio}`;
      if (key !== sized) {
        canvas.setAttribute('width', String(Math.round(cssW * ratio)));
        canvas.setAttribute('height', String(Math.round(cssH * ratio)));
        sized = key;
      }
      // Liegt die Blickrichtung entlang der langen Feldseite, steht die Karte hochkant.
      const upright = basis.forwardX !== 0;
      const spanAcross = upright ? PITCH_H : PITCH_W;
      const spanUp = upright ? PITCH_W : PITCH_H;
      const scale = Math.min((cssW - PAD - PAD) / spanAcross, (cssH - PAD - PAD) / spanUp);
      const place = (p: Vec): Vec => {
        const dx = p.x - CENTER.x;
        const dy = p.y - CENTER.y;
        return {
          x: cssW / 2 + (dx * basis.rightX + dy * basis.rightY) * scale,
          y: cssH / 2 - (dx * basis.forwardX + dy * basis.forwardY) * scale,
        };
      };
      const box = (a: Vec, b: Vec, fill: boolean): void => {
        const p = place(a);
        const q = place(b);
        const args = [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(q.x - p.x), Math.abs(q.y - p.y)] as const;
        if (fill) ctx.fillRect(...args); else ctx.strokeRect(...args);
      };
      const dot = (p: Vec, radius: number, color: string): void => {
        const at = place(p);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(at.x, at.y, radius, 0, FULL_TURN);
        ctx.fill();
      };

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.fillStyle = FIELD;
      box({ x: 0, y: 0 }, { x: PITCH_W, y: PITCH_H }, true);
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      box({ x: 0, y: 0 }, { x: PITCH_W, y: PITCH_H }, false);
      box({ x: CENTER.x, y: 0 }, { x: CENTER.x, y: PITCH_H }, false);
      box({ x: 0, y: CENTER.y - BOX_HALF }, { x: BOX_DEPTH, y: CENTER.y + BOX_HALF }, false);
      box({ x: PITCH_W - BOX_DEPTH, y: CENTER.y - BOX_HALF }, { x: PITCH_W, y: CENTER.y + BOX_HALF }, false);
      const mid = place(CENTER);
      ctx.beginPath();
      ctx.arc(mid.x, mid.y, CENTER_R * scale, 0, FULL_TURN);
      ctx.stroke();

      const active = frame.controlled[myTeam];
      frame.players.forEach((player, i) => {
        if (i === active) dot(player.pos, DOT + 1.6, ACTIVE);
        dot(player.pos, DOT, teamOf(i) === myTeam ? MINE : THEIRS);
      });
      if (frame.ball.owner === NONE || !frame.ball.held) dot(frame.ball.pos, BALL_DOT, BALL);
    },
  };
};
