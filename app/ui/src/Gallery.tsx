import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import type { Plan } from '@casefit/studio';
import { RotateCcw, RotateCw, Minus, Plus, Scan } from 'lucide-react';

type Props = { layout: Plan['layout']; selected: string; select: (id: string) => void; fallback: () => void };
type Tag = { id: string; label: string; x: number; y: number };

// Geometry is in metres. Three's vertical axis is Y, so the plan maps to (x, z, -y).
function build(layout: Props['layout'], selected: string) {
  const scene = new T.Scene();
  const anchors: { id: string; label: string; point: T.Vector3 }[] = [];
  const stone = new T.MeshStandardMaterial({ color: 0xf8f5ed, roughness: 0.9 });
  const edge = new T.MeshStandardMaterial({ color: 0xe0dacf });
  const oak = new T.MeshStandardMaterial({ color: 0xcc9260 });
  const brass = new T.MeshStandardMaterial({ color: 0xb78c4d, roughness: 0.45 });
  const frame = new T.MeshStandardMaterial({ color: 0x36494a });
  const trim = new T.MeshStandardMaterial({ color: 0x899a96 });
  const glass = new T.MeshPhongMaterial({
    color: 0x94d3d8,
    opacity: 0.17,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    shininess: 80,
  });
  const accent = new T.MeshBasicMaterial({ color: 0x098470 });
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
  const walls: { mesh: T.Group; mid: T.Vector3; normal: T.Vector3 }[] = [];
  for (const r of layout.zones) {
    const points = r.polygonM.map((p) => new T.Vector2(p.xM, p.yM));
    if (T.ShapeUtils.isClockWise(points)) points.reverse();
    const shape = new T.Shape(points);
    const floor = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: false }), [
      stone,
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
        new T.LineBasicMaterial({ color: 0xdad5c8, transparent: true, opacity: 0.6 }),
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
      walls.push({ mesh: wall, mid: wall.position.clone().addScaledVector(along, len / 2), normal });
      box(wall, stone, len / 2, h / 2, 0.075, len + 0.14, h, 0.15);
      box(wall, edge, len / 2, 0.09, -0.024, len, 0.18, 0.05);
      box(wall, edge, len / 2, h - 0.12, -0.03, len, 0.14, 0.06);
      box(wall, trim, len / 2, h + 0.005, 0.075, len + 0.14, 0.018, 0.15);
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
    if (b > 0.12) box(group, oak, 0, b / 2 + 0.035, 0, w, b - 0.1, d);
    box(group, metal, 0, b, 0, w + 0.035, 0.065, d + 0.035);
    box(group, stone, 0, b + 0.04, 0, w * 0.95, 0.04, d * 0.95);
    box(group, glass, 0, b + h / 2, 0, w, h, d);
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
      const { widthM: ow, heightM: oh, depthM: od } = o.mountedDimensionsM;
      const x = ((i + 0.5) / objects.length - 0.5) * w,
        y = b + 0.08 + oh / 2;
      box(group, frame, x, y, 0, ow + 0.04, oh + 0.04, od);
      box(group, brass, x, y, od / 2, ow, oh, 0.014);
      box(
        group,
        new T.MeshStandardMaterial({ color: 0x833f30 }),
        x,
        y,
        od / 2 + 0.01,
        ow * 0.91,
        oh * 0.84,
        0.013,
      );
      if (o.objectId === 'obj-mounted-1')
        for (let j = -2; j <= 2; j++) {
          const ornament = box(
            group,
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
  scene.add(new T.HemisphereLight(0xfffcf5, 0xf5eee0, 1.9));
  const sun = new T.DirectionalLight(0xfff6e4, 2.1);
  sun.target.position.copy(center);
  scene.add(sun.target);
  sun.position.copy(center).add(new T.Vector3(-radius * 0.6, radius * 2, radius));
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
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
  return { scene, anchors, center, radius, walls };
}

export default function Gallery({ layout, selected, select, fallback }: Props) {
  const node = useRef<HTMLDivElement>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const view = useRef({ angle: 0.55, elevation: 0.51, scale: 1 });
  const render = useRef(() => {});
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
    renderer.shadowMap.type = T.PCFShadowMap;
    const { scene, anchors, center, radius, walls } = build(layout, selected);
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, radius * 12);
    const canvas = renderer.domElement;
    el.appendChild(canvas);
    function draw() {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const { angle: a, elevation: e, scale } = view.current;
      const aspect = w / h,
        half =
          Math.max((radius * 1.16) / aspect, radius * (Math.sin(e) + 0.15) + center.y * 1.62 * Math.cos(e)) /
          scale;
      Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
      camera.position
        .set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
        .multiplyScalar(radius * 4)
        .add(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      for (const wall of walls)
        wall.mesh.visible = wall.normal.dot(camera.position.clone().sub(center)) < -0.01;
      renderer.render(scene, camera);
      setTags(
        anchors.map(({ id, label, point }) => {
          const v = point.clone().project(camera);
          return { id, label, x: (v.x + 1) * 50, y: (1 - v.y) * 50 };
        }),
      );
    }
    render.current = draw;
    const resize = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      draw();
    });
    resize.observe(el);
    canvas.onpointerdown = (event) => canvas.setPointerCapture(event.pointerId);
    canvas.onpointermove = (event) => {
      if (!canvas.hasPointerCapture(event.pointerId)) return;
      view.current.angle -= event.movementX * 0.009;
      view.current.elevation = Math.max(
        0.18,
        Math.min(1.5, view.current.elevation + event.movementY * 0.007),
      );
      draw();
    };
    return () => {
      resize.disconnect();
      canvas.remove();
      scene.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.LineSegments) {
          obj.geometry.dispose();
          for (const m of [obj.material].flat()) m.dispose();
        }
        if (obj instanceof T.DirectionalLight) obj.shadow.dispose();
      });
      renderer.dispose();
    };
  }, [layout, selected]);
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
          style={{ left: t.x + '%', top: t.y + '%' }}
          onClick={() => select(t.id)}
        >
          {t.label}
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
        <button
          title="Fit gallery"
          onClick={() => {
            view.current = { angle: 0.55, elevation: 0.51, scale: 1 };
            render.current();
          }}
        >
          <Scan />
        </button>
        <button title="Zoom in" onClick={() => adjust(0, 1.19)}>
          <Plus />
        </button>
      </div>
    </>
  );
}
