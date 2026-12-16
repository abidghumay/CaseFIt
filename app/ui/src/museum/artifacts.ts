import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Point = [number, number, number];
type Profile = [number, number][];
type Paint = T.MeshStandardMaterial;
type Canvas = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const tau = 2 * PI;
const polar = (a: number, r: number, y: number): Point => [r * sin(a), y, r * cos(a)];

function canvas(w: number, h: number) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el.getContext('2d')!;
}

function finish(color: number, roughness = 0.48, metalness = 0.25, art?: Canvas) {
  const map = art ? new T.CanvasTexture(art.canvas) : null;
  if (map) {
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    map.wrapS = T.RepeatWrapping;
  }
  return new T.MeshStandardMaterial({ color, roughness, metalness, map });
}

// Generate a single reusable alpha mask for oxidation and stone inclusions.
let grain: HTMLCanvasElement | undefined;
function grainMask() {
  if (grain) return grain;
  const c = canvas(512, 512);
  let seed = 41;
  for (const size of [16, 42, 128, 512]) {
    const layer = canvas(size, size);
    const pixels = layer.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      seed = (seed * 16807) % 2147483647;
      if (seed % 10 < 3) pixels.data[i * 4 + 3] = 255;
    }
    layer.putImageData(pixels, 0, 0);
    c.globalAlpha = size === 512 ? 0.55 : 0.34;
    c.drawImage(layer.canvas, 0, 0, 512, 512);
  }
  grain = c.canvas;
  return grain;
}

function mottled(base: string, flecks: string, metalness: number, roughness: number, stone = false) {
  const c = canvas(512, 512);
  c.drawImage(grainMask(), 0, 0);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = flecks;
  c.fillRect(0, 0, 512, 512);
  c.globalCompositeOperation = 'destination-over';
  c.fillStyle = base;
  c.fillRect(0, 0, 512, 512);
  c.globalCompositeOperation = 'source-over';
  if (stone) {
    c.strokeStyle = '#fff4d6';
    for (let i = 1; i < 45; i++) {
      c.globalAlpha = 0.08 + 0.08 * sin(i * 3);
      c.lineWidth = 1.6 + 1.4 * cos(i * 7);
      c.beginPath();
      for (let x = 0; x <= 512; x += 4) c.lineTo(x, i * 12 + 7 * sin((x * tau) / 512 + i * 0.35));
      c.stroke();
    }
  }
  const mat = finish(0xffffff, roughness, metalness, c);
  mat.bumpMap = mat.map;
  mat.bumpScale = stone ? 0.08 : 0.19;
  return mat;
}

const bronze = () => mottled('#a97639', '#28463c', 0.52, 0.48);
const gilding = () => mottled('#ffc561', '#7f431b', 0.5, 0.33);

function surface(nx: number, ny: number, fn: (u: number, v: number) => Point) {
  const g = new T.PlaneGeometry(1, 1, nx, ny);
  const { position, uv } = g.attributes;
  for (let i = 0; i < position!.count; i++) {
    position!.setXYZ(i, ...fn(uv!.getX(i), uv!.getY(i)));
  }
  g.computeVertexNormals();
  return g;
}

function turned(profile: Profile, segments = 72) {
  return new T.LatheGeometry(
    profile.map(([r, y]) => new T.Vector2(r, y)),
    segments,
    -PI,
  );
}

// Bake transforms and batch all ornamentation by finish. Even hundreds of
// individually modelled beads or flutes then take just a few draw calls.
class Model {
  private parts = new Map<Paint, T.BufferGeometry[]>();

