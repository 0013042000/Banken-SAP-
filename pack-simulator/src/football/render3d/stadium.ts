/**
 * Stadion für das Spiel: Rasen mit Mähstreifen, Linien, Tore mit Netz, Werbebanden, Tribünen mit Publikum
 * und Flutlicht. Alles steht still und wird einmal gebaut.
 *
 * Koordinaten: Feld-x läuft entlang der Welt-X-Achse, Feld-y entlang der Welt-Z-Achse, die Feldmitte ist der Ursprung.
 */
import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PlaneGeometry, RepeatWrapping, RingGeometry, Sprite, SpriteMaterial, SRGBColorSpace,
  type BufferGeometry, type Material, type Texture,
} from 'three';
import { BOX_DEPTH, BOX_HALF, CENTER_R, GOAL_DEPTH, GOAL_HALF, PITCH_H, PITCH_W } from '../sim/index.ts';

export type StandSide = 'north' | 'south' | 'west' | 'east';

export interface Stadium {
  readonly root: Group;
  /** Blendet die Tribüne und Bande auf der Kameraseite aus, damit nichts im Bild steht. */
  readonly hideSide: (side: StandSide | null) => void;
  /** Tor gefallen: Das Netz beult sich an der Einschlagstelle aus, das Publikum springt auf. */
  readonly goal: (rightGoal: boolean, z: number, height: number, time: number) => void;
  /** Bewegt Netz, Publikum und Blitzlichter weiter. */
  readonly update: (time: number) => void;
  readonly dispose: () => void;
}

interface NetState {
  readonly right: boolean;
  readonly geometry: PlaneGeometry;
  hitAt: number;
  hitAcross: number;
  hitUp: number;
}

interface Seats {
  readonly group: Group;
  readonly width: number;
  readonly front: number;
  readonly rise: number;
  readonly run: number;
}

interface Flash {
  readonly sprite: Sprite;
  readonly material: SpriteMaterial;
  at: number;
  next: number;
}

export const HALF_W = PITCH_W / 2;
export const HALF_H = PITCH_H / 2;
/** Höhe der Latte. Die Figuren sind bewusst groß gezeichnet, das Tor passt dazu. */
export const GOAL_HEIGHT = 6.4;

const QUARTER = Math.PI / 2;
const APRON = 16;
const LINE_W = 0.34;
const LINE_Y = 0.04;
const SMALL_BOX_DEPTH = 6.5;
const SMALL_BOX_HALF = 11.5;
const PENALTY_SPOT = 12.5;
const CORNER_R = 1.8;
const POST_R = 0.28;
const BOARD_GAP = 5.5;
const BOARD_H = 2.3;
const STAND_GAP = 9.5;
const STAND_SLOPE = 0.92;
const STAND_LEN = 44;
const ROOF_DEPTH = 20;
const STRIPE_COUNT = 13;
const NET_COLS = 14;
const NET_ROWS = 7;
const NET_PUSH = 2.6;
const NET_SECONDS = 1.6;
const NET_SPREAD = 4.2;
const CHEER_SECONDS = 4.5;
const FLASH_COUNT = 14;
const FLASH_SECONDS = 0.16;
const CROWD_CALM = '#8d94aa';
const CROWD_LOUD = '#e3e8f5';
const CROWD_COLORS = ['#e9bf9d', '#cf9a72', '#f6d7c0', '#a06a43', '#2f6bff', '#ff3d5e', '#f5c542', '#ffffff', '#1c2440', '#38d6ff', '#7dff9c', '#c7c9d6'] as const;

const canvasTexture = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Texture => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
};

/** Feste Pseudozufallsfolge: Rasen und Publikum sehen bei jedem Start gleich aus. */
const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
};

const grassTexture = (): Texture => canvasTexture(256, 256, (g) => {
  const rnd = seeded(7);
  g.fillStyle = '#2a8a3e'; g.fillRect(0, 0, 128, 256);
  g.fillStyle = '#23783a'; g.fillRect(128, 0, 128, 256);
  // Feine Sprenkel, damit die Fläche nicht wie eine einfarbige Platte wirkt.
  for (let i = 0; i < 2600; i += 1) {
    g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.06)';
    g.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2, 1 + rnd() * 3);
  }
});

