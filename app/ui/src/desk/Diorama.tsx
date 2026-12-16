import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import { RotateCcw, MoveHorizontal } from 'lucide-react';
import type { Draft } from '@casefit/studio';
import { buildGallery } from '../Gallery.js';
import { dispose } from '../museum/scene.js';
import { finish } from './finish.js';

type Focus = { objectId?: string; caseId?: string; preview: boolean; warning: boolean };
type Props = Focus & { draft: Draft; select: (id: string) => void };

function mount(
  host: HTMLDivElement,
  draft: Draft,
  labels: HTMLButtonElement[],
  select: (id: string) => void,
  lost: () => void,
) {
  const { layout } = draft.plan;
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  host.append(canvas);
  let cancelled = false,
    frame = 0;
  const render = () => {
    if (!frame && !cancelled) frame = requestAnimationFrame(draw);
  };
  const mounts = new Map<string, T.Group>();
  const room = buildGallery(layout, '', draft.synthetic, new Map(), render, mounts);
  const { scene, center, radius, walls, targets, lamps, anchors } = room;
  finish(room, layout, mounts);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12 * radius);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const halo = document.createElement('canvas');
  halo.width = halo.height = 256;
  const context = halo.getContext('2d')!;
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, '#ffffffff');
  gradient.addColorStop(0.43, '#ffffffaa');
  gradient.addColorStop(1, '#ffffff00');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  const light = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(halo),
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    opacity: 0.9,
  });
  const pool = new T.Mesh(new T.PlaneGeometry(1, 1), light);
  pool.rotation.x = -Math.PI / 2;
  scene.add(pool);
  pool.visible = false;
  const outline = new T.LineLoop(
    new T.BufferGeometry().setFromPoints(
      [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ].map(([x, z]) => new T.Vector3(x, 0, z)),
    ),
    new T.LineBasicMaterial(),
  );
  scene.add(outline);
  outline.visible = false;
  const points = layout.environment.placements.map((p) => new T.Vector3(p.xM, 0.1, -p.yM));
  const home = { angle: 0.55, pitch: 0.52 };
  let angle = home.angle,
    pitch = home.pitch;
  let width = 0,
    height = 0;
  let focus: Focus = { preview: false, warning: false };
  const descend = draft.synthetic && draft.plan.revision <= 1 && !reduced;
  const start = performance.now();
  let move:
    { at: number; mount: T.Group; from: T.Vector3; to: T.Vector3; start: number; end: number } | undefined;
  function update(next: Focus) {
    const id = next.caseId;
    const p = layout.environment.placements.find((x) => x.caseId === id);
    outline.visible = pool.visible = !!p;
    if (p) {
      pool.position.set(p.xM, 0.025, -p.yM);
      pool.scale.set(p.widthM * 2.35, p.depthM * 2.55, 1);
      outline.position.set(p.xM, 0.043, -p.yM);
      outline.rotation.y = pool.rotation.z = (p.rotationDeg * Math.PI) / 180;
      outline.scale.set(p.widthM / 2 + 0.15, 1, p.depthM / 2 + 0.15);
      light.color.set(next.warning ? 0xff7429 : next.preview ? 0x70e2af : 0xffc369);
      outline.material.color.set(next.warning ? 0xffbc7d : next.preview ? 0x94e8c6 : 0xf4d19b);
    }
    for (const [key, lamp] of lamps) lamp.intensity = key === id ? 11 : 5;
    if (focus.preview !== next.preview || focus.caseId !== id) {
      const object = layout.objects.find((o) => o.objectId === next.objectId);
      const source = layout.environment.placements.find((x) => x.caseId === object?.assignedCaseId);
      const mount = object && mounts.get(object.objectId);
      const dest = next.preview ? p : source;
      if (source && mount && dest && (next.preview || focus.preview)) {
        const to = new T.Vector3(
          dest.xM - source.xM,
          dest.baseM - source.baseM,
          source.yM - dest.yM,
        ).applyAxisAngle(T.Object3D.DEFAULT_UP, (-source.rotationDeg * Math.PI) / 180);
        move = {
          at: performance.now(),
          mount,
          from: mount.position.clone(),
          to,
          start: mount.rotation.y,
          end: ((dest.rotationDeg - source.rotationDeg) * Math.PI) / 180,
        };
      }
    }
    focus = next;
    render();
  }
  function resize() {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(1900000 / (width * height))));
    renderer.setSize(width, height, false);
    render();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  const projected = new T.Vector3();
  function draw(now: number) {
    frame = 0;
    if (cancelled || !width || !height) return;
    const arrival = !descend ? 1 : T.MathUtils.smootherstep(now - start, 0, 1350);
    const a = angle - (1 - arrival) * 0.25,
      e = pitch + (1 - arrival) * 0.35;
    const aspect = width / height;
    const half =
      Math.max((radius * 1.055) / aspect, radius * (Math.sin(e) + 0.04) + center.y * 1.48 * Math.cos(e)) *
      (1 + (1 - arrival) * 0.11);
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    const direction = new T.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    camera.position.copy(center).addScaledVector(direction, radius * 4);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    for (const wall of walls) {
      const visible = wall.normal.dot(direction) < -0.01;
      if (wall.mesh.visible !== visible) renderer.shadowMap.needsUpdate = true;
      wall.mesh.visible = visible;
    }
    if (move) {
      const t = reduced ? 1 : T.MathUtils.smootherstep(now - move.at, 0, 930);
      move.mount.position.lerpVectors(move.from, move.to, t);
      move.mount.position.y += Math.sin(t * Math.PI) * 1.25;
      move.mount.rotation.y = T.MathUtils.lerp(move.start, move.end, t);
      renderer.shadowMap.needsUpdate = true;
      if (t === 1) move = undefined;
    }
    renderer.render(scene, camera);
    const occupied: { x: number; y: number; w: number }[] = [];
    const order = anchors
      .map((_, i) => i)
      .sort((i, j) => Number(anchors[j]!.id === focus.caseId) - Number(anchors[i]!.id === focus.caseId));
    for (const i of order) {
      const el = labels[i]!;
      projected.copy(points[i]!).project(camera);
      const title = anchors[i]!.label;
      const caption =
        width < 480 || anchors.length > 5 ? title.replace(/^(?:Vitrine (\d+)|Case ([A-Z]))$/, '$1$2') : title;
      if (el.textContent !== caption) el.textContent = caption;
      const w = el.offsetWidth || 74;
      const x = T.MathUtils.clamp(((1 + projected.x) * width) / 2, w / 2 + 2, width - w / 2 - 2),
        y = ((1 - projected.y) * height) / 2 + Math.min(50, width * 0.068);
      const hide =
        y > height - 16 ||
        occupied.some((a) => Math.abs(x - a.x) < (w + a.w) / 2 + 4 && Math.abs(y - a.y) < 36);
      el.style.visibility = hide ? 'hidden' : 'visible';
      if (!hide) {
        occupied.push({ x, y, w });
        el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%)';
      }
    }
    if (arrival < 1 || move) render();
  }
  let pressed: { id: number; x: number; y: number; angle: number; pitch: number } | undefined;
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pressed = { id: e.pointerId, x: e.clientX, y: e.clientY, angle, pitch };
  };
  canvas.onpointermove = (e) => {
    if (!pressed || pressed.id !== e.pointerId) return;
    angle = pressed.angle - (e.clientX - pressed.x) * 0.007;
    pitch = T.MathUtils.clamp(pressed.pitch + (e.clientY - pressed.y) * 0.005, 0.23, 1.23);
    render();
  };
  canvas.onlostpointercapture = () => {
    pressed = undefined;
  };
  canvas.onpointerup = (e) => {
    if (!pressed || pressed.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 6) {
      const rect = canvas.getBoundingClientRect(),
        ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2(((e.clientX - rect.left) / width) * 2 - 1, 1 - (2 * (e.clientY - rect.top)) / height),
        camera,
      );
      const hit = ray.intersectObjects(targets, false)[0];
      if (hit) select(hit.object.userData.caseId);
    }
    pressed = undefined;
  };
  canvas.addEventListener('webglcontextlost', lost);
  resize();
  return {
    update,
    reset() {
      angle = home.angle;
      pitch = home.pitch;
      render();
    },
    dispose() {
      cancelled = true;
      resizeObserver.disconnect();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', lost);
      dispose(scene);
      renderer.dispose();
      canvas.remove();
    },
  };
}