  add(mat: Paint, geo: T.BufferGeometry) {
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position!.count }, (_, i) => i));
    this.parts.get(mat)!.push(geo);
    return geo;
  }

  oval(mat: Paint, at: Point, scale: Point, roll = 0, yaw = 0, sides = 12) {
    return this.add(
      mat,
      new T.SphereGeometry(1, sides, sides / 2)
        .scale(...scale)
        .rotateZ(roll)
        .rotateY(yaw)
        .translate(...at),
    );
  }

  ring(mat: Paint, radius: number, y: number, width: number) {
    return this.add(mat, new T.TorusGeometry(radius, width, 6, 56).rotateX(PI / 2).translate(0, y, 0));
  }

  line(mat: Paint, radius: number, points: Point[], closed = false, sides = 8) {
    const path = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
      closed,
    );
    const steps = points.length * (sides <= 6 || points.length > 20 ? 2 : 4);
    return this.add(mat, new T.TubeGeometry(path, steps, radius, sides, closed));
  }

  build() {
    const group = new T.Group();
    for (const [mat, parts] of this.parts) {
      const mesh = new T.Mesh(parts.length > 1 ? mergeGeometries(parts)! : parts[0]!, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    const bounds = new T.Box3().setFromObject(group);
    const center = bounds.getCenter(new T.Vector3()).negate();
    const size = bounds.getSize(new T.Vector3());
    group.children.forEach((part) => part.position.copy(center));
    group.scale.setScalar(1 / Math.max(size.x, size.y, size.z));
    return group;
  }
}

function lamp(m: Model) {
  const body = bronze(),
    gold = gilding(),
    recess = finish(0x211512, 0.8);
  m.add(
    body,
    turned([
      [0, 0],
      [66, 0],
      [68, 4],
      [68, 11],
      [59, 14],
      [53, 23],
      [53, 34],
      [65, 44],
      [78, 56],
      [92, 77],
      [103, 102],
      [106, 120],
      [104, 132],
      [98, 137],
      [53, 140],
      [50, 136],
      [52, 127],
      [83, 114],
      [78, 87],
      [60, 61],
      [0, 44],
    ]).scale(1, 1, 0.82),
  );
  for (const [r, y, w] of [
    [66, 10, 3],
    [53, 28, 2],
    [53, 139, 3],
    [101, 134, 2],
  ] as const) {
    m.ring(gold, r, y, w).scale(1, 1, 0.82);
  }
  // The nozzle tapers into the side of the reservoir.
  const spout = turned([
    [0, 57],
    [16, 61],
    [29, 75],
    [33, 91],
    [31, 112],
    [29, 134],
    [27, 140],
    [20, 141],
    [18, 134],
    [0, 109],
  ]);
  const p = spout.attributes.position!;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + 66 + 0.79 * (p.getY(i) - 57));
  spout.computeVertexNormals();
  m.add(body, spout);
  m.ring(gold, 24, 140, 3).translate(131, 0, 0);
  m.oval(recess, [131, 138, 0], [21, 2, 21]);
  m.oval(recess, [0, 119, 0], [59, 2, 53]);

  const neck: Point[] = [
    [-91, 100, 0],
    [-134, 143, 0],
    [-144, 196, 0],
    [-127, 235, 0],
    [-94, 255, 0],
    [-56, 252, 0],
    [-34, 232, 0],
    [-31, 205, 0],
    [-47, 190, 0],
    [-62, 194, 0],
  ];
  m.line(body, 15, neck, false, 18);
  m.oval(body, [-49, 193, 0], [23, 15, 17], 0.06, 0, 24);
  m.add(gold, new T.ConeGeometry(10, 32, 20).rotateZ(1.25).translate(-76, 198, 0));
  m.line(body, 6, [
    [-40, 236, 0],
    [-21, 216, 0],
    [-6, 208, 0],
  ]);
  m.oval(body, [-6, 208, 0], [7, 6, 6]);
  for (const s of [-1, 1]) {
    m.line(
      gold,
      2.4,
      neck.slice(0, 8).map(([x, y]) => [x, y, 14 * s]),
    );
    m.oval(gold, [-51, 198, 16 * s], [5, 5, 2]);
    m.oval(recess, [-51, 198, 18 * s], [2.8, 2.8, 1]);
    for (let i = 0; i < 5; i++) {
      const a = 0.5 + 0.58 * i;
      m.oval(body, [-88 + 55 * cos(a), 201 + 52 * sin(a), 12 * s], [20, 6, 6], a + 1.1);
    }
    m.oval(body, [-98, 130, 42 * s], [31, 31, 15], 0, 0, 24);
    for (let i = 0; i < 10; i++) {
      const a = (tau * i) / 10;
      m.oval(gold, [-98 + 15 * cos(a), 130 + 15 * sin(a), 55 * s], [11, 4.6, 5], a);
    }
    m.oval(gold, [-98, 130, 59 * s], [7, 7, 6]);
    const branch = (t: number): Point => {
      const a = -0.68 + t * 0.18;
      return [(92 + 1.36 * t) * sin(a), 79 + t * 3.25, s * (76 + 1.07 * t) * cos(a)];
    };
    m.line(
      gold,
      2,
      Array.from({ length: 9 }, (_, i) => branch(i)),
    );
    for (let i = 0; i < 7; i++) {
      const [x, y, z] = branch(i + 1);
      for (const d of [-1, 1]) {
        const angle = -0.5 + i * 0.18;
        m.oval(
          gold,
          [x + 9 * cos(angle), y + 9 * d, z + s * (3 * d - 9 * sin(angle))],
          [15, 4, 4],
          d * 0.75,
          s * angle,
        );
      }
    }
  }
}

