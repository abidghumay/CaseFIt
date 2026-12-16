import * as T from 'three';
import { buildHall, origin } from './hall.js';
import { buildWorld } from './worlds.js';
import { artifact } from './artifacts.js';
import { limits, constrain, pathTo, type Point } from './movement.js';

export function dispose(root: T.Object3D) {
  const garbage = new Set<{ dispose: () => void }>();
  root.traverse((node) => {
    if (
      node instanceof T.Mesh ||
      node instanceof T.Points ||
      node instanceof T.Line ||
      node instanceof T.Sprite
    ) {
      garbage.add(node.geometry);
      for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
        garbage.add(m);
        for (const t of Object.values(m)) if (t instanceof T.Texture) garbage.add(t);
      }
    }
    if (node instanceof T.InstancedMesh) node.dispose();
    if (node instanceof T.DirectionalLight || node instanceof T.PointLight || node instanceof T.SpotLight)
      node.shadow.dispose();
  });
  if (root instanceof T.Scene && root.background instanceof T.Texture) garbage.add(root.background);
  garbage.forEach((g) => g.dispose());
}
export type WalkControls = {
  home: () => void;
  guide: (i: number) => void;
  stride: (x: number, z: number) => void;
  visit: (i: number) => void;
  stop: () => void;
};
type Events = {
  choose: (i: number) => void;
  lost: () => void;
  ready: (controls: WalkControls) => void;
  paused: () => boolean;
  cancelGuide: () => void;
};
const plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
const clamp = T.MathUtils.clamp;
const smooth = (v: number) => v * v * (3 - 2 * v);
export function mount(host: HTMLElement, wing: number, labels: HTMLElement[], events: Events) {
  const hall = wing < 0,
    scene = new T.Scene(),
    cam = new T.PerspectiveCamera(54, 1, 0.055, 170);
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  const canvas = renderer.domElement;
  const abort = new AbortController(),
    opts = { signal: abort.signal };
  host.append(canvas);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ray = new T.Raycaster(),
    spawn = hall ? origin : new T.Vector3(0, 1.72, 5.4);
  cam.rotation.order = 'YXZ';
  const keys = new Set<string>();
  let yaw = 0,
    pitch = 0,
    moveX = 0,
    moveZ = 0,
    route: Point[] = [],
    tick: ((t: number) => void) | undefined,
    stopped = false;
  let tween:
    | {
        pos: T.Vector3;
        to: T.Vector3;
        yaw: number;
        end: number;
        pitch: number;
        angle: number;
        time: number;
        duration: number;
        done?: () => void;
      }
    | undefined;
  let tags: T.Vector3[] = [],
    stands: T.Vector3[] = [],
    last = 0,
    frame = 0;
  let bounds = limits([]),
    exiting = false,
    dirty = true;
  const invalidate = () => {
    dirty = true;
  };
  function size() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65, Math.sqrt(2400000 / (w * h))));
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.fov = hall ? clamp((2 * Math.atan(0.823 / cam.aspect) * 180) / Math.PI, 47, 56) : 58;
    cam.updateProjectionMatrix();
    invalidate();
  }
  const observer = new ResizeObserver(size);
  observer.observe(host);
  size();
  const resetInput = () => {
    keys.clear();
    moveX = moveZ = 0;
    route = [];
  };
  function interrupt() {
    if (exiting) return;
    route = [];
    tween = undefined;
    events.cancelGuide();
  }
  function glide(to: T.Vector3, target: T.Vector3, ms: number, done?: () => void) {
    resetInput();
    const d = target.clone().sub(to);
    tween = {
      pos: cam.position.clone(),
      to,
      yaw,
      end: yaw + Math.atan2(Math.sin(Math.atan2(-d.x, -d.z) - yaw), Math.cos(Math.atan2(-d.x, -d.z) - yaw)),
      pitch,
      angle: Math.atan2(d.y, Math.hypot(d.x, d.z)),
      duration: reduced ? 1 : ms,
      time: performance.now(),
      done,
    };
  }
  function visit(i: number) {
    if (exiting || events.paused()) return;
    if (!hall) {
      tween = undefined;
      resetInput();
      events.choose(i);
      return;
    }
    exiting = true;
    if (!reduced)
      canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 350, delay: 500, fill: 'forwards' });
    const target = tags[i]!.clone();
    target.y = 2.5;
    target.z = -0.25;
    glide(new T.Vector3(target.x * 0.84, 1.97, 1.62), target, 850, () => events.choose(i));
  }
  function guide(i: number) {
    if (exiting) return;
    const p = (hall ? tags : stands)[i]!.clone();
    p.y = hall ? 2.04 : 1.73;
    if (hall) p.z = -0.24;
    const to = new T.Vector3(hall ? p.x * 0.56 : p.x, spawn.y, hall ? 5.05 : p.z + 2.65);
    const waypoints = pathTo(cam.position, to, bounds);
    function step() {
      const next = waypoints.shift();
      if (!next) return;
      const goal = new T.Vector3(next.x, spawn.y, next.z);
      glide(goal, p, Math.min(1350, 460 + goal.distanceTo(cam.position) * 140), step);
    }
    step();
  }
  function home() {
    if (exiting) return;
    interrupt();
    if (hall) glide(spawn, new T.Vector3(0, 1.8, 0), 650);
    else {
      resetInput();
      cam.position.copy(spawn);
      yaw = 0;
      pitch = -0.02;
      invalidate();
    }
  }
  let press: { x: number; y: number; id: number; startYaw: number; startPitch: number } | undefined;
  const ndc = new T.Vector2();
  function clicked(x: number, y: number) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2);
    ray.setFromCamera(ndc, cam);
    for (const hit of ray.intersectObjects(targets, true)) {
      let obj: T.Object3D | null = hit.object;
      while (obj && obj.userData.index == null) obj = obj.parent;
      if (obj) {
        visit(obj.userData.index);
        return;
      }
    }
    const dest = ray.ray.intersectPlane(plane, new T.Vector3());
    if (dest) {
      interrupt();
      route = pathTo(cam.position, dest, bounds);
      keys.clear();
    }
  }
  const targets: T.Object3D[] = [];
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || e.button !== 0 || events.paused() || exiting) return;
      canvas.setPointerCapture(e.pointerId);
      press = { x: e.clientX, y: e.clientY, id: e.pointerId, startYaw: yaw, startPitch: pitch };
    },
    opts,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!press || e.pointerId !== press.id || exiting) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 7) return;
      interrupt();
      invalidate();
      yaw = press.startYaw - (e.clientX - press.x) * 0.0044;
      pitch = clamp(press.startPitch - (e.clientY - press.y) * 0.0036, -1.16, 1.15);
    },
    opts,
  );
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (press && e.pointerId === press.id) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 7 && !exiting)
          clicked(e.clientX, e.clientY);
        press = undefined;
      }
    },
    opts,
  );
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      press = undefined;
    },
    opts,
  );
  const bindings = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
  window.addEventListener(
    'keydown',
    (e) => {
      if (events.paused() || exiting || e.altKey || e.ctrlKey || e.metaKey || !bindings.includes(e.code))
        return;
      e.preventDefault();
      interrupt();
      keys.add(e.code);
    },
    opts,
  );
  window.addEventListener('keyup', (e) => keys.delete(e.code), opts);
  window.addEventListener('blur', resetInput, opts);
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      events.lost();
    },
    opts,
  );
  const v = new T.Vector3();
  let slow = 0;
  function draw(now: number) {
    if (stopped) return;
    frame = requestAnimationFrame(draw);
    if (events.paused()) {
      last = now;
      resetInput();
      return;
    }
    const moving = !!(tween || press || keys.size || route.length || moveX || moveZ);
    if (!dirty && !moving && reduced) {
      last = now;
      return;
    }
    if (!dirty && now - last < (moving ? 16 : 40)) return;
    dirty = false;
    if (now - last > 84 && last > 0 && renderer.getPixelRatio() > 0.81 && ++slow > 5) {
      renderer.setPixelRatio(Math.max(0.8, renderer.getPixelRatio() * 0.75));
      slow = 0;
    }
    const dt = clamp((now - last) / 1000, 0, 0.11);
    last = now;
    if (tween) {
      const t = smooth(clamp((now - tween.time) / tween.duration, 0, 1));
      cam.position.lerpVectors(tween.pos, tween.to, t);
      yaw = T.MathUtils.lerp(tween.yaw, tween.end, t);
      pitch = T.MathUtils.lerp(tween.pitch, tween.angle, t);
      if (t === 1) {
        const fn = tween.done;
        tween = undefined;
        fn?.();
      }
    } else {
      const held = (s: string) => Number(keys.has(s));
      yaw += (held('ArrowLeft') - held('ArrowRight')) * dt * 1.85;
      const x = moveX + held('KeyD') - held('KeyA'),
        z = moveZ + held('KeyS') - held('KeyW') + held('ArrowDown') - held('ArrowUp');
      if (route.length) {
        const p = route[0]!;
        v.set(p.x, spawn.y, p.z).sub(cam.position);
        if (v.length() < dt * 3.6) {
          cam.position.add(v);
          route.shift();
        } else cam.position.addScaledVector(v.normalize(), dt * 3.6);
      } else if (x || z) {
        v.set(x, 0, z).applyAxisAngle(T.Object3D.DEFAULT_UP, yaw).normalize();
        const next = constrain(cam.position.clone().addScaledVector(v, dt * 2.6), bounds);
        cam.position.set(next.x, spawn.y, next.z);
      }
    }
    cam.rotation.set(pitch, yaw, 0, 'YXZ');
    if (!reduced) tick?.(now / 1000);
    renderer.render(scene, cam);
    const width = host.clientWidth,
      height = host.clientHeight;
    tags.forEach((p, i) => {
      const el = labels[i]!;
      v.copy(p).project(cam);
      el.hidden =
        Math.abs(v.x) > 0.98 ||
        Math.abs(v.y) > 0.9 ||
        Math.abs(v.z) >= 1 ||
        ((1 - v.y) * height) / 2 > height - 96;
      if (!el.hidden) {
        el.style.transform =
          'translate3d(' +
          ((1 + v.x) * width) / 2 +
          'px,' +
          ((1 - v.y) * height) / 2 +
          'px,0) translate(-50%,-50%)';
        const distance = cam.position.distanceTo(p);
        el.style.setProperty('--zoom', String(hall ? clamp(6 / distance, 0.83, 1.26) : 1));
      }
    });
  }
  async function init() {
    cam.position.copy(spawn);
    pitch = hall ? 0 : -0.02;
    if (hall) {
      const [image, data] = await Promise.all([
        new T.TextureLoader().loadAsync('./museum/rotunda.png'),
        fetch('./museum/relief.bin', { signal: abort.signal }).then(async (r) => {
          if (!r.ok) throw Error('Missing relief');
          return new Uint8Array(await r.arrayBuffer());
        }),
      ]);
      if (stopped) {
        image.dispose();
        return;
      }
      image.colorSpace = T.SRGBColorSpace;
      image.anisotropy = 4;
      const built = buildHall(scene, image, data);
      tags = built.tags;
      tick = built.tick;
      scene.traverse((n) => {
        if (n.userData.index != null) targets.push(n);
      });
    } else {
      if (!reduced) {
        cam.position.z += 1.25;
        cam.position.y += 0.3;
        glide(spawn, new T.Vector3(0, spawn.y - 0.11, 0), 950);
      }
      const built = buildWorld(scene, wing, invalidate);
      stands = built.stands;
      tick = built.tick;
      bounds = limits(stands);
      stands.forEach((p, i) => {
        const m = artifact(wing * 3 + i, invalidate);
        m.scale.multiplyScalar(1.25);
        m.position.add(p);
        m.updateMatrixWorld(true);
        const b = new T.Box3().setFromObject(m);
        m.position.y += p.y - b.min.y + 0.012;
        m.userData.index = i;
        scene.add(m);
        targets.push(m);
        tags.push(p.clone().add(new T.Vector3(0, -0.24, 0.73)));
      });
    }
    draw(performance.now());
    events.ready({
      home,
      visit,
      guide,
      stride: (x, z) => {
        interrupt();
        moveX = x;
        moveZ = z;
      },
      stop: resetInput,
    });
  }
  init().catch((e) => {
    if (!stopped) {
      console.error(e);
      events.lost();
    }
  });
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    abort.abort();
    dispose(scene);
    renderer.dispose();
    canvas.remove();
  };
}
