import * as T from 'three';

// Cross sections of the three carved figures, in source plate coordinates.
// Shape the shallow stone returns between each carved face and its surrounding arch.
type Section = [number, number, number];
const figures: Section[][] = [
  [
    [157, 309, 315],
    [161, 286, 351],
    [183, 250, 374],
    [195, 211, 379],
    [216, 198, 403],
    [230, 200, 423],
    [259, 181, 434],
    [280, 167, 425],
    [303, 177, 409],
    [327, 183, 385],
    [350, 192, 375],
    [388, 195, 346],
    [420, 191, 365],
    [439, 172, 458],
    [455, 115, 482],
    [488, 104, 519],
    [515, 113, 518],
    [554, 127, 523],
    [584, 145, 511],
  ],
  [
    [169, 833, 845],
    [176, 823, 857],
    [194, 769, 908],
    [221, 724, 946],
    [282, 699, 974],
    [350, 682, 1003],
    [403, 656, 1025],
    [446, 674, 1007],
    [467, 639, 1036],
    [512, 627, 1046],
    [583, 627, 1060],
  ],
  [
    [123, 1346, 1354],
    [136, 1308, 1402],
    [160, 1274, 1446],
    [181, 1233, 1492],
    [238, 1208, 1535],
    [317, 1190, 1565],
    [381, 1206, 1553],
    [434, 1220, 1530],
    [457, 1217, 1557],
    [495, 1198, 1586],
    [547, 1190, 1576],
    [588, 1180, 1550],
  ],
];
const plinths = [
  [140, 512],
  [627, 1060],
  [1185, 1556],
] as const;
const W = 1672,
  H = 941;
