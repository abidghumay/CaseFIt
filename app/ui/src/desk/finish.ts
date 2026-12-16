import * as T from 'three';
import type { buildGallery } from '../Gallery.js';
import type { Plan } from '@casefit/studio';

type Brush = CanvasRenderingContext2D;
function paint(w: number, h: number, draw: (ctx: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}
function rosette(c: Brush, x: number, y: number, r: number, ink: string) {
  c.save();
  c.translate(x, y);
  c.strokeStyle = ink;
  c.lineWidth = Math.max(1, r / 70);
  for (const k of [1, 0.95, 0.77, 0.27, 0.21]) {
    c.beginPath();
    c.arc(0, 0, r * k, 0, Math.PI * 2);
    c.stroke();
  }
  for (let i = 0; i < 24; i++) {
    c.rotate(Math.PI / 12);
    c.beginPath();
    c.moveTo(0, r * 0.24);
    c.bezierCurveTo(-0.11 * r, 0.49 * r, -0.055 * r, 0.62 * r, 0, r * 0.75);
    c.bezierCurveTo(0.055 * r, 0.62 * r, 0.11 * r, 0.49 * r, 0, r * 0.24);
    c.stroke();
    c.fillStyle = ink;
    c.fillRect(-r * 0.019, r * 0.84, r * 0.038, r * 0.038);
  }
  c.restore();
}
function marbling(c: Brush, seed: number, amount: number) {
  let n = seed;
  const rand = () => (n = (Math.imul(1664525, n) + 1013904223) >>> 0) / 4294967296;
  const { width: w, height: h } = c.canvas;
  c.save();
  for (let i = 0; i < amount; i++) {
    const x = rand() * w,
      y = rand() * h;
    c.globalAlpha = rand() * 0.14;
    c.fillStyle = rand() > 0.45 ? '#ffd89e' : '#180b06';
    c.fillRect(x, y, rand() * 2 + 1, rand() * 2 + 1);
  }
  for (let i = 0; i < 24; i++) {
    let x = rand() * w,
      y = rand() * h;
    c.globalAlpha = 0.065;
    c.strokeStyle = i % 3 ? '#ffe6ba' : '#040100';
    c.lineWidth = rand() * 2;
    c.beginPath();
    c.moveTo(x, y);
    for (let j = 0; j < 19; j++) {
      x += rand() * 24 - 4;
      y += rand() * 18 - 6;
      c.lineTo(x, y);
    }
    c.stroke();
  }
  c.restore();
}

function arcade(c: Brush) {
  const stone = c.createLinearGradient(0, 0, 512, 0);
  stone.addColorStop(0, '#221710');
  stone.addColorStop(0.37, '#6c4731');
  stone.addColorStop(1, '#392315');
  c.fillStyle = stone;
  c.fillRect(0, 0, 512, 640);
  function arch(inset: number) {
    c.beginPath();
    c.moveTo(42 + inset, 612);
    c.arc(256, 273, 214 - inset, Math.PI, 2 * Math.PI);
    c.lineTo(470 - inset, 612);
    c.closePath();
  }
  arch(0);
  c.fillStyle = '#160f0e';
  c.fill();
  for (const r of [-9, 0, 4, 12, 23, 28, 35]) {
    arch(r);
    c.strokeStyle = r === 0 || r === 23 ? '#150b07' : r === 4 || r === 35 ? '#d39752' : '#895830';
    c.lineWidth = r === 0 ? 9 : r === 12 ? 7 : 2;
    c.stroke();
  }
  c.save();
  arch(38);
  c.clip();
  const shade = c.createLinearGradient(0, 0, 512, 0);
  shade.addColorStop(0.14, '#160f0a');
  shade.addColorStop(0.48, '#56341e');
  shade.addColorStop(0.86, '#170e08');
  c.fillStyle = shade;
  c.fillRect(0, 0, 512, 640);
  const bulb = c.createRadialGradient(256, 230, 10, 256, 245, 256);
  bulb.addColorStop(0, '#e7953f');
  bulb.addColorStop(0.44, '#a3551c88');
  bulb.addColorStop(1, '#4a280000');
  c.fillStyle = bulb;
  c.fillRect(0, 0, 512, 640);
  for (let i = 0; i < 27; i++) {
    const a = (i * Math.PI) / 26;
    c.beginPath();
    c.moveTo(256 + 154 * Math.cos(a), 276 - 154 * Math.sin(a));
    c.lineTo(256 + 178 * Math.cos(a), 276 - 178 * Math.sin(a));
    c.strokeStyle = '#deb364';
    c.lineWidth = 1.4;
    c.stroke();
  }
  for (const x of [99, 284]) {
    c.strokeStyle = '#a36937';
    c.strokeRect(x, 305, 129, 239);
    c.strokeStyle = '#3c1e11';
    c.strokeRect(x + 6, 311, 117, 227);
    rosette(c, x + 64, 425, 46, '#976332');
  }
  c.restore();
  c.fillStyle = '#2a1911';
  c.fillRect(0, 574, 512, 66);
  for (const y of [38, 46, 573, 581, 619]) {
    c.fillStyle = '#c88941';
    c.fillRect(0, y, 512, 2);
  }
  for (const x of [53, 459]) rosette(c, x, 100, 30, '#c58c49');
  marbling(c, 315, 62000);
}
function paving(c: Brush) {
  c.fillStyle = '#865d3e';
  c.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const x = i * 256,
        y = j * 256;
      c.fillStyle = (i + j) % 2 ? '#a47953' : '#956947';
      c.fillRect(x + 1, y + 1, 254, 254);
      c.strokeStyle = '#c49762';
      c.lineWidth = 2;
      c.strokeRect(x + 6, y + 6, 244, 244);
      for (const sx of [1, -1])
        for (const sy of [1, -1]) {
          c.save();
          c.translate(x + (sx === 1 ? 0 : 256), y + (sy === 1 ? 0 : 256));
          c.scale(sx, sy);
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(22, 0);
          c.lineTo(0, 22);
          c.fillStyle = '#48311d';
          c.fill();
          c.restore();
        }
    }
  marbling(c, 125, 195000);
}
function textile(c: Brush) {
  c.fillStyle = '#8e2016';
  c.fillRect(0, 0, 640, 336);
  c.strokeStyle = '#f7bf67';
  c.lineWidth = 6;
  c.strokeRect(6, 6, 628, 324);
  c.strokeRect(27, 27, 586, 282);
  for (let i = 0; i < 18; i++) {
    c.fillStyle = '#e6b359';
    c.fillRect(39 + i * 32, 13, 13, 6);
    c.fillRect(39 + i * 32, 317, 13, 6);
  }
  for (const x of [113, 320, 527]) {
    c.save();
    c.translate(x, 168);
    c.rotate(Math.PI / 4);
    c.fillStyle = '#451c23';
    const r = x === 320 ? 90 : 53;
    c.fillRect(-r, -r, 2 * r, 2 * r);
    c.strokeRect(-r, -r, 2 * r, 2 * r);
    rosette(c, 0, 0, r * 0.95, '#ffc968');
    c.restore();
  }
  marbling(c, 120, 53000);
}