function mantle(m: Model) {
  const c = canvas(1024, 2048);
  const dye = c.createLinearGradient(0, 0, 0, 2048);
  for (const [stop, color] of [
    [0, '#ac1622'],
    [0.18, '#92121b'],
    [0.36, '#76141a'],
    [0.6, '#450608'],
    [0.77, '#350509'],
    [0.84, '#6f1117'],
    [1, '#4b080b'],
  ] as const)
    dye.addColorStop(stop, color);
  c.fillStyle = dye;
  c.fillRect(0, 0, 1024, 2048);
  c.fillStyle = '#6e0a12';
  c.fillRect(0, 26, 1024, 108);
  c.fillStyle = c.strokeStyle = '#f2b859';
  for (const y of [25, 35, 120, 130]) c.fillRect(0, y, 1024, 5);
  c.lineWidth = 9;
  for (let x = 0; x < 1024; x += 128) {
    c.beginPath();
    c.moveTo(x - 5, 108);
    c.lineTo(x + 88, 108);
    c.lineTo(x + 88, 74);
    c.lineTo(x + 52, 74);
    c.lineTo(x + 52, 90);
    c.lineTo(x + 24, 90);
    c.lineTo(x + 24, 52);
    c.lineTo(x + 112, 52);
    c.lineTo(x + 112, 108);
    c.lineTo(x + 130, 108);
    c.stroke();
  }
  c.globalAlpha = 0.68;
  c.drawImage(grainMask(), 0, 0, 1024, 2048);
  c.globalAlpha = 0.3;
  c.strokeStyle = '#210705';
  c.lineWidth = 2;
  c.beginPath();
  for (let x = -2048; x < 1024; x += 5) {
    c.moveTo(x, 0);
    c.lineTo(x + 2048, 2048);
  }
  c.stroke();
  const wool = finish(0xffffff, 0.95, 0, c);
  wool.side = T.DoubleSide;
  wool.bumpMap = wool.map;
  wool.bumpScale = 0.38;
  // Sweep the fabric along a continuous S-fold, so the woven border drapes
  // down in front and the rolled ends remain visible from the sides.
  const fold = new T.CatmullRomCurve3(
    [
      [-91, 3],
      [82, 4],
      [101, 15],
      [94, 27],
      [27, 33],
      [-83, 33],
      [-99, 44],
      [-79, 55],
      [70, 55],
      [88, 64],
      [71, 77],
      [-85, 77],
      [-118, 86],
      [-99, 105],
      [-58, 123],
      [-12, 138],
      [48, 117],
      [86, 101],
      [109, 78],
      [122, 43],
    ].map(([z, y]) => new T.Vector3(0, y, z)),
  );
  const fabric = (u: number, v: number): Point => {
    const p = fold.getPointAt(v + 0.27 * v * (1 - v));
    const w = Math.min(1, p.y / 105 + Math.max(0, v - 0.8) * 3);
    const f = tau * (u + 0.05 * sin(v * 10 + u * 8));
    const edge = Math.pow(v, 16);
    return [
      (u - 0.5) * 381 + 8 * sin(v * 25) + 8 * sin(v * 11 + 5 * u) - 12 * w,
      p.y +
        w *
          (13 * sin(f * 2 + v * 5) +
            12 * cos(f * 1.38 + v * 11) +
            9 * sin(f * 4.2 + v * 8) +
            50 * (u - 0.47) * edge +
            14 * sin(u * PI) +
            7 * cos(p.z * 0.13 + u * 8)),
      p.z + 8 * sin(2.5 * f + v * 12) + w * (6 * cos(4 * f) + 7 * cos(f * 1.7)),
    ];
  };
  m.add(wool, surface(85, 125, fabric));
  const thread = finish(0x680e16, 0.95, 0);
  for (const u of [0, 1])
    m.line(
      thread,
      3.3,
      Array.from({ length: 126 }, (_, i) => fabric(u, i / 125)),
    );
  for (const v of [0, 1])
    m.line(
      thread,
      2.5,
      Array.from({ length: 50 }, (_, i) => fabric(i / 49, v)),
    );
}

// Reuse the local gallery paintings for two detailed surface designs. Their
// silhouettes, thickness, relief, handles and interiors are all modelled here.
function galleryPaint(
  name: 'collection' | 'bengal',
  size: number,
  base: string,
  paint: (c: Canvas, image: HTMLImageElement) => void,
  ready?: () => void,
) {
  const art = canvas(size, size);
  art.fillStyle = base;
  art.fillRect(0, 0, size, size);
  const mat = finish(0xffffff, 0.53, 0.05, art);
  const image = new Image();
  // The inspector can close while a gallery image is still decoding.
  const detach = () => {
    image.onload = null;
    mat.removeEventListener('dispose', detach);
  };
  mat.addEventListener('dispose', detach);
  image.onload = () => {
    detach();
    paint(art, image);
    mat.map!.needsUpdate = true;
    ready?.();
  };
  image.src = './museum/' + name + '.png';
  return mat;
}

