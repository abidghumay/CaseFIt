import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import type { Plan } from '@casefit/studio';
import { RotateCcw, RotateCw, Minus, Plus, Scan, Focus } from 'lucide-react';
import { manuscriptMap } from './manuscript.js';
import { artifact } from './museum/artifacts.js';
import { museumIndex } from './museum/exhibition.js';

type Props = {
  layout: Plan['layout'];
  synthetic: boolean;
  selected: string;
  select: (id: string) => void;
  fallback: () => void;
  lights: Record<string, number>;
};
type Tag = { id: string; label: string; text: string; x: number; y: number };

function dispose(root: T.Object3D) {
  const materials = new Set<T.Material>();
  const maps = new Set<T.Texture>();
  root.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.LineSegments) {
      obj.geometry.dispose();
      for (const m of [obj.material].flat()) materials.add(m);
    }
    if (obj instanceof T.DirectionalLight || obj instanceof T.SpotLight) obj.shadow.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof T.Texture) maps.add(value);
    material.dispose();
  }
  for (const texture of maps) texture.dispose();
}

// Project a soft halo on the stone behind each wall lamp.
function amberGlow() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5) * 2;
      data.set([255, 255, 255, 255 * Math.max(0, 1 - r) ** 2], (y * size + x) * 4);
    }
  }
  const map = new T.DataTexture(data, size, size);
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return new T.MeshBasicMaterial({
    color: 0xff942e,
    map,
    transparent: true,
    opacity: 0.7,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide,
  });
}