const crowdTexture = (): Texture => canvasTexture(512, 256, (g) => {
  const rnd = seeded(31);
  g.fillStyle = '#10162a'; g.fillRect(0, 0, 512, 256);
  for (let row = 0; row < 26; row += 1) {
    const y = 6 + row * 9.6;
    g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, y + 5, 512, 1);
    for (let x = (row % 2) * 4; x < 512; x += 8) {
      if (rnd() < 0.1) continue;
      g.fillStyle = CROWD_COLORS[Math.floor(rnd() * CROWD_COLORS.length)] ?? '#ffffff';
      g.globalAlpha = 0.55 + rnd() * 0.45;
      g.beginPath(); g.arc(x + rnd() * 2, y, 2.6, 0, Math.PI * 2); g.fill();
      g.fillRect(x - 2.4 + rnd(), y + 2, 5, 4);
    }
  }
  g.globalAlpha = 1;
});

const boardTexture = (): Texture => canvasTexture(1024, 64, (g) => {
  const panels = [['#0b1d4d', '#ffffff', 'ARIEL\'S EPIC PACKS'], ['#f5c542', '#10131c', 'TRAUMGLÜCK'], ['#10131c', '#38f2ff', 'DRAFT · 23'], ['#d81e4a', '#ffffff', 'ANPFIFF!']] as const;
  panels.forEach(([bg, fg, text], i) => {
    g.fillStyle = bg; g.fillRect(i * 256, 0, 256, 64);
    g.fillStyle = fg; g.font = '900 30px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, i * 256 + 128, 34, 236);
  });
});

const netTexture = (): Texture => canvasTexture(64, 64, (g) => {
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2;
  for (let i = 0; i <= 64; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 64); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(64, i); g.stroke(); }
});

const glowTexture = (): Texture => canvasTexture(128, 128, (g) => {
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.25, 'rgba(220,235,255,0.55)'); grad.addColorStop(1, 'rgba(180,210,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
});