function amphora(m: Model, ready?: () => void) {
  const clay = mottled('#271714', '#64371c', 0.11, 0.36);
  const red = mottled('#ce7132', '#73331e', 0.09, 0.48);
  // Exterior profile in the painting's original vertical coordinates.
  const outline: Profile = [
    [54, 415],
    [61, 404],
    [77, 382],
    [96, 351],
    [110, 321],
    [124, 289],
    [135, 255],
    [141, 222],
    [141, 196],
    [136, 174],
    [126, 157],
    [111, 144],
    [88, 134],
    [75, 125],
    [68, 113],
    [66, 100],
    [66, 79],
    [70, 63],
    [80, 54],
    [90, 49],
    [92, 44],
  ];
  const exterior = turned(
    outline.map(([r, y]) => [r, 450 - y]),
    112,
  );
  const { position, uv } = exterior.attributes;
  for (let i = 0; i < position!.count; i++) {
    uv!.setXY(i, uv!.getX(i) * 2 - 0.5, (position!.getY(i) - 35) / 371);
  }
  const art = galleryPaint(
    'collection',
    512,
    '#371f19',
    (c, image) => {
      // Invert the perspective foreshortening of each painted row before
      // wrapping it around both sides of the vessel.
      const source = canvas(300, 420);
      source.drawImage(image, 1158, 0, 300, 420, 0, 0, 300, 420);
      const sample = source.getImageData(0, 0, 300, 420).data;
      const target = c.createImageData(512, 512);
      for (let y = 0; y < 512; y++) {
        const py = 44 + (y / 511) * 371;
        const row = Math.max(
          1,
          outline.findIndex(([, t]) => t <= py),
        );
        const [a, ay] = outline[row - 1]!,
          [b, by] = outline[row]!;
        const r = (a + ((b - a) * (py - ay)) / (by - ay)) * 0.96;
        for (let x = 0; x < 512; x++) {
          const u = x / 511;
          const sx = Math.round(150 + r * sin((u - 0.5) * PI));
          const offset = (Math.round(py) * 300 + sx) * 4;
          const p = (y * 512 + x) * 4;
          const side = Math.max(0, Math.abs(u - 0.5) - 0.28) / 0.22;
          const glare = py > 140 && py < 320 && sample[offset + 1]! > sample[offset]! * 0.58;
          const fade = py > 140 && py < 320 ? Math.min(1, side * (glare ? 3.8 : 1.36)) : 0.42 * side;
          for (let k = 0; k < 3; k++) {
            target.data[p + k] = sample[offset + k]! * 1.18 * (1 - fade) + (37 - 11 * k) * fade;
          }
          target.data[p + 3] = 255;
        }
      }
      c.putImageData(target, 0, 0);
    },
    ready,
  );
  art.map!.wrapS = T.MirroredRepeatWrapping;
  m.add(art, exterior);
  m.add(
    clay,
    turned([
      [92, 406],
      [91, 413],
      [86, 418],
      [75, 417],
      [72, 411],
      [59, 390],
      [57, 367],
      [57, 338],
      [70, 315],
      [110, 287],
      [127, 260],
      [130, 220],
      [111, 155],
      [91, 110],
      [64, 65],
      [0, 51],
    ]),
  );
  m.add(
    clay,
    turned([
      [0, 0],
      [80, 0],
      [81, 8],
      [76, 16],
      [65, 19],
      [56, 24],
      [54, 35],
    ]),
  );
  m.ring(red, 86, 414, 4);
  m.ring(red, 80, 7, 4);
  m.ring(red, 69, 17, 2);
  m.ring(red, 55, 35, 1.4);
  for (const s of [-1, 1]) {
    const path: Point[] = [
      [63 * s, 344, 0],
      [79 * s, 372, 0],
      [103 * s, 383, 0],
      [126 * s, 374, 0],
      [140 * s, 343, 0],
      [138 * s, 300, 0],
      [133 * s, 269, 0],
      [137 * s, 237, 0],
    ];
    m.line(clay, 10, path, false, 16);
    m.line(
      red,
      1.1,
      path.map(([x, y]) => [x, y, 9.7]),
    );
  }
}