// Geometry is in metres. Three's vertical axis is Y, so the plan maps to (x, z, -y).
export function buildGallery(
  layout: Props['layout'],
  selected: string,
  synthetic: boolean,
  models: Map<number, T.Group>,
  ready: () => void,
  mounts?: Map<string, T.Group>,
) {
  const scene = new T.Scene();
  const anchors: { id: string; label: string; point: T.Vector3 }[] = [];
  const lamps = new Map<string, T.SpotLight>();
  const targets: T.Mesh[] = [];
  const stone = new T.MeshStandardMaterial({ color: 0x67554a, roughness: 0.94 });
  const tile = new T.MeshStandardMaterial({ color: 0x886e58, roughness: 0.68 });
  const edge = new T.MeshStandardMaterial({ color: 0x423227 });
  const oak = new T.MeshStandardMaterial({ color: 0x673c27 });
  const brass = new T.MeshStandardMaterial({ color: 0xe3ac58, roughness: 0.4, metalness: 0.48 });
  const frame = new T.MeshStandardMaterial({ color: 0x291e19 });
  const trim = new T.MeshStandardMaterial({ color: 0xb38c5e });
  const silk = new T.MeshStandardMaterial({ color: 0xc9ac85 });
  const luminous = new T.MeshBasicMaterial({ color: 0xffdf9e });
  const glow = amberGlow();
  const glass = new T.MeshPhongMaterial({
    color: 0xa5d0cf,
    opacity: 0.085,
    transparent: true,
    depthWrite: false,
    shininess: 95,
  });
  const accent = new T.MeshBasicMaterial({ color: 0xffbd54 });
  const box = (
    parent: T.Object3D,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = !m.transparent;
    parent.add(mesh);
    return mesh;
  };
  const all = layout.zones.flatMap((r) => r.polygonM);
  const xs = all.map((p) => p.xM),
    ys = all.map((p) => p.yM);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const center = new T.Vector3(
    (minX + maxX) / 2,
    Math.max(...layout.zones.map((z) => z.ceilingHeightM)) * 0.42,
    -(minY + maxY) / 2,
  );
  const radius = Math.max(3, Math.hypot(maxX - minX, maxY - minY) / 2);
  const walls: { width: number; height: number; mesh: T.Group; mid: T.Vector3; normal: T.Vector3 }[] = [];
  for (const r of layout.zones) {
    const points = r.polygonM.map((p) => new T.Vector2(p.xM, p.yM));
    if (T.ShapeUtils.isClockWise(points)) points.reverse();
    const shape = new T.Shape(points);
    const floor = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: false }), [
      tile,
      edge,
    ]);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.22;
    floor.receiveShadow = true;
    scene.add(floor);
    // Cut tile joints at each polygon boundary, including concave outlines.
    const joints: T.Vector3[] = [];
    for (const swap of [false, true]) {
      const p = points.map((v) => (swap ? new T.Vector2(v.y, v.x) : v));
      const step = Math.max(1, Math.ceil(radius / 36));
      const start = Math.ceil(Math.min(...p.map((v) => v.x))),
        end = Math.max(...p.map((v) => v.x));
      for (let tick = 0; tick < 100 && start + tick * step < end; tick++) {
        const x = start + tick * step;
        const crossings: number[] = [];
        p.forEach((a, i) => {
          const b = p[(i + 1) % p.length]!;
          if (x >= a.x !== x >= b.x) crossings.push(a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
        });
        for (const y of crossings.sort((a, b) => a - b))
          joints.push(new T.Vector3(swap ? y : x, 0.005, swap ? -x : -y));
      }
    }
    scene.add(
      new T.LineSegments(
        new T.BufferGeometry().setFromPoints(joints),
        new T.LineBasicMaterial({ color: 0x23160f, transparent: true, opacity: 0.35 }),
      ),
    );
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]!,
        len = b.distanceTo(a),
        theta = Math.atan2(b.y - a.y, b.x - a.x);
      const wall = new T.Group(),
        h = r.ceilingHeightM;
      wall.position.set(a.x, 0, -a.y);
      wall.rotation.y = theta;
      scene.add(wall);
      const along = new T.Vector3(Math.cos(theta), 0, -Math.sin(theta));
      const normal = new T.Vector3(Math.sin(theta), 0, Math.cos(theta));
      walls.push({
        width: len,
        height: h,
        mesh: wall,
        mid: wall.position.clone().addScaledVector(along, len / 2),
        normal,
      });
      box(wall, stone, len / 2, h / 2, 0.075, len + 0.14, h, 0.15);
      box(wall, edge, len / 2, 0.09, -0.024, len, 0.18, 0.05);
      box(wall, edge, len / 2, h - 0.12, -0.03, len, 0.14, 0.06);
      box(wall, trim, len / 2, h + 0.005, 0.075, len + 0.14, 0.018, 0.15);
      if (h > 2 && len > 2) {
        const count = Math.min(8, Math.max(1, Math.floor(len / 3)));
        const lampY = h * 0.64;
        box(wall, brass, len / 2, h - 0.24, -0.028, len, 0.022, 0.065);
        for (let j = 0; j < count; j++) {
          const x = (len * (j + 0.5)) / count;
          if (
            layout.environment.openings.some(
              (o) => Math.hypot(o.xM - (a.x + x * along.x), o.yM - (a.y - x * along.z)) < o.widthM / 2 + 0.24,
            )
          )
            continue;
          const halo = new T.Mesh(new T.PlaneGeometry(2.2, 2.8), glow);
          halo.position.set(x, lampY, -0.01);
          wall.add(halo);
          box(wall, brass, x, lampY, -0.04, 0.16, 0.7, 0.09);
          box(wall, luminous, x, lampY, -0.1, 0.095, 0.47, 0.095);
        }
      }
      for (const o of layout.environment.openings.filter(
        (o) => o.zoneId === r.zoneId || o.toZoneId === r.zoneId,
      )) {
        const rel = new T.Vector3(o.xM, 0, -o.yM).sub(wall.position),
          x = rel.dot(along);
        if (Math.abs(rel.dot(normal)) > 0.01 || x < 0 || x > len) continue;
        const y = o.sillM + o.heightM / 2;
        box(wall, frame, x, y, -0.045, o.widthM + 0.1, o.heightM + 0.1, 0.08);
        box(wall, new T.MeshBasicMaterial({ color: 0xd9eef0 }), x, y, -0.09, o.widthM, o.heightM, 0.02);
        box(wall, frame, x, y, -0.12, 0.03, o.heightM, 0.03);
      }
    });
  }
  for (const p of layout.environment.placements) {
    const c = layout.cases.find((k) => k.caseId === p.caseId)!;
    const objects = layout.objects.filter((o) => o.assignedCaseId === p.caseId);
    const group = new T.Group();
    scene.add(group);
    group.position.set(p.xM, 0, -p.yM);
    group.rotation.y = (p.rotationDeg * Math.PI) / 180;
    const { baseM: b, heightM: h, widthM: w, depthM: d } = p;
    const focus = selected === p.caseId;
    const metal = focus ? accent : frame;
    box(group, frame, 0, 0.06, 0, w * 0.92, 0.12, d * 0.9);
    if (b > 0.12) {
      const base = box(group, oak, 0, b / 2 + 0.035, 0, w, b - 0.1, d);
      base.userData.caseId = p.caseId;
      targets.push(base);
    }
    if (b > 0.25) box(group, brass, 0, 0.14, 0, w + 0.01, 0.026, d + 0.01);
    box(group, metal, 0, b, 0, w + 0.035, 0.065, d + 0.035);
    box(group, silk, 0, b + 0.04, 0, w * 0.95, 0.04, d * 0.95);
    const pane = box(group, glass, 0, b + h / 2, 0, w, h, d);
    pane.userData.caseId = p.caseId;
    targets.push(pane);
    const lamp = new T.SpotLight(0xffe6ba, 0, h + 1.2, 0.62, 0.9, 1.5);
    lamp.position.set(0.12 * w, b + h + 0.35, 0.24 * d);
    lamp.target.position.set(0, b + 0.05, 0);
    group.add(lamp, lamp.target);
    lamps.set(p.caseId, lamp);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) box(group, metal, (side * w) / 2, b + h / 2, (end * d) / 2, 0.024, h, 0.024);
      box(group, metal, 0, b + h, (side * d) / 2, w, 0.032, 0.03);
      box(group, metal, (side * w) / 2, b + h, 0, 0.03, 0.032, d);
      if (focus) {
        box(group, accent, 0, 0.02, side * (d / 2 + 0.18), w + 0.4, 0.02, 0.045);
        box(group, accent, side * (w / 2 + 0.18), 0.02, 0, 0.045, 0.02, d + 0.4);
      }
    }
    if (b > 0.25) box(group, brass, 0, b * 0.62, d / 2 + 0.01, 0.35, 0.125, 0.024);
    objects.forEach((o, i) => {
      const mountParent = mounts ? new T.Group() : group;
      if (mounts) {
        mounts.set(o.objectId, mountParent);
        group.add(mountParent);
      }
      const { widthM: ow, heightM: oh, depthM: od } = o.mountedDimensionsM;
      const x = ((i + 0.5) / objects.length - 0.5) * w,
        y = b + 0.08 + oh / 2;
      const index = synthetic ? museumIndex(o.objectId) : undefined;
      if (index !== undefined) {
        let model = models.get(index);
        if (!model) {
          model = artifact(index, ready);
          model.traverse((obj) => {
            if (obj instanceof T.Mesh) obj.castShadow = obj.receiveShadow = true;
          });
          models.set(index, model);
        }
        // Keep the sculpture's proportions and place the bottom of its actual
        // bounding box on the mount. Do not alter its assessed dimensions.
        const size = new T.Box3().setFromObject(model).getSize(new T.Vector3());
        const scale = Math.min(ow / size.x, oh / size.y, od / size.z);
        const mount = new T.Group();
        mount.add(model);
        mount.scale.setScalar(scale);
        mount.position.set(x, b + 0.09 + (size.y * scale) / 2, 0);
        mountParent.add(mount);
        box(mountParent, edge, x, b + 0.075, 0, ow, 0.03, od);
        return;
      }
      box(mountParent, frame, x, y, 0, ow + 0.04, oh + 0.04, od);
      box(mountParent, brass, x, y, od / 2, ow, oh, 0.014);
      box(
        mountParent,
        new T.MeshStandardMaterial({ color: 0x833f30 }),
        x,
        y,
        od / 2 + 0.01,
        ow * 0.91,
        oh * 0.84,
        0.013,
      );
      if (synthetic && o.objectId === 'obj-parchment') {
        const page = new T.Mesh(
          new T.PlaneGeometry(ow * 0.96, oh * 0.94),
          new T.MeshBasicMaterial({ map: manuscriptMap() }),
        );
        page.position.set(x, y, od / 2 + 0.025);
        mountParent.add(page);
      }
      if (o.objectId === 'obj-mounted-1')
        for (let j = -2; j <= 2; j++) {
          const ornament = box(
            mountParent,
            brass,
            x + j * ow * 0.155,
            y,
            od / 2 + 0.021,
            ow * 0.09,
            ow * 0.09,
            0.01,
          );
          ornament.rotation.z = Math.PI / 4;
        }
    });
    anchors.push({ id: c.caseId, label: c.label, point: new T.Vector3(p.xM, h + b + 0.24, -p.yM) });
  }
  for (const l of layout.environment.lights) box(scene, brass, l.xM, l.heightM, -l.yM, 0.25, 0.16, 0.25);
  for (const e of layout.environment.equipment) box(scene, trim, e.xM, 0.43, -e.yM, 0.9, 0.86, 0.4);
  scene.add(new T.HemisphereLight(0xffeccb, 0xf2c49b, 1.42));
  const sun = new T.DirectionalLight(0xffe5bf, 1.92);
  sun.target.position.copy(center);
  scene.add(sun.target);
  sun.position.copy(center).add(new T.Vector3(-radius * 0.6, radius * 2, radius));
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {
    left: -radius * 1.5,
    right: radius * 1.5,
    top: radius * 1.5,
    bottom: -radius * 1.5,
    near: 0.01,
    far: radius * 6,
  });
  sun.shadow.normalBias = 0.016;
  sun.shadow.bias = -0.0002;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  return {
    scene,
    anchors,
    center,
    radius,
    walls,
    lamps,
    targets,
    materials: { stone, tile, oak, trim, frame, brass, glass, silk, edge },
  };
}