// The extra materials are local to the desk's miniature. All physical dimensions
// and positions still come from the shared studio scene.
export function finish(
  room: ReturnType<typeof buildGallery>,
  layout: Plan['layout'],
  mounts: Map<string, T.Group>,
) {
  const { materials: m, scene, walls, lamps } = room;
  const brass = new T.MeshStandardMaterial({ color: 0xde9d52, metalness: 0.32, roughness: 0.4 });
  const bronze = new T.MeshStandardMaterial({ color: 0x623519, roughness: 0.58 });
  const line = new T.MeshBasicMaterial({ color: 0xf7bf6b });
  const wood = new T.MeshStandardMaterial({ color: 0x301b13 });
  const add = (
    parent: T.Object3D,
    geometry: T.BufferGeometry,
    material: T.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const slab = (
    parent: T.Object3D,
    material: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) => add(parent, new T.BoxGeometry(w, h, d), material, x, y, z);
  m.frame.color.set(0xb3824b);
  m.glass.color.set(0xffe7c3);
  m.glass.opacity = 0.14;
  m.oak.color.set(0x462312);
  m.trim.color.set(0xb67b37);
  m.stone.color.set(0x55371f);
  m.tile.map = paint(1024, 1024, paving);
  m.tile.map.repeat.set(0.25, 0.25);
  m.tile.color.set(0xd8c5b0);
  m.edge.color.set(0x362014);
  m.silk.color.set(0xf2d5a2);
  const mural = paint(512, 640, arcade);
  const panel = new T.MeshBasicMaterial({ map: mural });
  const pillar = new T.MeshStandardMaterial({ color: 0x99623a, roughness: 0.6, flatShading: true });
  for (const { mesh, width: w, height: h } of walls) {
    if (w < 2 || h < 1.5) continue;
    const n = Math.min(8, Math.max(1, Math.floor(w / 3))),
      size = w / n;
    // Inward wall face is local -Z. Leave windows visible in front of the lining.
    for (let i = 0; i < n; i++) {
      const arch = add(
        mesh,
        new T.PlaneGeometry(size, h - 0.2),
        panel,
        size * (i + 0.5),
        h / 2 - 0.04,
        -0.005,
      );
      arch.rotation.y = Math.PI;
    }
    for (let i = 0; i <= n; i++) {
      const x = i * size,
        r = Math.min(0.125, size * 0.06);
      add(mesh, new T.CylinderGeometry(r * 0.81, r, h - 0.42, 16), pillar, x, h * 0.5, -0.055);
      for (const [y, height] of [
        [0.15, 0.18],
        [0.29, 0.06],
        [h - 0.36, 0.08],
        [h - 0.27, 0.1],
      ] as const)
        add(mesh, new T.CylinderGeometry(1.38 * r, 1.38 * r, height, 16), brass, x, y, -0.055);
    }
    slab(mesh, wood, w / 2, h - 0.06, 0.015, w + 0.16, 0.18, 0.36);
    slab(mesh, brass, w / 2, h + 0.05, 0.015, w + 0.23, 0.065, 0.43);
    slab(mesh, line, w / 2, h - 0.15, -0.16, w + 0.15, 0.023, 0.018);
    // Layered brass edge around the entire model, including the open cutaway.
    const rim = new T.Group();
    rim.position.copy(mesh.position);
    rim.rotation.copy(mesh.rotation);
    scene.add(rim);
    slab(rim, wood, w / 2, -0.23, 0, w + 0.25, 0.44, 0.24);
    slab(rim, brass, w / 2, -0.07, 0, w + 0.31, 0.075, 0.3);
    slab(rim, bronze, w / 2, -0.43, 0, w + 0.35, 0.09, 0.34);
    slab(rim, line, w / 2, -0.34, 0.13, w + 0.29, 0.017, 0.017);
  }
  if (!walls.some((w) => w.width >= 2 && w.height >= 1.5)) {
    mural.dispose();
    panel.dispose();
  }
  // The central inlay belongs to the rectangular East Gallery sample.
  const floor = layout.zones[0]?.polygonM;
  if (
    layout.zones.length === 1 &&
    floor?.length === 4 &&
    floor.every((p) => (p.xM === 0 || p.xM === 12) && (p.yM === 0 || p.yM === 8))
  ) {
    const seal = paint(512, 512, (c) => {
      c.fillStyle = '#2e1d1488';
      c.beginPath();
      c.arc(256, 256, 247, 0, Math.PI * 2);
      c.fill();
      rosette(c, 256, 256, 245, '#ffca79');
    });
    const medallion = new T.MeshBasicMaterial({
      map: seal,
      transparent: true,
      depthWrite: false,
      opacity: 0.77,
    });
    add(scene, new T.PlaneGeometry(4, 4), medallion, 6, 0.014, -4).rotation.x = -Math.PI / 2;
    for (const k of [0.24, 0.31])
      for (const sign of [-1, 1]) {
        slab(scene, brass, 6, 0.012, -4 + sign * (4 - k), 12 - 2 * k, 0.009, 0.023);
        slab(scene, brass, 6 + sign * (6 - k), 0.012, -4, 0.023, 0.009, 8 - 2 * k);
      }
  }
  const occlusion = paint(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 8, 64, 64, 64);
    g.addColorStop(0, '#160702e8');
    g.addColorStop(0.66, '#13050085');
    g.addColorStop(1, '#17080000');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  const shadow = new T.MeshBasicMaterial({ map: occlusion, transparent: true, depthWrite: false });
  for (const p of layout.environment.placements) {
    const lamp = lamps.get(p.caseId)!;
    const stand = lamp.parent!,
      w = p.widthM,
      d = p.depthM,
      b = p.baseM;
    lamp.intensity = 6;
    add(stand, new T.PlaneGeometry(w * 2.4, d * 2.4), shadow, 0, 0.016, 0).rotation.x = -Math.PI / 2;
    slab(stand, wood, 0, 0.065, 0, w + 0.11, 0.1, d + 0.11);
    slab(stand, brass, 0, b - 0.015, 0, w + 0.12, 0.075, d + 0.12);
    for (const sign of [-1, 1]) {
      slab(stand, brass, 0, b + p.heightM, (sign * d) / 2, w + 0.05, 0.044, 0.048);
      slab(stand, brass, (sign * w) / 2, b + p.heightM, 0, 0.048, 0.044, d + 0.05);
    }
    if (b > 0.4)
      for (const sign of [-1, 1]) {
        for (const y of [0.23, b - 0.105])
          slab(stand, brass, 0, y, sign * (d / 2 + 0.005), w * 0.92, 0.018, 0.024);
        for (const side of [-1, 1])
          slab(
            stand,
            brass,
            side * (w / 2 - 0.075),
            b / 2 + 0.05,
            sign * (d / 2 + 0.005),
            0.026,
            b - 0.27,
            0.024,
          );
      }
  }
  if (!lamps.size) {
    shadow.dispose();
    occlusion.dispose();
  }
  const piece = layout.objects.find((o) => o.objectId === 'obj-mounted-1');
  const mount = mounts.get('obj-mounted-1');
  if (mount && piece) {
    const { widthM: w, heightM: h, depthM: d } = piece.mountedDimensionsM;
    const base = mount.children[0]!.position;
    const face = new T.MeshBasicMaterial({ map: paint(640, 336, textile) });
    add(mount, new T.PlaneGeometry(w * 0.96, h * 0.94), face, base.x, base.y, d / 2 + 0.03);
  }
}