function perfume(m: Model) {
  const blue = mottled('#102b81', '#070c29', 0.22, 0.22);
  const gold = gilding(),
    turquoise = mottled('#20b9c8', '#186a7c', 0.18, 0.32);
  const dark = finish(0x100b23, 0.6, 0.06);
  const profile: Profile = [
    [0, 0],
    [48, 0],
    [50, 6],
    [43, 12],
    [32, 18],
    [28, 26],
    [32, 43],
    [48, 72],
    [61, 99],
    [71, 124],
    [76, 147],
    [77, 165],
    [75, 183],
    [68, 200],
    [59, 212],
    [43, 222],
    [32, 228],
    [26, 238],
    [24, 251],
    [21, 266],
    [20, 282],
    [21, 294],
    [25, 307],
    [34, 315],
    [44, 318],
    [44, 324],
    [39, 327],
    [34, 325],
    [26, 321],
    [18, 310],
    [15, 294],
    [15, 260],
    [0, 247],
  ];
  m.add(blue, turned(profile, 96));
  m.oval(dark, [0, 287, 0], [15.3, 1, 15.3]);
  for (const [r, y, w] of [
    [49, 5, 3.4],
    [31, 22, 2.4],
    [27, 233, 3],
    [22, 269, 3],
    [42, 324, 3.5],
  ] as const) {
    m.ring(gold, r, y, w);
  }
  for (let i = 0; i < 32; i++) {
    const a = (tau * i) / 32;
    m.line(
      i % 2 ? turquoise : gold,
      i % 2 ? 2.8 : 1.15,
      [polar(a, 26, 235), polar(a, 24, 250), polar(a, 21, 268)],
      false,
      6,
    );
  }
  for (const s of [-1, 1]) {
    const path: Point[] = [
      [22 * s, 252, 0],
      [27 * s, 269, 0],
      [47 * s, 276, 0],
      [62 * s, 268, 0],
      [67 * s, 251, 0],
      [62 * s, 224, 0],
      [59 * s, 211, 0],
      [63 * s, 200, 0],
    ];
    m.line(blue, 4.2, path, false, 12);
    m.line(
      gold,
      1.5,
      path.map(([x, y]) => [x, y, 3.6]),
    );
    m.line(
      gold,
      1.5,
      path.map(([x, y]) => [x, y, -3.6]),
    );
  }
  // Raised cloisonné chevrons follow the curvature of the belly.
  function band(a: number, y: number, offset: number): Point {
    const i = profile.findIndex(([, h]) => h >= y);
    const [r1, y1] = profile[i - 1]!,
      [r2, y2] = profile[i]!;
    return polar(a, r1 + ((r2 - r1) * (y - y1)) / (y2 - y1) + offset, y);
  }
  const wave = (u: number) => 31 * Math.abs(((u * 12) % 1) - 0.5) * 2;
  m.add(
    turquoise,
    surface(144, 12, (u, v) => band(u * tau, 134 + wave(u) + 32 * v, 1)),
  );
  for (const h of [131, 137, 163, 169]) {
    const rim = surface(144, 3, (u, v) => band(u * tau, h + wave(u) + 5 * v, 1.7 + sin(v * PI)));
    m.add(gold, rim);
  }
  for (let i = 0; i < 24; i++) {
    const a = (i * tau) / 24,
      y = 134 + (i % 2 ? 0 : 31);
    m.line(gold, 0.8, [band(a, y, 1.9), band(a, y + 16, 1.9), band(a, y + 33, 1.9)], false, 6);
    m.oval(gold, band(a, y + 16, 2.4), [1.6, 3, 1.4], 0, a);
  }
}

function collar(m: Model) {
  const gold = gilding(),
    blue = finish(0x123283, 0.24, 0.25),
    teal = finish(0x16aaac, 0.33, 0.13);
  const dark = finish(0x191327, 0.65, 0.11);
  // Concentric rows of strung faience, each bead oriented along its radius.
  const point = (r: number, a: number, z = 0): Point => [
    r * sin(a),
    -r * cos(a) * 0.84,
    z + (r - 122) * cos(a) * 0.16 - 15 * cos(a),
  ];
  function strand(mat: Paint, r: number, w: number) {
    m.line(
      mat,
      w,
      Array.from({ length: 28 }, (_, i) => point(r, (i / 27 - 0.5) * 3.32)),
      false,
      6,
    );
  }
  for (let row = 0; row < 6; row++) {
    const r = 98 + row * 19;
    const n = 32 + row * 7;
    strand(dark, r, 4);
    strand(gold, r - 9.7, 1.65);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n - 0.5) * 3.32;
      const bead = i % 6 === 0 ? gold : row % 2 ? teal : blue;
      m.oval(bead, point(r, a), [5.5, 10.8, 5.9], a, 0, 8);
      m.oval(gold, point(r + 7.8, a), [4.4, 2.1, 4.9], a, 0, 8);
    }
  }
  strand(gold, 204, 2.9);
  for (let i = 0; i < 54; i++) {
    const a = ((i + 0.5) / 54 - 0.5) * 3.32;
    m.oval(gold, point(210, a), [4, 6, 4], a, 0, 8);
    m.oval(gold, point(224, a), [7.2, 14.6, 6.2], a, 0, 10);
    if (i % 3) m.oval(i % 3 === 1 ? teal : blue, point(225, a, 2), [6, 13.2, 6], a, 0, 10);
  }
  for (const s of [-1, 1]) {
    m.oval(gold, [143 * s, 22, 0], [60, 17, 11], -0.19 * s, 0, 20);
    m.oval(gold, [106 * s, 34, 0], [26, 18, 13], 0.1 * s, 0, 20);
    m.oval(gold, [88 * s, 29, 0], [9, 16, 10], -0.5 * s);
    for (const face of [-1, 1]) {
      m.oval(blue, [107 * s, 36, 13 * face], [12, 9, 2], 0.2 * s);
      m.oval(gold, [107 * s, 36, 15 * face], [7, 6, 2]);
      m.oval(dark, [106 * s, 36, 17 * face], [4, 4, 2]);
      for (let i = 0; i < 6; i++) {
        const x = (127 + i * 9) * s;
        m.line(
          gold,
          1.4,
          [
            [x, 37 - i * 2, 7 * face],
            [x + 5 * s, 26 - i, 11 * face],
            [x + 13 * s, 16 - i, 9 * face],
          ],
          false,
          5,
        );
      }
    }
  }
}