const overview = { angle: 0.32, elevation: 0.64, scale: 1 };
export default function Gallery({ layout, selected, select, fallback, lights, synthetic }: Props) {
  const node = useRef<HTMLDivElement>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [focused, focus] = useState(false);
  const pose = layout.environment.placements.find((p) => p.caseId === selected);
  const view = useRef({ ...overview });
  const render = useRef(() => {});
  const engine = useRef<T.WebGLRenderer | null>(null);
  const models = useRef(new Map<number, T.Group>());
  const spots = useRef(new Map<string, T.SpotLight>());
  const pick = useRef(select);
  useEffect(() => {
    pick.current = select;
  }, [select]);

  useEffect(() => {
    const el = node.current!;
    let renderer: T.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      fallback();
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.type = T.PCFShadowMap;
    engine.current = renderer;
    const cache = models.current;
    el.appendChild(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost', fallback);
    return () => {
      renderer.domElement.removeEventListener('webglcontextlost', fallback);
      renderer.domElement.remove();
      for (const model of cache.values()) {
        model.removeFromParent();
        dispose(model);
      }
      cache.clear();
      renderer.dispose();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    const el = node.current!;
    const renderer = engine.current;
    if (!renderer) return;
    const cache = models.current;
    const { scene, anchors, center, radius, walls, lamps, targets } = buildGallery(
      layout,
      selected,
      synthetic,
      cache,
      () => render.current(),
    );
    for (const [index, model] of cache) {
      if (!model.parent) {
        dispose(model);
        cache.delete(index);
      }
    }
    spots.current = lamps;
    renderer.shadowMap.needsUpdate = true;
    const detail = focused && pose;
    if (detail) {
      center.set(detail.xM, detail.baseM + detail.heightM * 0.4, -detail.yM);
      for (const [id, lamp] of lamps) lamp.parent!.visible = id === selected;
    }
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, radius * 12);
    const canvas = renderer.domElement;
    function draw() {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const { angle: a, elevation: e, scale } = view.current;
      const aspect = w / h,
        half =
          (detail
            ? Math.max(detail.heightM * 0.95, (Math.hypot(detail.widthM, detail.depthM) * 0.65) / aspect)
            : Math.max(
                (radius * 1.12) / aspect,
                radius * (Math.sin(e) + 0.13) + center.y * 1.62 * Math.cos(e),
              )) / scale;
      Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
      camera.position
        .set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
        .multiplyScalar(radius * 4)
        .add(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      const direction = camera.position.clone().sub(center);
      for (const wall of walls) {
        const visible = wall.normal.dot(direction) < -0.01;
        if (visible !== wall.mesh.visible) renderer!.shadowMap.needsUpdate = true;
        wall.mesh.visible = visible;
      }
      renderer!.render(scene, camera);
      // A projected label must not cover another one. The cases themselves
      // remain clickable at every angle and are listed in the inventory.
      const shown: Tag[] = [];
      if (!detail) {
        for (const { id, label, point } of anchors) {
          const v = point.clone().project(camera);
          const x = (v.x + 1) * 50,
            y = (1 - v.y) * 50;
          if (x < 0 || y < 0 || x > 100 || y > 100) continue;
          const text =
            (anchors.length > 5 || w < 500) && selected !== id
              ? label.replace(/^(?:Vitrine (\d+)|Case ([A-Z]))$/, '$1$2')
              : label;
          if (
            shown.some(
              (other) =>
                (Math.abs(x - other.x) * w) / 100 <
                  Math.min(145, 30 + (text.length + other.text.length) * 3.6) &&
                (Math.abs(y - other.y) * h) / 100 < 34,
            )
          )
            continue;
          shown.push({ id, label, text, x, y });
        }
      }
      setTags(shown);
    }
    anchors.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
    // Coalesce model texture loads, drag events and slider updates into a
    // single render per animation frame. A stationary gallery stays idle.
    let frame = 0;
    render.current = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          draw();
        });
    };
    const resize = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      render.current();
    });
    resize.observe(el);
    let startX = 0,
      startY = 0;
    canvas.onpointerdown = (event) => {
      startX = event.clientX;
      startY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointerup = (event) => {
      if (
        detail ||
        !canvas.hasPointerCapture(event.pointerId) ||
        Math.hypot(event.clientX - startX, event.clientY - startY) > 5
      )
        return;
      const rect = canvas.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          1 - ((event.clientY - rect.top) / rect.height) * 2,
        ),
        camera,
      );
      const hit = ray.intersectObjects(targets, false)[0];
      if (hit) pick.current(hit.object.userData.caseId);
    };
    canvas.onpointermove = (event) => {
      if (!canvas.hasPointerCapture(event.pointerId)) return;
      view.current.angle -= event.movementX * 0.009;
      view.current.elevation = Math.max(
        0.18,
        Math.min(1.5, view.current.elevation + event.movementY * 0.007),
      );
      render.current();
    };
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      render.current = () => {};
      canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = null;
      for (const model of cache.values()) model.removeFromParent();
      dispose(scene);
    };
  }, [layout, selected, synthetic, focused]);
  useEffect(() => {
    for (const [id, lamp] of spots.current) lamp.intensity = (lights[id] ?? 75) * 0.087;
    render.current();
  }, [layout, selected, synthetic, focused, lights]);
  function reset() {
    view.current = { ...overview };
    focus(false);
    if (!focused) render.current();
  }
  function adjust(angle: number, zoom = 1) {
    view.current.angle += angle;
    view.current.scale = Math.min(3, Math.max(0.25, view.current.scale * zoom));
    render.current();
  }
  return (
    <>
      <div className="viewport" ref={node} />
      {tags.map((t) => (
        <button
          key={t.id}
          className={'tag ' + (t.id === selected ? 'chosen' : '')}
          title={t.label}
          aria-label={t.label}
          style={{ left: t.x + '%', top: t.y + '%' }}
          onClick={() => select(t.id)}
        >
          {t.text}
        </button>
      ))}
      <div className="tools floating">
        <button title="Rotate left" onClick={() => adjust(-Math.PI / 4)}>
          <RotateCcw />
        </button>
        <button title="Rotate right" onClick={() => adjust(Math.PI / 4)}>
          <RotateCw />
        </button>
        <button title="Zoom out" onClick={() => adjust(0, 0.84)}>
          <Minus />
        </button>
        <button title="Fit gallery" onClick={reset}>
          <Scan />
        </button>
        <button
          title={focused ? 'Show all cases' : 'Focus selected case'}
          disabled={!pose}
          className={focused ? 'on' : ''}
          aria-pressed={focused}
          onClick={() => {
            if (focused) return reset();
            view.current = { angle: 0.23 + (pose!.rotationDeg * Math.PI) / 180, elevation: 0.2, scale: 1 };
            focus(true);
          }}
        >
          <Focus />
        </button>
        <button title="Zoom in" onClick={() => adjust(0, 1.19)}>
          <Plus />
        </button>
      </div>
    </>
  );
}
