import * as T from 'three';

const tau = Math.PI * 2;
const sides = [-1, 1];
const V = T.Vector3;
type Point = T.Vector3;
type Surface = T.Material;
type Paint = CanvasRenderingContext2D;

function canvas(w: number, h = w) {
  const image = document.createElement('canvas');
  image.width = w;
  image.height = h;
  return image.getContext('2d')!;
}

function texture(ctx: Paint) {
  const map = new T.CanvasTexture(ctx.canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

// Extend the ends of the painted panorama into a crossfade outside the starting view.
function sky(scene: T.Scene, index: number, zenith: string, ready: () => void) {
  const ctx = canvas(2048, 1024);
  ctx.fillStyle = zenith;
  ctx.fillRect(0, 0, 2048, 1024);
  const map = texture(ctx);
  const dome = new T.Mesh(
    new T.SphereGeometry(115, 96, 48),
    new T.MeshBasicMaterial({ map, fog: false, side: T.BackSide }),
  );
  dome.scale.x = -1;
  dome.rotation.y = ([560, 1250, 515][index]! / 2048 - 0.75) * tau;
  scene.add(dome);
  new T.ImageLoader().load('./museum/skies.png', (image) => {
    const strip = canvas(2048, 336);
    const y = Math.round((image.height * index) / 3) + 3;
    strip.drawImage(image, 0, y, image.width, 335, 256, 0, 1536, 336);
    strip.scale(-1, 1);
    // Stop the extension before the sun so that only one disk is visible in the full sky.
    strip.drawImage(image, 0, y, [53, 6, 56][index]!, 335, -256, 0, 256, 336);
    // Mirror the right edge around x = 1792. Blend the two extensions across x = 0.
    strip.drawImage(image, image.width - 256, y, 256, 335, -2048, 0, 256, 336);
    for (let x = 0; x < 256; x++) {
      strip.globalAlpha = 1 - x / 256;
      strip.drawImage(image, image.width - 257 - x, y, 1, 335, -x - 1, 0, 1, 336);
    }
    const top = [282, 250, 319][index]!;
    ctx.drawImage(strip.canvas, 0, top);
    ctx.drawImage(strip.canvas, 0, 0, 2048, 2, 0, 0, 2048, top);
    ctx.drawImage(strip.canvas, 0, 334, 2048, 2, 0, top + 336, 2048, 688 - top);
    const fade = ctx.createLinearGradient(0, 0, 0, top + 38);
    fade.addColorStop(0.5, zenith);
    fade.addColorStop(1, zenith + '00');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 2048, top + 38);
    map.needsUpdate = true;
    ready();
  });
}

export function buildWorld(
  scene: T.Scene,
  index: number,
  ready: () => void,
): {
  stands: Point[];
  tick: (timeSeconds: number) => void;
} {
  const camp = index === 0;
  const egypt = index === 1;
  const bengal = index === 2;
  let state = 4717 + index;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const range = (min: number, max: number) => min + rand() * (max - min);
  const pick = <U>(list: U[]) => list[Math.floor(rand() * list.length)]!;
  const motions: ((t: number) => void)[] = [];
  const haze = camp ? 0xe8a264 : egypt ? 0xf9c580 : 0xdac19a;
  scene.fog = new T.FogExp2(haze, camp ? 0.034 : egypt ? 0.014 : 0.019);
  sky(scene, index, camp ? '#272432' : egypt ? '#176581' : '#626374', ready);
  scene.add(new T.HemisphereLight(egypt ? 0xfff5ed : 0xffe8d2, bengal ? 0xb18c68 : 0xe59062, 1.25));
  const sun = new T.DirectionalLight(camp ? 0xffb35a : 0xffd28f, camp ? 3.7 : 3.3);
  sun.position.set(-9, camp ? 4 : 8, -8);
  const fill = new T.DirectionalLight(0xffedda, 1.65);
  fill.position.set(4, 6, 8);
  scene.add(sun, fill);

  // Reuse the same geometry and material for each family of repeated architectural details.
  const batches = new Map<T.BufferGeometry, Map<Surface, T.Matrix4[]>>();
  const cube = new T.BoxGeometry();
  const round = new T.CylinderGeometry(1, 1, 1, 20);
  const stone = new T.DodecahedronGeometry(1);
  const disc = new T.PlaneGeometry();
  const temp = new T.Object3D();
  function put(
    geo: T.BufferGeometry,
    mat: Surface,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    pitch = 0,
    roll = 0,
  ) {
    if (!batches.has(geo)) batches.set(geo, new Map());
    const group = batches.get(geo)!;
    if (!group.has(mat)) group.set(mat, []);
    temp.position.set(x, y, z);
    temp.rotation.set(pitch, yaw, roll, 'YXZ');
    temp.scale.set(w, h, d);
    temp.updateMatrix();
    group.get(mat)!.push(temp.matrix.clone());
  }
  const block = (
    mat: Surface,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    pitch = 0,
    roll = 0,
  ) => put(cube, mat, x, y, z, w, h, d, yaw, pitch, roll);
  const cylinder = (mat: Surface, x: number, y: number, z: number, r: number, h: number) =>
    put(round, mat, x, y, z, r, h, r);
  const matte = (color: number, map?: T.Texture) => new T.MeshLambertMaterial({ color, map: map ?? null });
  const brass = new T.MeshStandardMaterial({ color: 0xe5ac56, roughness: 0.37, metalness: 0.39 });
  const dark = matte(0x291c16);
  const wood = matte(0x553622);

  // Several octaves of mottling over the masonry and soil, with staggered eroded joints.
  function weathered(color: number, columns = 0, rows = 0) {
    const ctx = canvas(512);
    ctx.fillStyle = '#dadada';
    ctx.fillRect(0, 0, 512, 512);
    if (columns && rows) {
      const w = 512 / columns,
        h = 512 / rows;
      ctx.fillStyle = '#57483f';
      ctx.fillRect(0, 0, 512, 512);
      for (let j = 0; j < rows; j++) {
        for (let i = -1; i < columns; i++) {
          const x = (i + (j % 2) * 0.5) * w,
            y = j * h;
          const shade = Math.floor(range(158, 243));
          ctx.fillStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')';
          ctx.beginPath();
          ctx.roundRect(x + 1, y + 1, w - 2, h - 2, range(1, 4));
          ctx.fill();
          ctx.fillStyle = '#ffffff44';
          ctx.fillRect(x + 4, y + 1, w - 8, 2);
          ctx.fillStyle = '#17050036';
          ctx.fillRect(x + 2, y + h - 4, w - 4, 3);
        }
      }
    }
    for (const n of [16, 64, 256, 512]) {
      const noise = canvas(n);
      const data = noise.createImageData(n, n);
      for (let i = 0; i < data.data.length; i += 4) {
        data.data[i] = data.data[i + 1] = data.data[i + 2] = rand() * 255;
        data.data[i + 3] = 255;
      }
      noise.putImageData(data, 0, 0);
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = n === 512 ? 0.85 : 0.55;
      ctx.drawImage(noise.canvas, 0, 0, 512, 512);
    }
    return matte(color, texture(ctx));
  }

  function gradient(color: string, strength: number) {
    const ctx = canvas(128);
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, color);
    g.addColorStop(0.41, color + 'aa');
    g.addColorStop(1, color + '00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new T.MeshBasicMaterial({
      map: texture(ctx),
      transparent: true,
      opacity: strength,
      depthWrite: false,
    });
  }
  const shade = gradient('#180e0a', 0.88);
  const shadow = (x: number, z: number, w: number, d: number, y = 0, yaw = 0) =>
    put(disc, shade, x, y + 0.007, z, w, d, 1, yaw, -Math.PI / 2);

  const rock = weathered(camp ? 0x926e56 : egypt ? 0xd5a774 : 0x824333);
  const trim = weathered(camp ? 0x785447 : egypt ? 0xe9bb82 : 0xba633b);
  const earth = weathered(camp ? 0xb48448 : egypt ? 0xe3bf87 : 0x78823d);
  earth.map!.repeat.set(10, 10);
  const groundY = camp ? -0.77 : -0.24;
  block(earth, 0, groundY - 0.2, 0, 104, 0.4, 104);
  // The terrace occupies the entire walkable area. Keep the top exactly at camera ground level.
  const paving = weathered(camp ? 0xc19973 : egypt ? 0xe2be88 : 0xa7644b, bengal ? 8 : 4, bengal ? 16 : 6);
  paving.map!.repeat.set(4, 3);
  block(paving, 0, -0.5, 2, 15, 1, 12.4);
  for (const side of sides) {
    block(trim, side * 7.53, -0.23, 2, 0.38, 0.58, 13);
    block(trim, 0, -0.23, 2 + side * 6.27, 14.8, 0.58, 0.3);
  }

  const plinth = weathered(camp ? 0x563730 : egypt ? 0x30505c : 0x5e3026);
  const top = weathered(0x32241f);
  const stands = [-3.6, 0, 3.6].map((x) => {
    const z = x ? -0.25 : -0.82;
    shadow(x + 0.6, z + 0.55, 2.4, 4.15, 0, 0.82);
    shadow(x, z, 2.9, 2.9);
    block(top, x, 0.065, z, 1.45, 0.13, 1.45);
    block(brass, x, 0.142, z, 1.39, 0.024, 1.39);
    block(plinth, x, 0.19, z, 1.31, 0.072, 1.31);
    block(plinth, x, 0.58, z, 1.165, 0.72, 1.165);
    for (const s of sides) {
      for (const t of sides) block(brass, x + s * 0.576, 0.58, z + t * 0.576, 0.028, 0.69, 0.028);
    }
    for (const h of [0.265, 0.89]) block(brass, x, h, z, 1.18, 0.016, 1.18);
    block(top, x, 0.954, z, 1.31, 0.048, 1.31);
    block(brass, x, 0.998, z, 1.43, 0.042, 1.43);
    block(top, x, 1.067, z, 1.46, 0.096, 1.46);
    shadow(x, z, 1.33, 1.1, 1.115);
    const glint = new T.PointLight(0xffe0ac, 4.25, 2.25);
    glint.position.set(x - 0.67, 2.58, z + 0.81);
    scene.add(glint);
    return new V(x, 1.115, z);
  });
  // A small repeated gilt device on all four faces, visible even when circling an exhibit.
  const seal = canvas(256);
  seal.translate(128, 128);
  seal.strokeStyle = seal.fillStyle = '#edbe76';
  seal.lineWidth = 4.5;
  const petals = camp ? 16 : egypt ? 12 : 8;
  for (let i = 0; i < petals; i++) {
    seal.rotate(tau / petals);
    seal.beginPath();
    seal.moveTo(0, -22);
    seal.quadraticCurveTo(egypt ? 12 : 25, -60, 0, i % 2 && camp ? -76 : -99);
    seal.quadraticCurveTo(egypt ? -12 : -25, -60, 0, -22);
    if (camp) seal.fill();
    else seal.stroke();
  }
  for (const radius of [17, 108, 118]) {
    seal.beginPath();
    seal.arc(0, 0, radius, 0, tau);
    seal.stroke();
  }
  const ornament = new T.MeshLambertMaterial({ map: texture(seal), alphaTest: 0.35 });
  for (const pos of stands) {
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4;
      put(disc, ornament, pos.x + Math.sin(a) * 0.584, 0.58, pos.z + Math.cos(a) * 0.584, 0.365, 0.365, 1, a);
    }
  }

  // Single triangle stream for the irregular silhouettes of grasses, palms and foliage.
  const positions: number[] = [],
    colors: number[] = [];
  function leaf(a: Point, b: Point, c: Point, tint: T.Color) {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (const brightness of [0.48, 0.54, 1.52]) {
      colors.push(tint.r * brightness, tint.g * brightness, tint.b * brightness);
    }
  }
  function palm(x: number, z: number, size: number) {
    const h = groundY + size;
    const lean = range(-0.115, 0.115);
    const crown = x + Math.sin(lean) * size;
    put(
      round,
      wood,
      x + (crown - x) / 2,
      groundY + size / 2,
      z,
      size * 0.036,
      size,
      size * 0.036,
      0,
      0,
      -lean,
    );
    for (let i = 1; i <= 16; i++) {
      put(
        round,
        rock,
        x + ((crown - x) * i) / 16,
        groundY + (size * i) / 16,
        z,
        size * 0.04,
        size * 0.022,
        size * 0.04,
        0,
        0,
        -lean,
      );
    }
    shadow(x, z, size, size * 0.54, groundY);
    for (let f = 0; f < 18; f++) {
      const a = f * 2.4;
      const dx = Math.cos(a),
        dz = Math.sin(a);
      const tilt = range(-0.37, 0.33),
        len = range(0.35, 0.61) * size;
      const color = new T.Color(pick([0x495922, 0x74722b, 0x414c22, 0x6a802e]));
      const at = (t: number, offset: number) =>
        new V(
          crown + dx * t * len - dz * offset,
          h + size * (t * tilt + 0.76 * t * (1 - t)) - Math.abs(offset) * 0.75,
          z + dz * t * len + dx * offset,
        );
      for (let j = 0; j < 17; j++) {
        const t = j / 17;
        for (const s of sides) {
          const edge = at(t + 0.15, s * len * (0.05 + 0.148 * Math.sin(t * Math.PI)));
          leaf(at(t, 0), at(t + 0.093, 0), edge, color);
        }
      }
    }
  }

  if (camp) {
    const sail = weathered(0xe1bf8b);
    const flap = weathered(0xbc926b);
    const hem = matte(0x883e29);
    const cord = matte(0xd7ac77);
    const triangular = new T.CylinderGeometry(1, 1, 1, 3, 1, false, 0);
    // A-frame tents. The two visible eaves have stitched bands and a central opening.
    function tent(x: number, z: number, k: number, yaw: number) {
      const local = (
        mat: Surface,
        dx: number,
        dy: number,
        dz: number,
        w: number,
        h: number,
        d: number,
        roll = 0,
      ) => {
        block(
          mat,
          x + k * (dx * Math.cos(yaw) + dz * Math.sin(yaw)),
          groundY + k * dy,
          z + k * (dz * Math.cos(yaw) - dx * Math.sin(yaw)),
          w * k,
          h * k,
          d * k,
          yaw,
          0,
          roll,
        );
      };
      shadow(x, z, k * 5.8, k * 6.5, groundY);
      put(triangular, dark, x, groundY + 0.68 * k, z, 1.55 * k, 3.58 * k, 1.34 * k, yaw, -Math.PI / 2);
      local(wood, 0, 2.05, 0, 0.11, 0.11, 4.25);
      for (const s of sides) {
        local(sail, s * 0.69, 1, 0, 0.065, 2.52, 3.82, s * 0.598);
        for (const t of sides) {
          local(hem, s * 0.69, 1, t * 1.75, 0.077, 2.52, 0.11, s * 0.598);
          local(flap, s * 0.765, 0.88, t * 1.81, 0.44, 2.24, 0.06, s * 0.49);
          local(cord, s * 1.45, 1.04, t * 1.94, 0.023, 3.52, 0.023, s * 0.958);
          local(wood, s * 2.88, 0.13, t * 1.94, 0.09, 0.4, 0.09, s * 0.19);
        }
      }
    }
    for (const s of sides) {
      tent(s * 6.35, -6.8, 1.12, -s * 0.39);
      tent(s * 10.7, 2.2, 1.28, -s * 1.2);
      tent(s * 4.8, 12, 1.32, Math.PI + 0.19 * s);
      for (let i = 0; i < 24; i++) {
        const a = i * 0.13 + 0.08,
          r = range(16, 35);
        tent(s * Math.sin(a) * r, -Math.cos(a) * r, range(0.57, 0.95), range(-0.6, 0.6));
      }
    }

    const silk = canvas(512, 256);
    silk.fillStyle = '#891f20';
    silk.fillRect(0, 0, 512, 256);
    silk.drawImage(seal.canvas, 40, 30, 196, 196);
    silk.fillStyle = '#daa756';
    for (const y of [9, 19, 232, 242]) silk.fillRect(0, y, 512, 4);
    const banner = matte(0xffffff, texture(silk));
    banner.side = T.DoubleSide;
    function standard(x: number, z: number, h: number, k: number, angle: number) {
      cylinder(wood, x, h / 2 + groundY, z, 0.046 * k, h);
      put(stone, brass, x, h + groundY, z, 0.096 * k, 0.135 * k, 0.096 * k);
      const cloth = new T.PlaneGeometry(2, 1, 22, 4).translate(1, -0.5, 0);
      const mesh = new T.Mesh(cloth, banner);
      mesh.position.set(x, h + groundY - 0.16 * k, z);
      mesh.rotation.y = angle;
      mesh.scale.setScalar(k);
      scene.add(mesh);
      const verts = cloth.getAttribute('position');
      motions.push((t) => {
        for (let i = 0; i < verts.count; i++) {
          const u = (i % 23) / 22,
            v = Math.floor(i / 23) / 4;
          const wave = 9 * u - t * 3 + x + v * 0.8;
          verts.setXYZ(
            i,
            2 * u - 0.36 * u ** 4 * Math.sin(v * Math.PI),
            -v + u * (0.09 * Math.cos(wave) - 0.25),
            u * 0.22 * Math.sin(wave),
          );
        }
        verts.needsUpdate = true;
        cloth.computeVertexNormals();
      });
    }
    for (const s of sides) {
      standard(4.67 * s, -5.25, s < 0 ? 4.65 : 5.6, 1.05, s < 0 ? 0.18 : -0.45);
      standard(s * 8, 7.1, 5.8, 1.3, s * 0.6);
      standard(s * 2.2, 11, 4.3, 0.95, 0.47);
      for (let i = 0; i < 6; i++)
        standard((i + 0.61) * 3.51 * s, range(-20, -11), range(3.1, 5.3), 0.74, 0.37);
    }
  } else if (egypt) {
    const recess = matte(0x442516);
    const red = matte(0xaa5137);
    const lapis = matte(0x286277);
    const blocks = weathered(0xe4ae76, 9, 6);
    function terrace(y: number, z: number, count: number, height: number) {
      const width = count * 2.25;
      block(blocks, 0, y - 0.5, z - 3, width * 2 + 6, 1, 8);
      block(recess, 0, y + height / 2, z - 2, width * 2 + 5.6, height, 0.7);
      block(rock, 0, y + height + 0.38, z - 3, width * 2 + 6, 0.85, 7.4);
      block(trim, 0, y + height + 0.84, z - 3, width * 2 + 6.2, 0.18, 7.6);
      for (const s of sides) {
        for (let i = 0; i < count; i++) {
          const x = s * (3.2 + i * 2.25);
          block(trim, x, y + height / 2, z, 0.83, height, 0.95);
          block(rock, x, y + height - 0.25, z, 1.15, 0.5, 1.22);
          block(rock, x, y + 0.16, z, 1.15, 0.32, 1.2);
          block(red, x, y + height + 0.3, z + 0.72, 1.43, 0.21, 0.08);
        }
        block(blocks, s * (width + 1.95), y + height / 2, z, 1.96, height, 2);
      }
    }
    terrace(0.86, -23, 12, 4.6);
    terrace(6.38, -29, 8, 4.4);
    block(dark, 0, 8.55, -30.52, 3.4, 4.38, 0.7);
    block(trim, 0, 10.84, -30.05, 4.65, 0.44, 1.1);
    put(disc, ornament, 0, 9.23, -30.14, 1.69, 1.69, 1);
    shadow(0, -22, 55, 5, groundY);
    for (let i = 0; i < 37; i++) {
      const h = ((i + 1) * 6.65) / 37;
      block(rock, 0, h / 2 + groundY, -11 - i * 0.48, 5.65, h, 0.48);
      block(trim, 0, h + groundY - 0.026, -10.97 - i * 0.48, 5.65, 0.055, 0.49);
    }
    for (const s of sides) {
      block(rock, s * 1.95, 8.58, -30.05, 0.59, 4.39, 1);
      palm(s * 6.82, -10.2, s > 0 ? 6.71 : 7.62);
      palm(s * 8.11, -14.2, s > 0 ? 6.13 : 5.41);
      block(rock, s * 2.91, 3.08, -19.59, 0.47, 1.08, 19.04, 0, 0.356);
      for (let i = 0; i < 7; i++) {
        const z = -9 + 3.72 * i,
          x = s * 8.83;
        cylinder(rock, x, 0.12, z, 1.23, 0.75);
        cylinder(trim, x, 3.15, z, 0.86, 5.36);
        for (let j = 0; j < 18; j++) {
          const a = (j * tau) / 18;
          cylinder(trim, x + 0.73 * Math.cos(a), 3.2, z + 0.73 * Math.sin(a), 0.159, 5.24);
        }
        for (let j = 0; j < 5; j++) cylinder(j % 2 ? red : lapis, x, 5.15 + j * 0.12, z, 0.918, 0.115);
        cylinder(rock, x, 5.88, z, 1.05, 0.41);
        block(trim, x, 6.35, z, 2.38, 0.6, 2.42);
        shadow(x, z, 4.5, 5, groundY);
        if (s < 0 && i > 0 && i < 4) shadow(x + 3.3, z + 3.74, 3.7, 10.7, 0, 0.76);
      }
      block(trim, s * 8.83, 7.06, 2.13, 2.6, 0.84, 25.4);
      for (let i = 0; i < 12; i++) palm(s * range(11, 26), range(-20, 19), range(4, 9));
      for (let i = 0; i < 5; i++) {
        block(blocks, s * (5 + 3 * i), 1.75, 16.1, 3, 4, 1.4);
        block(trim, s * (5 + 3 * i), 3.85, 16.1, 3, 0.3, 1.77);
      }
      palm(s * 5.1, 11.6, range(5, 7));
    }
  } else {
    const brick = weathered(0xb65a37, 7, 18);
    const moss = weathered(0x575b22);
    const relief = weathered(0xd67d4c);
    function shrine(width: number, height: number, y: number, z: number) {
      const depth = width * 0.45;
      const n = Math.round(width / 2.6);
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * (width / n);
        block(brick, x, y + height / 2, z - depth / 2, width / n, height, depth);
        block(rock, x, y + height / 2, z + 0.16, 2.31, height * 0.89, 0.37);
        block(brick, x, y + height / 2, z + 0.36, 2.08, height * 0.77, 0.14);
        block(trim, x, y + height / 2, z + 0.46, 0.95, 0.95, 0.2, 0, 0, 0.785);
        block(relief, x, y + height / 2, z + 0.54, 0.58, 0.58, 0.25);
        for (const s of sides) block(trim, x + s * 0.9, y + height / 2, z + 0.53, 0.19, height * 0.82, 0.35);
      }
      block(trim, 0, y + height - 0.23, z - depth / 2, width + 0.7, 0.33, depth + 1.56);
      block(rock, 0, y + height, z - depth / 2, width + 0.91, 0.2, depth + 1.88);
      for (let j = 0; j < width; j++) {
        put(
          stone,
          moss,
          range(-width / 2, width / 2),
          y + height + 0.1,
          z - range(-0.8, 0.9),
          range(0.33, 1.15),
          range(0.11, 0.29),
          0.51,
          rand(),
        );
      }
    }
    shrine(41, 3.1, -0.28, -18);
    shrine(30, 2.8, 2.89, -20.5);
    shrine(17, 3.1, 5.72, -22.4);
    shrine(10, 2.3, 8.82, -24.3);
    shadow(0, -17.5, 48, 4.8, groundY);
    for (let i = 0; i < 5; i++) {
      block(i % 2 ? trim : brick, 0, 11.3 + i * 0.31, -26.5, 9.6 - 0.8 * i, 0.32, 4.1 - i * 0.4);
    }
    for (let i = 0; i < 25; i++) {
      const h = (i + 1) * 0.242;
      block(rock, 0, h / 2 + groundY, -10.3 - i * 0.44, 3.62, h, 0.44);
      block(trim, 0, h + groundY - 0.035, -10.27 - i * 0.44, 3.62, 0.07, 0.44);
    }
    for (const s of sides) {
      block(brick, s * 1.96, 2.63, -15.62, 0.55, 1.2, 12.8, 0, 0.498);
      for (let i = 0; i < 8; i++) {
        const z = -11.7 + i * 3.5;
        block(brick, s * 9.4, 0.39, z, 1.72, 1.26, 3.5);
        block(rock, s * 9.4, 1.05, z, 1.98, 0.15, 3.49);
        block(brick, s * 9.4, 1.52, z, 1.96, range(1, 2.3), 1.64);
        palm(s * range(11, 19), z, range(5.3, 9.7));
      }
      palm(s * 6.22, -7.1, 6.21);
      for (let i = 0; i < 4; i++) {
        block(brick, s * (3 + i * 2.52), 1.1, 12.8, 2.52, 2.68, 1.53);
        block(rock, s * (3 + i * 2.52), 2.49, 12.8, 2.6, 0.23, 1.86);
        palm(s * (3 + i * 2.52), 15.6, range(4.2, 8.6));
      }
    }
  }

  // Broken rocky ground and vegetation soften the join between the terrain and panorama.
  const scrub = matte(bengal ? 0x3c5423 : 0x817039);
  for (let i = 0; i < 96; i++) {
    const a = (i * tau) / 96;
    const distance = range(26, 40);
    const x = Math.sin(a) * distance,
      z = Math.cos(a) * distance;
    const scale = range(0.6, bengal ? 3.6 : 1.7);
    put(stone, i % 3 && !egypt ? scrub : rock, x, groundY, z, 3.8, scale, 2.4, a, range(-0.24, 0.24));
    shadow(x, z, 9, 6, groundY);
  }
  const blades = (camp ? [0xe8b65a, 0x9f6228, 0xbe7632] : [0x9aab38, 0x667c2a, 0x555d28]).map(
    (c) => new T.Color(c),
  );
  for (let i = 0; i < (egypt ? 350 : 2800); i++) {
    const x = range(-16, 16),
      z = range(-16, 16);
    if (Math.abs(x) < 7.66 && z > -4.49 && z < 8.43) continue;
    if (!camp && Math.abs(x) < 2.95) continue;
    const h = range(0.22, camp ? 1.08 : 0.64);
    if (i % 6 === 0)
      put(stone, i % 4 ? rock : trim, x, groundY, z, h * 0.53, h * 0.44, h * 0.46, rand(), rand());
    for (let j = 0; j < 8; j++) {
      const a = range(0, tau);
      const p = new V(x + range(-0.16, 0.16), groundY, z + range(-0.16, 0.16));
      leaf(
        p,
        p.clone().add(new V(Math.cos(a) * 0.074, 0, Math.sin(a) * 0.074)),
        p.clone().add(new V(Math.sin(a) * 0.26, h * range(0.51, 1.05), -Math.cos(a) * 0.26)),
        pick(blades),
      );
    }
  }
  const foliage = new T.BufferGeometry();
  foliage.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  foliage.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  foliage.computeVertexNormals();
  scene.add(new T.Mesh(foliage, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })));

  for (const [geo, materials] of batches) {
    for (const [mat, transforms] of materials) {
      const instances = new T.InstancedMesh(geo, mat, transforms.length);
      transforms.forEach((matrix, i) => instances.setMatrixAt(i, matrix));
      scene.add(instances);
    }
  }

  const dust = new T.BufferGeometry();
  const particles = new Float32Array((bengal ? 1800 : 440) * 3);
  for (let i = 0; i < particles.length; i += 3) {
    particles[i] = range(-14, 14);
    particles[i + 1] = range(0, 9);
    particles[i + 2] = range(-12, 12);
  }
  const particlePos = new T.BufferAttribute(particles.slice(), 3);
  dust.setAttribute('position', particlePos);
  const glint = canvas(64);
  glint.fillStyle = '#ffffff';
  glint.beginPath();
  glint.ellipse(32, 32, bengal ? 1.6 : 20, 29, bengal ? 0.15 : 0, 0, tau);
  glint.fill();
  const specks = new T.Points(
    dust,
    new T.PointsMaterial({
      color: bengal ? 0xfffacd : 0xffcb72,
      size: bengal ? 0.22 : 0.042,
      transparent: true,
      map: texture(glint),
      opacity: bengal ? 0.32 : 0.67,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  scene.add(specks);
  motions.push((t) => {
    for (let i = 0; i < particles.length; i += 3) {
      const y = particles[i + 1]!;
      const level = bengal ? 9 - ((y + t * 4.3) % 9) : y + Math.sin(t * 0.7 + i) * 0.17;
      particlePos.setXY(i / 3, particles[i]! + (bengal ? -level * 0.15 : 0.49 * Math.sin(t + i)), level);
    }
    particlePos.needsUpdate = true;
  });
  return {
    stands,
    tick(t) {
      for (const fn of motions) fn(t);
    },
  };
}