function lotus(m: Model) {
  const stone = mottled('#f7c985', '#f3e8ba', 0.02, 0.31, true);
  stone.emissive.set(0x47230b);
  stone.side = T.DoubleSide;
  const veins = finish(0xffe2ae, 0.39, 0.08);
  m.add(
    stone,
    turned([
      [0, 0],
      [70, 0],
      [73, 4],
      [73, 12],
      [69, 17],
      [60, 20],
      [44, 27],
      [35, 34],
      [29, 45],
      [27, 55],
      [29, 67],
      [38, 74],
      [40, 81],
      [38, 87],
      [33, 92],
      [26, 94],
      [0, 94],
    ]),
  );
  m.ring(veins, 69, 15, 1.3);
  m.ring(veins, 37, 84, 1.1);
  // Overlapping, individually cupped petals with carved flutes and a pale lip.
  for (let i = 0; i < 10; i++) {
    const outer = i % 2 === 1;
    function petal(u: number, v: number): Point {
      const side = 2 * u - 1;
      const a = (i * tau) / 10 + side * (0.52 + 0.08 * (1 - v));
      const t = v * (1 - 0.29 * side * side + 0.045 * cos((side * PI) / 2));
      const r =
        7 +
        74 * (1 - Math.exp(-6 * t)) +
        (outer ? 64 : 46) * Math.pow(t, 2) -
        side * side * 13 * t +
        1.25 * cos(side * PI * 4) * sin(t * PI);
      return polar(a, r, 87 + (outer ? 142 : 155) * t - 19 * sin(PI * t));
    }
    m.add(stone, surface(28, 19, petal));
    m.line(
      veins,
      1.15,
      Array.from({ length: 22 }, (_, k) => petal(k / 21, 1)),
      false,
      6,
    );
  }
  m.oval(stone, [0, 94, 0], [44, 11, 44], 0, 0, 24);
}

// Sculpt a depth field in the same coordinates as the terracotta tablet.
// The broad relief remains in the silhouette even at a grazing viewing angle.
function plaque(m: Model, ready?: () => void) {
  const clay = mottled('#c96d39', '#703415', 0.02, 0.87);
  const rim = mottled('#d67b43', '#9c4426', 0.03, 0.81);
  const face = galleryPaint(
    'bengal',
    512,
    '#b76135',
    (c, im) => {
      c.drawImage(im, 149, 634, 260, 236, 0, 0, 512, 512);
      const data = c.getImageData(0, 0, 512, 512);
      for (let i = 0; i < data.data.length; i += 4) {
        // Keep baked lighting subdued so the carved face can receive new light.
        data.data[i] = 53 + data.data[i]! * 0.8;
        data.data[i + 1] = 21 + data.data[i + 1]! * 0.79;
        data.data[i + 2] = 11 + data.data[i + 2]! * 0.72;
      }
      c.putImageData(data, 0, 0);
    },
    ready,
  );
  face.bumpMap = face.map;
  face.bumpScale = 0.21;
  m.add(clay, new RoundedBoxGeometry(319, 295, 55, 4, 12));
  const height = canvas(260, 236);
  height.translate(-149, -634);
  height.fillStyle = 'black';
  height.fillRect(149, 634, 260, 236);
  function raise(path: string, depth: number) {
    height.fillStyle = 'rgb(' + depth + ',0,0)';
    height.fill(new Path2D(path));
  }
  raise(
    'M169 732 Q192 698 232 683 L298 675 Q328 646 365 669 L393 713 L367 738 L340 740 L341 771 L367 812 L372 855 L338 855 L328 827 L309 797 L286 790 L240 794 L257 859 L225 860 L212 788 L190 776 Z',
    133,
  );
  raise(
    'M171 738 Q184 693 258 681 L321 681 L343 760 L312 782 L296 826 L312 863 L264 863 L276 804 L270 786 L228 781 L203 822 L210 865 L159 865 L176 805 L178 777 Z',
    168,
  );
  raise('M201 698 L286 676 L294 785 L199 785 Z', 205);
  raise('M214 701 L274 689 L279 772 L211 772 Z', 237);
  raise(
    'M282 686 Q342 636 376 681 Q401 707 404 751 C408 804 379 816 359 791 Q349 766 373 763 L382 772 Q388 724 364 738 L335 745 L300 733 Z',
    211,
  );
  raise('M281 690 Q300 655 332 681 L321 726 L305 737 Z', 247);
  raise('M156 744 Q149 701 192 695 Q244 623 294 636 L301 645 Q243 640 195 706 Z', 104);
  const smooth = canvas(260, 236);
  smooth.filter = 'blur(2.7px)';
  smooth.drawImage(height.canvas, 0, 0);
  const pixels = smooth.getImageData(0, 0, 260, 236).data;
  m.add(
    face,
    surface(110, 100, (u, v) => {
      const value = pixels[4 * (Math.round(235 * (1 - v)) * 260 + Math.round(259 * u))]!;
      const edge = Math.min(1, u * 27, (1 - u) * 27, v * 27, (1 - v) * 27);
      return [260 * (u - 0.5), 236 * (v - 0.5), 27.8 + value * 0.104 * edge + 0.25 * sin(u * 250 + v * 74)];
    }),
  );
  for (const s of [-1, 1]) {
    m.line(clay, 3.8, [
      [s * 130, -118, 28],
      [s * 130, 0, 28],
      [s * 130, 118, 28],
    ]);
    m.line(clay, 3.8, [
      [-130, s * 118, 28],
      [0, s * 118, 28],
      [130, s * 118, 28],
    ]);
    for (let i = 0; i <= 18; i++) m.oval(rim, [(i - 9) * 15.7, s * 130, 27], [7.8, 7.7, 8], 0, 0, 10);
    for (let i = 1; i < 16; i++) m.oval(rim, [s * 141, (i - 8) * 16.2, 27], [7.8, 7.7, 8], 0, 0, 10);
  }
}

