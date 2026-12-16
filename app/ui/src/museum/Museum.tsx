import { useState, useRef, useEffect, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Footprints,
  Hand,
  Headphones,
  Map,
  Plus,
  RotateCcw,
  Volume2,
  X,
  Move,
  Sun,
  Maximize2,
  Minimize2,
  BookOpen,
} from 'lucide-react';
import { hosted } from '../client.js';
import { places, objects } from './catalog.js';
import { mount, type WalkControls } from './scene.js';
import { ambience } from './audio.js';
import { Thumbnail, Inspect } from './Inspect.js';
import './museum.css';

type Props = {
  desk: () => void;
  chosen: number[];
  choose: (ids: number[]) => void;
  open: (ids: number[]) => void;
  canEdit: boolean;
};
type Panel = 'tray' | 'help' | 'history' | number | null;
function Reference({ place }: { place: (typeof places)[number] }) {
  const [error, fail] = useState(false);
  return (
    <>
      <a
        href={place.link}
        rel="noreferrer"
        target="_blank"
        onClick={async (e) => {
          if (!hosted) return;
          e.preventDefault();
          try {
            const { router } = await import('@forge/bridge');
            await router.open(place.link);
          } catch {
            fail(true);
          }
        }}
      >
        {place.ref}
      </a>
      {error && (
        <span role="alert"> Link unavailable. Copy the link address to open it in your browser.</span>
      )}
    </>
  );
}
function Modal({ children, close, title }: { children: ReactNode; close: () => void; title: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="mh-modal"
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="mh-sheet">
        {children}
        <button className="mh-x" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
    </dialog>
  );
}
export function Museum({ chosen, choose, open, canEdit, desk }: Props) {
  const [wing, setWing] = useState(-1),
    [ready, loaded] = useState(false),
    [flat, fallback] = useState(false);
  const [panel, setPanel] = useState<Panel>(null),
    [focus, guide] = useState(-1),
    [sound, toggleSound] = useState(false),
    [error, fail] = useState('');
  const [big, fullscreen] = useState(false);
  const stage = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null),
    ctrl = useRef<WalkControls | null>(null),
    audio = useRef<ReturnType<typeof ambience> | null>(null);
  const paused = useRef(false);
  paused.current = panel !== null;
  const home = wing < 0,
    place = places[wing],
    picked = typeof panel === 'number' ? objects[panel] : null;
  const ids = [0, 1, 2],
    label = (i: number) => (home ? places[i]!.name : objects[wing * 3 + i]!.title);
  function show(p: Panel) {
    ctrl.current?.stop();
    fail('');
    setPanel(p);
  }
  function change(next: number) {
    guide(-1);
    loaded(false);
    setWing(next);
    show(null);
    audio.current?.play(next);
  }
  function visit(i: number) {
    if (home) change(i);
    else show(3 * wing + i);
  }
  function select(i: number) {
    if (flat) visit(i);
    else ctrl.current?.visit(i);
  }
  function tour(i: number) {
    const j = (i + 3) % 3;
    guide(j);
    ctrl.current?.guide(j);
  }
  function reset() {
    guide(-1);
    ctrl.current?.home();
  }
  function openPlan(ids: number[]) {
    try {
      open(ids);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Unable to prepare the draft.');
    }
  }
  function switchSound() {
    if (audio.current) {
      audio.current.stop();
      audio.current = null;
      toggleSound(false);
    } else
      try {
        audio.current = ambience();
        audio.current.play(wing);
        toggleSound(true);
      } catch {
        fail('Audio is unavailable in this browser.');
      }
  }
  useEffect(() => () => audio.current?.stop(), []);
  useEffect(() => {
    const update = () => fullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  useEffect(() => {
    if (flat) return;
    const div = stage.current!,
      labels = Array.from(div.parentElement!.querySelectorAll<HTMLElement>('.mh-marker'));
    let destroy: (() => void) | undefined;
    const lost = () => {
      fallback(true);
      guide(-1);
    };
    try {
      destroy = mount(div, wing, labels, {
        ready: (api) => {
          ctrl.current = api;
          loaded(true);
        },
        lost,
        choose: visit,
        paused: () => paused.current,
        cancelGuide: () => guide(-1),
      });
    } catch {
      lost();
    }
    return () => {
      ctrl.current = null;
      destroy?.();
    };
  }, [wing, flat]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (paused.current || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Escape') {
        if (focus !== -1) reset();
        else if (!home) change(-1);
      }
      if (e.key === '?' || e.key === 'h') show('help');
      if (['1', '2', '3'].includes(e.key)) select(+e.key - 1);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  const toggle = (id: number) =>
    choose(chosen.includes(id) ? chosen.filter((n) => n !== id) : [...chosen, id]);
  const joystick = (el: HTMLButtonElement, x: number, y: number) => {
    const r = el.getBoundingClientRect(),
      dx = x - r.left - r.width / 2,
      dz = y - r.top - r.height / 2;
    const mag = Math.hypot(dx, dz);
    const len = Math.max(mag, 28);
    el.style.setProperty('--dx', (dx / len) * 24 + 'px');
    el.style.setProperty('--dz', (dz / len) * 24 + 'px');
    ctrl.current?.stride(mag < 6 ? 0 : dx / len, mag < 6 ? 0 : dz / len);
  };
  return (
    <main
      className={'museum ' + (home ? 'mh-home ' : '') + (flat ? 'mh-flat ' : '') + (ready ? 'is-ready' : '')}
      ref={root}
      aria-label="The Torchlit Hall"
    >
      <div className="mh-world">
        {!flat ? (
          <>
            <div className="mh-stage" ref={stage} />
            {!ready && (
              <div className="mh-loader" role="status">
                <Sun />
                Entering {place?.site ?? 'the Torchlit Hall'}…
              </div>
            )}
            {ids.map((i) => (
              <button
                key={i}
                className={'mh-marker ' + (i === focus ? 'focused' : '')}
                aria-label={(home ? 'Enter ' : 'Examine ') + label(i)}
                onClick={() => select(i)}
              >
                {home ? (
                  <>
                    <span className="mh-gild">
                      <Sun />
                    </span>
                    <span className="mh-name">{label(i)}</span>
                    <span className="mh-loc">{places[i]!.site}</span>
                  </>
                ) : (
                  <>
                    <span className="mh-pin">{chosen.includes(wing * 3 + i) ? <Check /> : <Plus />}</span>
                    <span className="mh-caption">{label(i)}</span>
                  </>
                )}
              </button>
            ))}
          </>
        ) : (
          <div className="mh-alt">
            <p>
              Illustrated view · 3D unavailable{' '}
              <button
                onClick={() => {
                  loaded(false);
                  fallback(false);
                }}
              >
                Retry 3D
              </button>
            </p>
            <div
              className="mh-fallback-art"
              style={{ backgroundImage: 'url(./museum/' + (place?.image ?? 'rotunda') + '.png)' }}
            >
              {ids.map((i) => (
                <button key={i} onClick={() => visit(i)}>
                  {label(i)}
                  <ArrowRight />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <header className="mh-header">
        {home ? (
          <button
            className="mh-brand"
            aria-label="Back to Curator’s Desk"
            title="Curator’s Desk"
            onClick={desk}
          >
            <ArrowLeft />
            CaseFit<span>The Torchlit Hall</span>
          </button>
        ) : (
          <button className="mh-return" onClick={() => change(-1)}>
            <ArrowLeft />
            Grand Hall
          </button>
        )}
        <div className="mh-actions">
          <button
            onClick={switchSound}
            aria-label={sound ? 'Mute ambience' : 'Play ambience'}
            title={sound ? 'Mute ambience' : 'Play ambience'}
            aria-pressed={sound}
          >
            {sound ? <Volume2 /> : <Headphones />}
            <span>Sound {sound ? 'on' : 'off'}</span>
          </button>
          <button onClick={() => show('tray')} aria-label={'Collection, ' + chosen.length + ' selected'}>
            <Box />
            <span>Collection</span>
            <b>{chosen.length}</b>
          </button>
          <button className="mh-open" onClick={() => openPlan([])}>
            Studio <ArrowRight />
          </button>
        </div>
      </header>
      {!home && (
        <div className="mh-scene">
          <div className="mh-kicker">
            {place!.name} &nbsp; / &nbsp; {place!.era}
          </div>
          <h1>{place!.site}</h1>
          <button className="mh-story" onClick={() => show('history')}>
            <BookOpen />
            About this site
          </button>
        </div>
      )}
      {!flat && ready && focus === -1 && (
        <div className="mh-browse">
          <button aria-label={'Focus ' + label(0)} onClick={() => tour(0)}>
            <ChevronLeft />
          </button>
          <button aria-label={'Focus ' + label(2)} onClick={() => tour(2)}>
            <ChevronRight />
          </button>
        </div>
      )}
      {!flat && (
        <div className="mh-nav">
          <div className="mh-group">
            <button title="How to explore" onClick={() => show('help')}>
              <Map />
              <span>Controls</span>
            </button>
            <button onClick={reset} title="Reset view" aria-label="Reset view">
              <RotateCcw />
            </button>
          </div>
          {focus < 0 ? (
            <div className="mh-prompt">
              <Hand />
              Touch {home ? 'a statue to enter its world' : 'an artifact to examine it'}
            </div>
          ) : (
            <div className="mh-tour">
              <button title="Previous stop" onClick={() => tour(focus - 1)}>
                <ChevronLeft />
              </button>
              <button onClick={() => select(focus)}>
                {label(focus)}
                <ArrowRight />
              </button>
              <button title="Next stop" onClick={() => tour(focus + 1)}>
                <ChevronRight />
              </button>
              <button title="End tour" onClick={reset}>
                <X />
              </button>
            </div>
          )}
          <div className="mh-group">
            {focus === -1 && (
              <button onClick={() => tour(0)} disabled={!ready} title="Guided tour">
                <Compass />
                <span>Guided tour</span>
              </button>
            )}
            {document.fullscreenEnabled && (
              <button
                className="mh-full"
                title={big ? 'Exit fullscreen' : 'Fullscreen'}
                onClick={() =>
                  void (big ? document.exitFullscreen() : root.current!.requestFullscreen()).catch(() =>
                    fail('Fullscreen unavailable'),
                  )
                }
              >
                {big ? <Minimize2 /> : <Maximize2 />}
              </button>
            )}
          </div>
        </div>
      )}
      {!flat && (
        <button
          className="mh-pad"
          aria-label="Move using touch"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            joystick(e.currentTarget, e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              joystick(e.currentTarget, e.clientX, e.clientY);
          }}
          onLostPointerCapture={(e) => {
            e.currentTarget.style.cssText = '';
            ctrl.current?.stride(0, 0);
          }}
        >
          <Move />
        </button>
      )}
      {error && !panel && (
        <p className="mh-alert" role="alert">
          {error}
        </p>
      )}
      {panel !== null && (
        <Modal
          title={
            picked?.title ??
            (panel === 'tray' ? 'Collection' : panel === 'history' ? place!.site : 'Controls')
          }
          close={() => show(null)}
        >
          {picked && (
            <div className="mh-detail">
              <Inspect index={picked.index} flat={flat} />
              <article>
                <div className="mh-kicker">
                  {picked.place.name} &nbsp; / &nbsp; {picked.material}
                </div>
                <h2>{picked.title}</h2>
                <p>{picked.text}</p>
                {!flat && <p className="mh-note">Drag to rotate · Use + and − to zoom</p>}
                <button
                  className="mh-cta"
                  onClick={() => {
                    toggle(picked.index);
                    show(null);
                  }}
                >
                  {chosen.includes(picked.index) ? (
                    <>
                      <X />
                      Remove from collection
                    </>
                  ) : (
                    <>
                      <Plus />
                      Add to collection
                    </>
                  )}
                </button>
                <p className="mh-note">
                  Illustrative reconstruction · <Reference place={picked.place} />
                </p>
              </article>
            </div>
          )}
          {panel === 'tray' && (
            <article className="mh-collection">
              <div className="mh-kicker">The Torchlit Hall &nbsp; / &nbsp; {chosen.length} of 9</div>
              <h2>Your collection</h2>
              {chosen.length ? (
                <>
                  <div className="mh-list">
                    {chosen.map((i) => (
                      <div key={i}>
                        <button onClick={() => show(i)}>
                          <Thumbnail index={i} />
                          <span>
                            {objects[i]!.title}
                            <small>{objects[i]!.place.name}</small>
                          </span>
                        </button>
                        <button title={'Remove ' + objects[i]!.title} onClick={() => toggle(i)}>
                          <X />
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="mh-note">
                    {canEdit
                      ? 'Add selected objects to your synthetic exhibition. Existing cases and objects stay in the plan.'
                      : 'Only editable synthetic plans can receive illustrative objects.'}
                  </p>
                  {error && <p role="alert">{error}</p>}
                  {canEdit && (
                    <button className="mh-cta" onClick={() => openPlan(chosen)}>
                      Design exhibition <ArrowRight />
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Step inside a statue’s world and select an artifact to start your collection. You can
                    combine objects from all three halls.
                  </p>
                  <button className="mh-cta" onClick={() => show(null)}>
                    Explore <ArrowRight />
                  </button>
                </>
              )}
            </article>
          )}
          {panel === 'history' && place && (
            <article className="mh-history">
              <div className="mh-kicker">
                {place.site} &nbsp; / &nbsp; {place.era}
              </div>
              <h2>{place.chapter}</h2>
              <p>{place.story}</p>
              <p className="mh-note">
                The setting and objects are imagined for this exhibition. Read more about the site at{' '}
                <Reference place={place} />.
              </p>
              <button className="mh-cta" onClick={() => show(null)}>
                Return to {place.site}
                <ArrowRight />
              </button>
            </article>
          )}
          {panel === 'help' && (
            <article className="mh-help">
              <div className="mh-kicker">Visitor guide</div>
              <h2>Explore the museum</h2>
              <p>
                <Footprints />
                Walk with WASD or touch a spot on the ground. On a touch screen, drag the round movement pad.
              </p>
              <p>
                <Move />
                Drag to look around. Use the arrow keys to turn or move. Press 1, 2 or 3 to select a stop.
              </p>
              <p>
                <Compass />
                Guided tour takes you to each stop. Use the center button to enter or inspect. Escape returns
                you to the hall.
              </p>
              <p>
                <Box />
                Select objects and open Collection to bring them into your synthetic exhibition. Studio opens
                the current plan directly.
              </p>
              <button className="mh-cta" onClick={() => show(null)}>
                Continue <ArrowRight />
              </button>
            </article>
          )}
        </Modal>
      )}
    </main>
  );
}