export const createStadium = (maxAnisotropy: number): Stadium => {
  const root = new Group();
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const textures: Texture[] = [];
  const geo = <T extends BufferGeometry>(g: T): T => { geometries.push(g); return g; };
  const keep = <T extends Material>(m: T): T => { materials.push(m); return m; };
  const tex = (t: Texture): Texture => { textures.push(t); t.anisotropy = maxAnisotropy; return t; };
  const put = (g: BufferGeometry, m: Material, x: number, y: number, z: number, parent: Group = root): Mesh => {
    const o = new Mesh(g, m); o.position.set(x, y, z); parent.add(o); return o;
  };

  // ---- Rasen ----
  const grass = tex(grassTexture());
  grass.wrapS = RepeatWrapping; grass.wrapT = RepeatWrapping;
  grass.repeat.set(STRIPE_COUNT / 2, 5);
  const field = put(geo(new PlaneGeometry(PITCH_W, PITCH_H)), keep(new MeshLambertMaterial({ map: grass })), 0, 0, 0);
  field.rotation.x = -QUARTER;
  const apron = put(geo(new PlaneGeometry(PITCH_W + APRON * 6, PITCH_H + APRON * 6)), keep(new MeshLambertMaterial({ color: '#1b5e2e' })), 0, -0.03, 0);
  apron.rotation.x = -QUARTER;

  // ---- Linien ----
  const lineMat = keep(new MeshBasicMaterial({ color: '#f4f7fb', transparent: true, opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const strip = (x0: number, z0: number, x1: number, z1: number): void => {
    const w = Math.abs(x1 - x0) + LINE_W;
    const d = Math.abs(z1 - z0) + LINE_W;
    put(geo(new PlaneGeometry(w, d)), lineMat, (x0 + x1) / 2, LINE_Y, (z0 + z1) / 2).rotation.x = -QUARTER;
  };
  const box = (sign: number, depth: number, half: number): void => {
    const edge = sign * HALF_W;
    const inner = sign * (HALF_W - depth);
    strip(edge, -half, inner, -half); strip(edge, half, inner, half); strip(inner, -half, inner, half);
  };
  const ring = (x: number, z: number, radius: number, start = 0, length = Math.PI * 2): void => {
    put(geo(new RingGeometry(radius - LINE_W / 2, radius + LINE_W / 2, 48, 1, start, length)), lineMat, x, LINE_Y, z).rotation.x = -QUARTER;
  };
  const spot = (x: number, z: number): void => {
    put(geo(new CircleGeometry(0.55, 16)), lineMat, x, LINE_Y, z).rotation.x = -QUARTER;
  };
  strip(-HALF_W, -HALF_H, HALF_W, -HALF_H); strip(-HALF_W, HALF_H, HALF_W, HALF_H);
  strip(-HALF_W, -HALF_H, -HALF_W, HALF_H); strip(HALF_W, -HALF_H, HALF_W, HALF_H);
  strip(0, -HALF_H, 0, HALF_H);
  ring(0, 0, CENTER_R); spot(0, 0);
  [-1, 1].forEach((sign) => {
    box(sign, BOX_DEPTH, BOX_HALF);
    box(sign, SMALL_BOX_DEPTH, SMALL_BOX_HALF);
    spot(sign * (HALF_W - PENALTY_SPOT), 0);
  });
  // Eckviertelkreise: Der Ring liegt nach dem Kippen in der Bodenebene, der Startwinkel zeigt ins Feld.
  ring(-HALF_W, -HALF_H, CORNER_R, -QUARTER, QUARTER); ring(HALF_W, -HALF_H, CORNER_R, Math.PI, QUARTER);
  ring(-HALF_W, HALF_H, CORNER_R, 0, QUARTER); ring(HALF_W, HALF_H, CORNER_R, QUARTER, QUARTER);

  // ---- Tore ----
  const postMat = keep(new MeshLambertMaterial({ color: '#ffffff', emissive: '#555555' }));
  const net = tex(netTexture());
  net.wrapS = RepeatWrapping; net.wrapT = RepeatWrapping;
  const netMat = (repX: number, repY: number): MeshBasicMaterial => {
    const map = tex(net.clone());
    map.wrapS = RepeatWrapping; map.wrapT = RepeatWrapping; map.repeat.set(repX, repY); map.needsUpdate = true;
    return keep(new MeshBasicMaterial({ map, transparent: true, opacity: 0.6, side: DoubleSide, depthWrite: false }));
  };
  const goalWidth = GOAL_HALF * 2;
  const nets: NetState[] = [];
  const postGeo = geo(new CylinderGeometry(POST_R, POST_R, GOAL_HEIGHT, 10));
  const barGeo = geo(new CylinderGeometry(POST_R, POST_R, goalWidth + POST_R * 2, 10));
  const backNet = netMat(goalWidth / 1.2, GOAL_HEIGHT / 1.2);
  const sideNet = netMat(GOAL_DEPTH / 1.2, GOAL_HEIGHT / 1.2);
  const topNet = netMat(GOAL_DEPTH / 1.2, goalWidth / 1.2);
  [-1, 1].forEach((sign) => {
    const lineX = sign * HALF_W;
    const backX = sign * (HALF_W + GOAL_DEPTH);
    put(postGeo, postMat, lineX, GOAL_HEIGHT / 2, -GOAL_HALF); put(postGeo, postMat, lineX, GOAL_HEIGHT / 2, GOAL_HALF);
    put(barGeo, postMat, lineX, GOAL_HEIGHT, 0).rotation.x = QUARTER;
    const backGeo = geo(new PlaneGeometry(goalWidth, GOAL_HEIGHT, NET_COLS, NET_ROWS));
    put(backGeo, backNet, backX, GOAL_HEIGHT / 2, 0).rotation.y = QUARTER;
    nets.push({ right: sign > 0, geometry: backGeo, hitAt: Number.NEGATIVE_INFINITY, hitAcross: 0, hitUp: 0 });
    put(geo(new PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT)), sideNet, (lineX + backX) / 2, GOAL_HEIGHT / 2, -GOAL_HALF);
    put(geo(new PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT)), sideNet, (lineX + backX) / 2, GOAL_HEIGHT / 2, GOAL_HALF);
    put(geo(new PlaneGeometry(GOAL_DEPTH, goalWidth)), topNet, (lineX + backX) / 2, GOAL_HEIGHT, 0).rotation.x = QUARTER;
  });

  // ---- Banden und Tribünen: einmal für die Nordseite gebaut, für die anderen Seiten gedreht ----
  const boards = tex(boardTexture());
  boards.wrapS = RepeatWrapping;
  const crowd = tex(crowdTexture());
  crowd.wrapS = RepeatWrapping;
  const wallMat = keep(new MeshLambertMaterial({ color: '#0c1326' }));
  const roofMat = keep(new MeshLambertMaterial({ color: '#080d1b' }));
  const lampMat = keep(new MeshBasicMaterial({ color: '#e9f4ff' }));
  const glow = tex(glowTexture());
  const glowMat = keep(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85, fog: false }));

  const sides: Partial<Record<StandSide, Group>> = {};
  const crowdMaps: Texture[] = [];
  const crowdMats: MeshBasicMaterial[] = [];
  const seats: Seats[] = [];
  const buildSide = (side: StandSide, turn: number, length: number, offset: number): void => {
    const group = new Group();
    group.rotation.y = turn;
    const boardMap = tex(boards.clone());
    boardMap.wrapS = RepeatWrapping; boardMap.repeat.set(length / 46, 1); boardMap.needsUpdate = true;
    put(geo(new PlaneGeometry(length, BOARD_H)), keep(new MeshBasicMaterial({ map: boardMap })), 0, BOARD_H / 2, -(offset + BOARD_GAP), group);
    const crowdMap = tex(crowd.clone());
    crowdMap.wrapS = RepeatWrapping; crowdMap.wrapT = RepeatWrapping; crowdMap.repeat.set(length / 52, 1); crowdMap.needsUpdate = true;
    crowdMaps.push(crowdMap);
    const standW = length + STAND_GAP * 2 + 30;
    const rise = Math.cos(STAND_SLOPE) * STAND_LEN;
    const run = Math.sin(STAND_SLOPE) * STAND_LEN;
    const front = -(offset + STAND_GAP);
    const crowdMat = keep(new MeshBasicMaterial({ map: crowdMap, color: CROWD_CALM }));
    crowdMats.push(crowdMat);
    const stand = put(geo(new PlaneGeometry(standW, STAND_LEN)), crowdMat, 0, 2.4 + rise / 2, front - run / 2, group);
    stand.rotation.x = -STAND_SLOPE;
    seats.push({ group, width: standW, front, rise, run });
    put(geo(new BoxGeometry(standW, 2.4, 1)), wallMat, 0, 1.2, front, group);
    put(geo(new BoxGeometry(standW, rise + 14, 2)), wallMat, 0, (rise + 14) / 2, front - run - 1, group);
    put(geo(new BoxGeometry(standW, 1.2, ROOF_DEPTH)), roofMat, 0, rise + 14, front - run + ROOF_DEPTH / 2 - 2, group);
    put(geo(new BoxGeometry(standW * 0.92, 0.7, 0.8)), lampMat, 0, rise + 13.1, front - run + ROOF_DEPTH - 2.4, group);
    [-0.36, 0, 0.36].forEach((k) => {
      const lamp = new Sprite(glowMat);
      lamp.scale.setScalar(26);
      lamp.position.set(k * standW, rise + 13.4, front - run + ROOF_DEPTH - 2.4);
      group.add(lamp);
    });
    root.add(group);
    sides[side] = group;
  };
  buildSide('north', 0, PITCH_W, HALF_H);
  buildSide('south', Math.PI, PITCH_W, HALF_H);
  buildSide('west', QUARTER, PITCH_H, HALF_W + GOAL_DEPTH);
  buildSide('east', -QUARTER, PITCH_H, HALF_W + GOAL_DEPTH);

  // ---- Blitzlichter im Publikum: wenige kleine Lichtpunkte, die kurz aufleuchten und woanders wieder erscheinen ----
  const rnd = seeded(97);
  const flashMat = keep(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false }));
  const flashes: Flash[] = Array.from({ length: FLASH_COUNT }, () => {
    const material = keep(flashMat.clone());
    const sprite = new Sprite(material);
    sprite.scale.setScalar(3.4);
    return { sprite, material, at: Number.NEGATIVE_INFINITY, next: rnd() * 3 };
  });
  const calm = new Color(CROWD_CALM);
  const loud = new Color(CROWD_LOUD);
  let cheerAt = Number.NEGATIVE_INFINITY;

  const moveFlash = (flash: Flash, time: number, excited: boolean): void => {
    const seat = seats[Math.floor(rnd() * seats.length)];
    if (!seat) return;
    const up = 0.08 + rnd() * 0.84;
    seat.group.add(flash.sprite);
    flash.sprite.position.set((rnd() - 0.5) * seat.width * 0.9, 3.2 + seat.rise * up, seat.front - seat.run * up + 0.6);
    flash.at = time;
    flash.next = time + (excited ? 0.15 + rnd() * 0.5 : 1.2 + rnd() * 4.5);
  };

  const moveNet = (net: NetState, time: number): void => {
    const age = time - net.hitAt;
    if (age > NET_SECONDS + 0.2) return;
    const swing = age < NET_SECONDS ? Math.exp(-age * 2.6) * Math.cos(age * 13) : 0;
    const spots = net.geometry.attributes.position;
    if (!spots) return;
    for (let i = 0; i < spots.count; i += 1) {
      const across = spots.getX(i) - net.hitAcross;
      const upward = spots.getY(i) - net.hitUp;
      // Der Rand hängt am Gestänge und bewegt sich nicht.
      const hold = Math.min(1, (GOAL_HALF - Math.abs(spots.getX(i))) / 1.6) * Math.min(1, (GOAL_HEIGHT / 2 - spots.getY(i)) / 1.6);
      const near = Math.exp(-(across * across + upward * upward) / (NET_SPREAD * NET_SPREAD));
      spots.setZ(i, (net.right ? NET_PUSH : -NET_PUSH) * swing * near * Math.max(0, hold));
    }
    spots.needsUpdate = true;
  };

  return {
    root,
    goal: (rightGoal, z, height, time): void => {
      cheerAt = time;
      const net = nets.find((candidate) => candidate.right === rightGoal);
      if (!net) return;
      net.hitAt = time;
      // Das Rücknetz ist um die Hochachse gedreht: Seine Breite läuft entgegen der Welt-Z-Achse.
      net.hitAcross = -z;
      net.hitUp = height - GOAL_HEIGHT / 2;
    },
    update: (time): void => {
      nets.forEach((net) => moveNet(net, time));
      const cheer = Math.max(0, 1 - (time - cheerAt) / CHEER_SECONDS);
      const hop = cheer > 0 ? Math.abs(Math.sin(time * 9)) * 0.016 * cheer : 0;
      crowdMaps.forEach((map) => { map.offset.y = hop; });
      crowdMats.forEach((material) => { material.color.copy(calm).lerp(loud, cheer * 0.8); });
      flashes.forEach((flash) => {
        if (time >= flash.next) moveFlash(flash, time, cheer > 0);
        const age = time - flash.at;
        flash.material.opacity = age >= 0 && age < FLASH_SECONDS ? 0.95 * (1 - age / FLASH_SECONDS) : 0;
      });
    },
    hideSide: (hidden): void => {
      (Object.keys(sides) as StandSide[]).forEach((side) => {
        const group = sides[side];
        if (group) group.visible = side !== hidden;
      });
    },
    dispose: (): void => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      root.removeFromParent();
    },
  };
};