function bindingDesign() {
  const c = canvas(1024, 384);
  c.fillStyle = '#492617';
  c.fillRect(0, 0, 1024, 384);
  for (let i = 0; i < 410; i++) {
    c.strokeStyle = i % 3 ? '#17090540' : '#de995622';
    c.lineWidth = 1 + (i % 4);
    c.beginPath();
    c.moveTo(0, i);
    c.bezierCurveTo(220, i + sin(i) * 23, 600, i + cos(i) * 32, 1024, i - 11);
    c.stroke();
  }
  c.strokeStyle = '#b87536';
  c.lineWidth = 4;
  for (const d of [12, 23, 38]) c.strokeRect(d, d, 1024 - 2 * d, 384 - 2 * d);
  c.translate(512, 192);
  c.lineWidth = 6;
  c.fillStyle = '#a75c26';
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    for (let i = 0; i < 3; i++) {
      const x = 170 + 105 * i;
      for (const half of [-1, 1]) {
        c.save();
        c.scale(1, half);
        c.beginPath();
        c.moveTo(x - 80, 3);
        c.bezierCurveTo(x, 8, x + 15, 119, x + 80, 91);
        c.bezierCurveTo(x + 126, 68, x + 95, 21, x + 64, 51);
        c.stroke();
        c.beginPath();
        c.ellipse(x + 3, 103, 36, 11, -0.61, 0, tau);
        c.fill();
        c.restore();
      }
    }
    c.restore();
  }
  for (const r of [25, 37, 117, 130, 140]) {
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.stroke();
  }
  for (let i = 0; i < 14; i++) {
    c.rotate(tau / 14);
    c.beginPath();
    c.ellipse(76, 0, 34, 11, 0, 0, tau);
    c.stroke();
  }
  const mat = finish(0xffffff, 0.57, 0.08, c);
  mat.bumpMap = mat.map;
  mat.bumpScale = 0.23;
  return mat;
}

function book(m: Model) {
  const wood = mottled('#613115', '#2f140c', 0.04, 0.61);
  const lid = bindingDesign();
  const ochre = finish(0xb06a30, 0.59, 0.12);
  const pages = [0xe2a94c, 0xd18c34, 0xf9c573, 0xf0b84f].map((t) => finish(t, 0.84, 0.01));
  for (let i = 0; i < 35; i++) {
    const geo = new T.BoxGeometry(390 + 5 * sin(i * 14), 1.64, 147 + 4 * cos(i * 5), 16, 1, 3);
    const pos = geo.attributes.position!;
    for (let j = 0; j < pos.count; j++) {
      const x = pos.getX(j),
        z = pos.getZ(j);
      pos.setY(j, pos.getY(j) + 2.2 * sin(x * 0.024 + z * 0.015 + i * 0.04) + 0.4 * cos(i + z * 0.1));
    }
    geo.computeVertexNormals();
    m.add(pages[(i * 3) % 4]!, geo.rotateY(0.018 * cos(i)).translate(2 * sin(i), i * 1.88 + 16, 0));
  }
  for (const y of [7, 88]) {
    m.add(wood, new RoundedBoxGeometry(400, 15, 155, 2, 6).translate(0, y, 0));
    for (const s of [-1, 1]) {
      m.line(ochre, 1.2, [
        [-192, y + 5 * s, 76],
        [0, y + 5 * s, 76],
        [192, y + 5 * s, 76],
      ]);
      for (let i = -10; i <= 10; i++) {
        m.oval(ochre, [i * 17.8, y, 77.4 * s], [6, 2.4, 1], 0.35 * (i % 2 === 0 ? 1 : -1), 0, 8);
      }
    }
  }
  m.add(lid, new T.PlaneGeometry(388, 144).rotateX(-PI / 2).translate(0, 95.65, 0));
  m.add(lid, new T.PlaneGeometry(388, 144).rotateX(PI / 2).translate(0, -0.65, 0));
  const rope = mottled('#ad2116', '#6d120d', 0.01, 0.84);
  const fiber = finish(0xcc4a24, 0.79, 0.01);
  for (const side of [-1, 1]) {
    for (let j = -1; j <= 1; j++) {
      const x = 101 * side + j * 4.8;
      const points: Point[] = [
        [x, -4, -67],
        [x + 1, -2, -77],
        [x + 1, 8, -80],
        [x - 2, 80, -80],
        [x - 1, 95, -77],
        [x, 99, -64],
        [x + 3, 99, 65],
        [x + 3, 96, 77],
        [x + 2, 86, 80],
        [x, 7, 80],
        [x, -2, 77],
        [x, -4, 66],
      ];
      m.line(rope, 3, points, true);
      m.line(
        fiber,
        0.67,
        points.map(([a, b, c]) => [a + 1.2, b + (b > 50 ? 2 : -2), c + (c > 0 ? 2 : -2)]),
        true,
        5,
      );
    }
    m.oval(rope, [101 * side + 2, 97, 65], [8, 6, 7]);
  }
}