export default function Diorama({ draft, select, ...focus }: Props) {
  const ref = useRef<HTMLDivElement>(null),
    api = useRef<ReturnType<typeof mount> | null>(null);
  const [flat, setFlat] = useState(false);
  const choose = useRef(select);
  choose.current = select;
  const { layout } = draft.plan;
  useEffect(() => {
    if (flat) return;
    const host = ref.current!;
    const labels = Array.from(host.querySelectorAll<HTMLButtonElement>('.cd-marker'));
    try {
      api.current = mount(
        host,
        draft,
        labels,
        (id) => choose.current(id),
        () => setFlat(true),
      );
    } catch {
      setFlat(true);
      return;
    }
    return () => {
      api.current?.dispose();
      api.current = null;
    };
  }, [draft, flat]);
  useEffect(() => {
    api.current?.update(focus);
  }, [draft, focus.preview, focus.caseId, focus.warning, focus.objectId, flat]);
  const cases = flat
    ? layout.cases
    : layout.environment.placements.flatMap((p) => layout.cases.find((c) => c.caseId === p.caseId) ?? []);
  return (
    <div className="cd-model">
      <div className={flat ? 'cd-flat' : 'cd-orbit'} ref={ref} aria-label="Gallery model">
        {flat && <span className="cd-kicker">Case list · 3D unavailable</span>}
        {cases.map((c) => (
          <button
            type="button"
            key={c.caseId}
            className={'cd-marker' + (focus.caseId === c.caseId ? ' active' : '')}
            data-preview={focus.preview && !focus.warning}
            aria-label={'Inspect ' + c.label}
            onClick={() => select(c.caseId)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {!flat && (
        <button
          type="button"
          className="cd-orbit-help"
          onClick={() => api.current?.reset()}
          aria-label="Reset gallery view"
        >
          <MoveHorizontal /> Drag to rotate <span />
          <RotateCcw /> Reset
        </button>
      )}
    </div>
  );
}