const focal = H / (2 * Math.tan((27 * Math.PI) / 180));
export const origin = new T.Vector3(0, 1.8, 5.8);
function project(x: number, y: number, d: number) {
  return new T.Vector3(((x - W / 2) * d) / focal, 1.8 + ((H / 2 - y) * d) / focal, 5.8 - d);
}
function section(rows: Section[], y: number) {
  const j = rows.findIndex((r) => r[0] >= y);
  if (j < 0) return rows.at(-1)!;
  if (!j) return rows[0]!;
  const [a, l, r] = rows[j - 1]!,
    [b, L, R] = rows[j]!;
  const t = (y - a) / (b - a);
  return [y, l + (L - l) * t, r + (R - r) * t] as Section;
}
export function buildHall(scene: T.Scene, map: T.Texture, relief: Uint8Array) {
  scene.background = new T.Color(0x150f0a);
  const display = new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide });
  const dark = new T.MeshStandardMaterial({ color: 0x362419, roughness: 0.65 });
  const metal = new T.MeshStandardMaterial({ color: 0xc98c43, metalness: 0.52, roughness: 0.36 });
  const tile = new T.MeshStandardMaterial({ color: 0x261c17, roughness: 0.36 });
  const key = new T.DirectionalLight(0xffd2a3, 1.4);
  key.position.set(2, 7, 5);
  scene.add(key, new T.HemisphereLight(0xffdfb5, 0xab673c, 1.2));
  function add(geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    scene.add(m);
    return m;
  }
  function box(w: number, h: number, zSize: number, x: number, y: number, z: number, mat = dark) {
    return add(new T.BoxGeometry(w, h, zSize), mat, x, y, z);
  }
  function surface(
    cols: number,
    rows: number,
    fn: (u: number, v: number) => [T.Vector3, number, number, number],
  ) {
    const g = new T.PlaneGeometry(1, 1, cols, rows),
      p = g.getAttribute('position'),
      uv = g.getAttribute('uv');
    const color = new T.BufferAttribute(new Float32Array(p.count * 3), 3);
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const k = j * (cols + 1) + i,
          [pt, x, y, light] = fn(i / cols, j / rows);
        p.setXYZ(k, pt.x, pt.y, pt.z);
        uv.setXY(k, x / W, 1 - y / H);
        color.setXYZ(k, light, light, light);
      }
    g.setAttribute('color', color);
    g.deleteAttribute('normal');
    return add(g, display, 0, 0, 0);
  }
  // Keep the arch and the carved figure continuous at oblique viewing angles.
  // Interpolate the measured depth within the silhouette, easing into its rim.
  const edges = [66, 571, 1123, 1606];
  for (const [index, rows] of figures.entries()) {
    const niche = surface(145, 168, (u, v) => {
      const x = T.MathUtils.lerp(edges[index]!, edges[index + 1]!, u),
        y = 584 * v;
      const [, l, r] = section(rows, y);
      const inside = T.MathUtils.smoothstep(Math.min(x - l, r - x, y - rows[0]![0]), -16, 30);
      const col = Math.round((x / W) * 461),
        row = Math.round((y / H) * 258);
      const k = col + row * 462;
      const depth =
        (relief[k]! * 4 + relief[k - 1]! + relief[k + 1]! + (relief[k - 462] ?? 0) + relief[k + 462]!) / 8;
      const elevation = T.MathUtils.clamp((depth - (index === 0 ? 137 : 100)) * 0.004, -0.12, 0.18);
      const d = 6.34 - inside * (0.33 + elevation);
      const pt = project(x, y, d);
      if (y > 535) pt.y = T.MathUtils.lerp(pt.y, 1.114, T.MathUtils.smoothstep(y, 535, 584));
      return [pt, x, y, 1];
    });
    niche.userData.index = index;
  }
  for (const x of [-5.28, 5.28]) {
    add(new T.CylinderGeometry(0.25, 0.32, 5.9, 28), dark, x, 3, -0.49);
    for (const y of [0.28, 4.8, 4.95]) add(new T.CylinderGeometry(0.35, 0.35, 0.055, 28), metal, x, y, -0.49);
  }
  box(10.65, 0.18, 0.33, 0, 5.05, -0.49);
  box(10.65, 0.028, 0.37, 0, 4.96, -0.49, metal);
  surface(12, 70, (u, v) => {
    const y = 756 + v * 184,
      x = 62 + u * 1548;
    const pt = project(x, y, (1.8 * focal) / (y - H / 2));
    pt.y = 0.004;
    return [pt, x, y, 1];
  });
  const tags: T.Vector3[] = [];
  for (const i of figures.keys()) {
    const [left, right] = plinths[i]!;
    const center = project((left + right) / 2, 676, 5.79);
    const width = ((right - left) * 5.79) / focal;
    box(width, 1.12, 1.46, center.x, 0.56, -0.73);
    for (const h of [0.055, 1.112]) box(width + 0.04, 0.025, 1.53, center.x, h, -0.73, metal);
    const plaque = surface(1, 1, (u, v) => {
      const x = left + (right - left) * u,
        y = 583 + v * 176;
      return [project(x, y, 5.783), x, y, 1];
    });
    tags.push(center);
    plaque.userData.index = i;
  }
  // Continue the stone chamber all the way around the viewer.
  box(20, 0.15, 17, 0, -0.08, 4, tile);
  box(20, 0.3, 17, 0, 6, 4);
  for (const s of [-1, 1]) box(0.3, 6, 16, s * 6.1, 3, 4);
  box(13, 6, 0.3, 0, 3, 10.1);
  box(13, 6, 0.3, 0, 3, -2.35);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = s * 5.58,
        z = 1.6 + i * 2.56;
      add(new T.CylinderGeometry(0.27, 0.36, 5.9, 24), dark, x, 3, z);
      for (const y of [0.18, 0.4, 5.5]) add(new T.CylinderGeometry(0.45, 0.45, 0.065, 24), metal, x, y, z);
    }
    for (let i = 0; i < 3; i++) {
      const x = s * (1.18 + i * 1.86);
      add(new T.CylinderGeometry(0.28, 0.37, 5.8, 20), dark, x, 3, 9.4);
      for (const y of [0.2, 5.45]) add(new T.CylinderGeometry(0.42, 0.42, 0.09, 20), metal, x, y, 9.4);
    }
  }
  for (let k = -5; k <= 5; k++) {
    box(0.007, 0.002, 11, k, 0, 5, metal);
    box(12, 0.002, 0.007, 0, 0, k + 5, metal);
  }
  for (const y of [0.25, 4.9, 5.2]) {
    box(12, 0.042, 0.04, 0, y, 9.89, metal);
    for (const x of [-5.92, 5.92]) box(0.04, 0.042, 12, x, y, 4, metal);
  }
  const rings = [1.94, 2.02, 2.07];
  for (const r of rings)
    add(new T.TorusGeometry(r, 0.018, 6, 84), metal, 0, 0.019, 5.55).rotation.x = Math.PI / 2;
  for (let i = 0; i < 16; i++) {
    const theta = (i * Math.PI) / 8;
    box(
      0.025,
      0.012,
      i % 2 === 0 ? 1.36 : 0.9,
      Math.sin(theta) * 1.08,
      0.01,
      5.55 + Math.cos(theta) * 1.08,
      metal,
    ).rotation.y = theta;
  }
  const fires: T.Mesh[] = [];
  const lit = new T.MeshBasicMaterial({ color: 0xffed9f });
  const lightMap = document.createElement('canvas');
  lightMap.width = lightMap.height = 128;
  const brush = lightMap.getContext('2d')!,
    flare = brush.createRadialGradient(64, 64, 0, 64, 64, 64);
  flare.addColorStop(0, '#ffb53aff');
  flare.addColorStop(0.2, '#ff982fc2');
  flare.addColorStop(0.58, '#f5521332');
  flare.addColorStop(1, '#ff440000');
  brush.fillStyle = flare;
  brush.fillRect(0, 0, 128, 128);
  const glowMaterial = new T.SpriteMaterial({
    map: new T.CanvasTexture(lightMap),
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  for (const x of [-4.65, -1.68, 1.68, 4.65]) {
    const profile = [
      [0.156, 0],
      [0.16, 0.04],
      [0.08, 0.075],
      [0.071, 0.115],
      [0.034, 0.195],
      [0.021, 0.55],
      [0.05, 0.58],
      [0.051, 0.61],
      [0.034, 0.63],
      [0.045, 0.725],
      [0.125, 0.77],
      [0.168, 0.85],
      [0.169, 0.88],
      [0.145, 0.88],
      [0, 0.83],
    ];
    add(
      new T.LatheGeometry(
        profile.map(([r, h]) => new T.Vector2(r, h)),
        24,
      ),
      dark,
      x,
      0,
      0.01,
    );
    for (const [h, r] of [
      [0.05, 0.136],
      [0.595, 0.05],
      [0.78, 0.138],
      [0.864, 0.17],
    ] as const)
      add(new T.TorusGeometry(r, 0.008, 6, 24), metal, x, h, 0.01).rotation.x = Math.PI / 2;
    const fire = add(
      new T.LatheGeometry(
        [
          new T.Vector2(0, -0.62),
          new T.Vector2(0.8, -0.52),
          new T.Vector2(1, -0.24),
          new T.Vector2(0.44, 0.28),
          new T.Vector2(0, 1.2),
        ],
        12,
      ),
      lit,
      x,
      0.955,
      0.01,
    );
    fire.scale.set(0.061, 0.15, 0.061);
    fires.push(fire);
    const halo = new T.Sprite(glowMaterial);
    halo.position.set(x, 1, 0.08);
    halo.scale.set(1, 1.18, 1);
    scene.add(halo);
  }
  const glow = new T.PointLight(0xff9635, 8, 7);
  glow.position.set(0, 2.5, 7.8);
  scene.add(glow);
  return {
    tags,
    tick: (t: number) => {
      for (const [i, m] of fires.entries()) {
        m.scale.y = 0.15 + 0.03 * Math.sin(t * 10 + 2 * i) + 0.02 * Math.cos(14 * t);
        m.rotation.z = Math.sin(6 * t + i) * 0.15;
      }
    },
  };
}
