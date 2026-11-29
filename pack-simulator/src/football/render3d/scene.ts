/**
 * Zeichnet das Spiel räumlich: Stadion, zehn laufende Figuren, Ball, Kamera. Kennt wie der einfache
 * Zeichner nur Bilder (Frame), nicht die Simulation, und lässt sich deshalb jederzeit gegen ihn tauschen.
 */
import {
  ACESFilmicToneMapping, CanvasTexture, CircleGeometry, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, RingGeometry, Scene, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace,
  Vector3, WebGLRenderer,
  type Texture,
} from 'three';
import type { Renderer, RenderView, ScreenPoint } from '../render';
import { NONE, Phase, PLAYER_COUNT, teamOf, type Frame, type SimEvent, type TeamId } from '../sim/index.ts';
import { basisFor, type CameraMode, type ViewBasis } from '../view';
import { createFigure, FIGURE_HEIGHT, type Figure, type Mood } from './figures';
import { createStadium, HALF_H, HALF_W, type StandSide } from './stadium';

export interface Scene3dOptions {
  /** Karten-Kennungen der zehn Spieler in Spielerreihenfolge (für Hautton, Frisur, Statur). */
  readonly cardIds: readonly string[];
  readonly myTeam: TeamId;
  /** Der Grafikkontext ging verloren: Die Oberfläche wechselt auf die einfache Darstellung. */
  readonly onLost: () => void;
}

/** Kameraaufbau: Abstand hinter dem Blickpunkt, Höhe, Blick nach vorn, Öffnungswinkel. */
interface Rig {
  readonly fov: number;
  readonly back: number;
  readonly height: number;
  readonly ahead: number;
  /** Wie stark die Kamera dem Ball quer zur Blickrichtung folgt (0 = gar nicht, 1 = voll). */
  readonly sideFollow: number;
  /** So weit darf der Blickpunkt in Blickrichtung bzw. quer dazu von der Feldmitte abweichen. */
  readonly reachForward: number;
  readonly reachSide: number;
}

const RIGS: Readonly<Record<CameraMode, Rig>> = {
  side: { fov: 31, back: 66, height: 40, ahead: 1, sideFollow: 1, reachForward: 16, reachSide: HALF_W - 30 },
  behind: { fov: 50, back: 50, height: 50, ahead: 7, sideFollow: 0.85, reachForward: HALF_W - 12, reachSide: HALF_H - 10 },
};
/** Beim Torjubel rückt die Kamera näher an den Schützen. */
const CHEER_ZOOM = 0.5;
const LOOK_AHEAD = 9;
const CAMERA_EASE = 4.2;
const CAMERA_SNAP = 45;
const MAX_DT = 0.1;
const MAX_RATIO = 2;
const MIN_RATIO = 0.7;
const RATIO_STEP = 0.82;
const SLOW_FRAME = 1 / 38;
const CHECK_FRAMES = 50;
const BALL_VISUAL_R = 0.66;
const HELD_REACH = 1.5;
const HELD_HEIGHT = FIGURE_HEIGHT * 0.6;
const MARKER_HEIGHT = FIGURE_HEIGHT + 1.5;
const MARKER_SIZE = 2;
const LABEL_HEIGHT = FIGURE_HEIGHT + 3.1;
const QUARTER = Math.PI / 2;

const SIDE_OF: readonly (readonly [StandSide, number, number])[] = [['north', 0, -1], ['south', 0, 1], ['west', -1, 0], ['east', 1, 0]];

const canvasTexture = (size: number, draw: (g: CanvasRenderingContext2D) => void): Texture => {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
};

const shadowTexture = (): Texture => canvasTexture(64, (g) => {
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.9)'); grad.addColorStop(0.55, 'rgba(0,0,0,0.5)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
});

const ballTexture = (): Texture => canvasTexture(128, (g) => {
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#15171f';
  [[20, 22], [64, 10], [108, 24], [42, 60], [88, 62], [16, 98], [64, 106], [112, 96]].forEach(([x, y]) => {
    g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fill();
  });
});

