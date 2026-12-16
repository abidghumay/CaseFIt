import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { artifact } from './artifacts.js';
import { dispose } from './scene.js';
import { objects } from './catalog.js';

export function Thumbnail({ index }: { index: number }) {
  const o = objects[index]!;
  return (
    <span
      aria-hidden
      className="mh-thumb"
      style={{
        backgroundImage: 'url(./museum/' + o.place.image + '.png)',
        backgroundPosition: (index % 3) * 50 + '% bottom',
      }}
    />
  );
}
export function Inspect({ index, flat }: { index: number; flat: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const invalidate = useRef<() => void>(() => {});
  const [failed, fail] = useState(flat);
  const view = useRef({ yaw: 0.12, tilt: 0.1, zoom: 1 });
  useEffect(() => {
    if (failed) return;
    const div = frame.current!;
    let renderer: T.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      fail(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const canvas = renderer.domElement;
    div.append(canvas);
    let frameId = 0,
      stopped = false;
    const refresh = () => {
      if (!stopped && !frameId) frameId = requestAnimationFrame(draw);
    };
    invalidate.current = refresh;
    const s = new T.Scene(),
      m = artifact(index, refresh),
      c = new T.PerspectiveCamera(36, 1, 0.01, 20);
    const light = new T.DirectionalLight(0xffddad, 2.65);
    light.position.set(2, 3, 3);
    const rim = new T.DirectionalLight(0xffbc76, 2.3);
    rim.position.set(-2, 3, -1);
    s.add(m, new T.HemisphereLight(0xfff1d8, 0xebba9e, 1.95), light, rim);
    const size = () => {
      const w = div.clientWidth,
        h = div.clientHeight;
      if (!w || !h) return;
      c.aspect = w / h;
      c.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      refresh();
    };
    const observer = new ResizeObserver(size);
    observer.observe(div);
    size();
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      view.current.yaw += e.movementX * 0.012;
      view.current.tilt += e.movementY * 0.012;
      refresh();
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      view.current.zoom = T.MathUtils.clamp(view.current.zoom * Math.exp(-e.deltaY * 0.001), 0.65, 2.8);
      refresh();
    };
    canvas.addEventListener('webglcontextlost', () => fail(true));
    function draw() {
      frameId = 0;
      const { tilt, yaw, zoom } = view.current;
      m.rotation.set(tilt, yaw, 0, 'XYZ');
      c.position.z = 2.18 / zoom / Math.min(c.aspect, 1);
      renderer.render(s, c);
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(frameId);
      observer.disconnect();
      dispose(s);
      renderer.dispose();
      canvas.remove();
    };
  }, [index, failed]);
  if (failed) return <Thumbnail index={index} />;
  return (
    <div className="mh-study">
      <div
        ref={frame}
        className="mh-orbit"
        tabIndex={0}
        role="group"
        aria-label="3D object. Drag or use arrow keys to rotate."
        onKeyDown={(e) => {
          const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (d) {
            e.preventDefault();
            view.current.yaw += d[0]! * 0.18;
            view.current.tilt += d[1]! * 0.18;
            invalidate.current();
          }
        }}
      />
      <div className="mh-lens">
        <button
          aria-label="Zoom out"
          onClick={() => {
            view.current.zoom = Math.max(0.65, view.current.zoom - 0.25);
            invalidate.current();
          }}
        >
          <Minus />
        </button>
        <button
          onClick={() => {
            view.current = { yaw: 0.12, tilt: 0.1, zoom: 1 };
            invalidate.current();
          }}
        >
          <RotateCcw />
          Reset
        </button>
        <button
          aria-label="Zoom in"
          onClick={() => {
            view.current.zoom = Math.min(2.8, view.current.zoom + 0.25);
            invalidate.current();
          }}
        >
          <Plus />
        </button>
      </div>
    </div>
  );
}