function stupa(m: Model) {
  const body = bronze(),
    gold = gilding();
  const shadow = mottled('#73502a', '#21352d', 0.48, 0.53);
  m.add(
    body,
    turned([
      [0, 0],
      [145, 0],
      [145, 12],
      [138, 18],
      [136, 24],
      [123, 32],
      [119, 40],
      [118, 64],
      [115, 73],
      [94, 79],
      [87, 83],
      [87, 100],
      [75, 108],
      [75, 136],
      [0, 136],
    ]),
  );
  for (const [r, y, w] of [
    [143, 12, 3],
    [133, 23, 2],
    [120, 36, 3],
    [116, 68, 3],
    [99, 76, 2],
    [88, 85, 2],
    [89, 99, 3],
    [78, 109, 2],
    [75, 134, 2],
  ] as const)
    m.ring(gold, r, y, w);
  // Petal moulding below the drum, with inset medallions above.
  for (let i = 0; i < 32; i++) {
    const a = (tau * i) / 32;
    m.oval(gold, polar(a, 119, 52), [12, 16, 7], 0, a, 10);
    m.oval(body, polar(a, 123, 52), [9, 13, 5], 0, a, 10);
    m.oval(gold, polar(a, 126, 52), [2, 11, 2], 0, a, 8);
    m.oval(shadow, polar(a, 87, 92), [7, 6, 2.4], 0.45, a, 8);
    if (i % 2 === 0) {
      m.oval(gold, polar(a, 76, 121), [12, 12, 4], 0, a);
      m.oval(shadow, polar(a, 79, 121), [9, 9, 3], 0, a);
      m.oval(gold, polar(a, 82, 121), [5, 5, 2], 0, a, 8);
    }
  }
  function dome(r: number, h: number, base: number, count: number) {
    const point = (u: number, v: number): Point => {
      const a = tau * u;
      const rib = 0.962 + 0.038 * Math.sqrt(Math.abs(sin(count * a * 0.5)));
      return polar(a, r * rib * cos((v * PI) / 2), base + h * sin((v * PI) / 2));
    };
    m.add(body, surface(count * 6, 13, point));
    for (let i = 0; i < count; i++) {
      m.line(
        gold,
        r * 0.012,
        Array.from({ length: 6 }, (_, j) => point((i + 0.5) / count, j * 0.186)),
        false,
        5,
      );
    }
  }
  dome(76, 76, 134, 40);
  m.add(
    shadow,
    turned([
      [0, 198],
      [34, 198],
      [34, 215],
      [27, 222],
      [21, 226],
      [15, 239],
      [10, 264],
      [8, 303],
      [6, 340],
      [0, 349],
    ]),
  );
  for (const [r, y] of [
    [34, 209],
    [30, 218],
    [23, 225],
    [18, 233],
    [14, 240],
    [13, 248],
    [12, 255],
  ] as const) {
    m.ring(gold, r, y, 2.6);
  }
  for (let i = 0; i < 3; i++) {
    const r = 43 - 11 * i,
      y = 264 + 27 * i;
    dome(r, 15, y, 24);
    m.ring(gold, r, y, 2);
    m.add(shadow, new T.CylinderGeometry(r, r * 0.83, 4, 48).translate(0, y - 2, 0));
    m.ring(gold, 8, y + 18, 2);
  }
  m.oval(gold, [0, 344, 0], [7, 9, 7]);
  m.add(gold, new T.ConeGeometry(6, 14, 24).translate(0, 353, 0));
}

const collection = [lamp, mantle, amphora, perfume, collar, lotus, plaque, book, stupa] as const;

/** Y-up, facing +Z. The longest side of the centred bounding box is one unit. */
export function artifact(index: number, onTextureReady?: () => void): T.Group {
  const model = new Model();
  (collection[index] ?? lamp)(model, onTextureReady);
  return model.build();
}