/** Pfeil über dem gesteuerten Spieler: zeigt immer zur Kamera und bleibt deshalb aus jedem Winkel ein Dreieck. */
const arrowTexture = (): Texture => canvasTexture(64, (g) => {
  g.clearRect(0, 0, 64, 64);
  g.beginPath(); g.moveTo(8, 12); g.lineTo(56, 12); g.lineTo(32, 56); g.closePath();
  g.fillStyle = '#ffd23f'; g.fill();
  g.lineWidth = 5; g.lineJoin = 'round'; g.strokeStyle = '#141826'; g.stroke();
});

/** Die Tribüne, in deren Richtung die Kamera steht, wird ausgeblendet. */
const sideBehindCamera = (basis: ViewBasis): StandSide | null =>
  SIDE_OF.find(([, x, y]) => x * -basis.forwardX + y * -basis.forwardY > 0.7)?.[0] ?? null;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

export const createRenderer3d = (canvas: HTMLCanvasElement, options: Scene3dOptions): Renderer => {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  let ratio = Math.min(globalThis.devicePixelRatio || 1, MAX_RATIO);
  renderer.setPixelRatio(ratio);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new Scene();
  scene.background = new Color('#070c1a');
  scene.fog = new Fog('#0a1122', 170, 430);
  const camera = new PerspectiveCamera(RIGS.side.fov, 1, 1, 600);

  scene.add(new HemisphereLight('#dbe9ff', '#1d4a2b', 1.15));
  const sun = new DirectionalLight('#fff6e6', 1.5);
  sun.position.set(40, 90, 55);
  scene.add(sun);

  const stadium = createStadium(renderer.capabilities.getMaxAnisotropy());
  scene.add(stadium.root);

  const shadowMap = shadowTexture();
  const figures: Figure[] = Array.from({ length: PLAYER_COUNT }, (_, i) => {
    const figure = createFigure(i, options.cardIds[i] ?? '', options.myTeam, shadowMap);
    scene.add(figure.root);
    return figure;
  });

  // ---- Ball ----
  const ballMap = ballTexture();
  const ballGeo = new SphereGeometry(BALL_VISUAL_R, 18, 14);
  const ballMat = new MeshLambertMaterial({ map: ballMap, emissive: '#3a3a3a' });
  const ball = new Mesh(ballGeo, ballMat);
  const ballShadowGeo = new CircleGeometry(BALL_VISUAL_R * 1.5, 16);
  const ballShadowMat = new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, opacity: 0.6 });
  const ballShadow = new Mesh(ballShadowGeo, ballShadowMat);
  ballShadow.rotation.x = -QUARTER;
  scene.add(ball, ballShadow);

  // ---- Markierung des gesteuerten Spielers ----
  const marker = new Group();
  const arrowMap = arrowTexture();
  const markerMat = new SpriteMaterial({ map: arrowMap, transparent: true, depthWrite: false, fog: false });
  const cone = new Sprite(markerMat);
  cone.scale.setScalar(MARKER_SIZE);
  const ringGeo = new RingGeometry(2, 2.42, 32);
  const ringMat = new MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthWrite: false });
  const ring = new Mesh(ringGeo, ringMat);
  ring.rotation.x = -QUARTER;
  marker.add(cone, ring);
  scene.add(marker);

  let width = 1;
  let height = 1;
  let lastTime = Number.NaN;
  let focus = new Vector3(0, 0, 0);
  let zoom = 1;
  let anchor: ScreenPoint | null = null;
  let scorer = NONE;
  let cheering: TeamId | null = null;
  let slowFrames = 0;
  let frames = 0;
  let resized = true;
  let lastBallX = Number.NaN;
  let lastBallZ = Number.NaN;
  const probe = new Vector3();
  const axis = new Vector3();

  const lost = (event: Event): void => { event.preventDefault(); options.onLost(); };
  canvas.addEventListener('webglcontextlost', lost);

  const moodOf = (frame: Frame, index: number): Mood => {
    if (frame.phase === Phase.Goal && cheering !== null) return teamOf(index) === cheering ? 'cheer' : 'sad';
    if (frame.phase !== Phase.Ended || frame.score[0] === frame.score[1]) return 'play';
    const winner: TeamId = frame.score[0] > frame.score[1] ? 0 : 1;
    return teamOf(index) === winner ? 'cheer' : 'sad';
  };

  const placeBall = (frame: Frame, dt: number): void => {
    const { pos, z, owner, held } = frame.ball;
    const keeper = held && owner !== NONE ? frame.players[owner] : undefined;
    const x = (keeper ? keeper.pos.x + keeper.dir.x * HELD_REACH : pos.x) - HALF_W;
    const zWorld = (keeper ? keeper.pos.y + keeper.dir.y * HELD_REACH : pos.y) - HALF_H;
    const y = keeper ? HELD_HEIGHT : BALL_VISUAL_R + Math.max(0, z);
    ball.position.set(x, y, zWorld);
    const dx = Number.isNaN(lastBallX) ? 0 : x - lastBallX;
    const dz = Number.isNaN(lastBallZ) ? 0 : zWorld - lastBallZ;
    const moved = Math.hypot(dx, dz);
    if (moved > 0.001 && moved < 8 && dt > 0) {
      axis.set(dz / moved, 0, -dx / moved);
      ball.rotateOnWorldAxis(axis, moved / BALL_VISUAL_R);
    }
    lastBallX = x; lastBallZ = zWorld;
    const lift = Math.max(0, y - BALL_VISUAL_R);
    ballShadow.position.set(x, 0.07, zWorld);
    ballShadow.scale.setScalar(1 + lift * 0.12);
    ballShadowMat.opacity = keeper ? 0 : Math.max(0.15, 0.6 - lift * 0.05);
  };

  const placeMarker = (frame: Frame, time: number): void => {
    const index = frame.controlled[options.myTeam];
    const player = index === NONE ? undefined : frame.players[index];
    marker.visible = Boolean(player) && frame.phase !== Phase.Goal && frame.phase !== Phase.Ended;
    if (!player) { anchor = null; return; }
    const x = player.pos.x - HALF_W;
    const z = player.pos.y - HALF_H;
    marker.position.set(x, 0, z);
    cone.position.y = MARKER_HEIGHT + Math.sin(time * 5) * 0.22;
    ring.position.y = 0.09;
    probe.set(x, LABEL_HEIGHT, z).project(camera);
    anchor = marker.visible && probe.z < 1
      ? { x: (probe.x * 0.5 + 0.5) * width, y: (0.5 - probe.y * 0.5) * height }
      : null;
  };

  /** Blickpunkt: der Ball, etwas voraus in Spielrichtung der ballführenden Mannschaft, begrenzt aufs Feld. */
  const aim = (frame: Frame, view: RenderView, basis: ViewBasis, rig: Rig, dt: number): void => {
    const celebrating = frame.phase === Phase.Goal && scorer !== NONE && frame.players[scorer];
    const subject = celebrating ? frame.players[scorer].pos : frame.ball.pos;
    const { owner } = frame.ball;
    const towards = owner === NONE || celebrating ? 0 : (teamOf(owner) === 0 ? LOOK_AHEAD : -LOOK_AHEAD);
    const relX = subject.x + towards - HALF_W;
    const relY = subject.y - HALF_H;
    const forward = clamp(relX * basis.forwardX + relY * basis.forwardY, -rig.reachForward, rig.reachForward);
    const side = clamp((relX * basis.rightX + relY * basis.rightY) * rig.sideFollow, -rig.reachSide, rig.reachSide);
    probe.set(basis.forwardX * forward + basis.rightX * side, 0, basis.forwardY * forward + basis.rightY * side);
    const jump = probe.distanceTo(focus) > CAMERA_SNAP || Number.isNaN(lastTime);
    focus = jump ? probe.clone() : focus.lerp(probe, 1 - Math.exp(-dt * CAMERA_EASE));
    zoom += ((celebrating ? CHEER_ZOOM : 1) - zoom) * (1 - Math.exp(-dt * 3));
    camera.position.set(focus.x - basis.forwardX * rig.back * zoom, rig.height * zoom, focus.z - basis.forwardY * rig.back * zoom);
    camera.lookAt(focus.x + basis.forwardX * rig.ahead * zoom, celebrating ? FIGURE_HEIGHT * 0.5 : 0, focus.z + basis.forwardY * rig.ahead * zoom);
    if (camera.fov !== rig.fov) { camera.fov = rig.fov; camera.updateProjectionMatrix(); }
    stadium.hideSide(sideBehindCamera(basis));
    void view;
  };

  /** Bricht die Bildrate ein, wird in kleineren Schritten gröber gezeichnet statt zu ruckeln. */
  const watchSpeed = (dt: number): void => {
    frames += 1;
    if (dt > SLOW_FRAME) slowFrames += 1;
    if (frames < CHECK_FRAMES) return;
    if (slowFrames > CHECK_FRAMES * 0.6 && ratio > MIN_RATIO) {
      ratio = Math.max(MIN_RATIO, ratio * RATIO_STEP);
      resized = true;
    }
    frames = 0; slowFrames = 0;
  };

  /**
   * Eine neue Größe leert die Zeichenfläche. Deshalb wird sie erst unmittelbar vor dem nächsten Bild gesetzt,
   * sonst wäre für ein Bild nur Schwarz zu sehen.
   */
  const applySize = (): void => {
    if (!resized) return;
    resized = false;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  return {
    resize: (cssWidth, cssHeight): void => {
      width = Math.max(1, cssWidth);
      height = Math.max(1, cssHeight);
      resized = true;
    },
    draw: (frame, view): void => {
      applySize();
      const time = performance.now() / 1000;
      const dt = Number.isNaN(lastTime) ? 0 : Math.min(MAX_DT, Math.max(0, time - lastTime));
      const basis = basisFor({ mode: view.camera, flip: view.flip });
      if (frame.phase !== Phase.Goal && frame.phase !== Phase.Ended) { cheering = null; scorer = NONE; }
      figures.forEach((figure, i) => {
        const player = frame.players[i];
        if (!player) return;
        figure.update({ player, holding: frame.ball.held && frame.ball.owner === i, mood: moodOf(frame, i), scorer: i === scorer }, dt, time);
      });
      placeBall(frame, dt);
      aim(frame, view, basis, RIGS[view.camera], dt);
      camera.updateMatrixWorld();
      placeMarker(frame, time);
      renderer.render(scene, camera);
      watchSpeed(dt);
      lastTime = time;
    },
    onEvent: (event: SimEvent): void => {
      if (event.type === 'pass') figures[event.player]?.act('kick', 0.35);
      if (event.type === 'shot') figures[event.player]?.act('kick', 1);
      if (event.type === 'tackle') figures[event.player]?.act('tackle', 1);
      if (event.type === 'save') figures[event.player]?.act('save', 1);
      if (event.type === 'goal') { cheering = event.team; scorer = event.own ? NONE : event.player; }
    },
    anchor: (): ScreenPoint | null => anchor,
    dispose: (): void => {
      canvas.removeEventListener('webglcontextlost', lost);
      figures.forEach((figure) => figure.dispose());
      stadium.dispose();
      [ballGeo, ballShadowGeo, ringGeo].forEach((g) => g.dispose());
      [ballMat, ballShadowMat, markerMat, ringMat].forEach((m) => m.dispose());
      [shadowMap, ballMap, arrowMap].forEach((t) => t.dispose());
      renderer.dispose();
    },
  };
};
