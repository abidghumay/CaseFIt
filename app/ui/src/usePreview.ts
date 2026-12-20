/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react';
import PreviewWorker from './preview.worker.ts?worker';
import type { Job, Answers } from './preview.worker.js';

function createWorker() {
  const source = location.protocol === 'file:' && document.getElementById('preview-worker')?.textContent;
  if (!source) return new PreviewWorker();
  const url = URL.createObjectURL(new Blob([JSON.parse(source)], { type: 'text/javascript' }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Independent lifetimes keep a slider movement from cancelling the room preview.
// The worker is reused after completion, terminated on supersession or timeout.
export function usePreview<T extends Job>(job: T | null) {
  type Answer = Answers[T['kind']];
  const worker = useRef<Worker | null>(null);
  const cache = useRef(new Map<string, Answer>());
  const [response, setResponse] = useState<{ key: string; value?: Answer; error?: string }>();
  const key = job ? JSON.stringify(job) : '';
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!key) return;
    const saved = cache.current.get(key);
    if (saved) {
      setResponse({ key, value: saved });
      return;
    }
    let pending = true;
    function fail(error: string) {
      if (!pending) return;
      pending = false;
      worker.current?.terminate();
      worker.current = null;
      setResponse({ key, error });
    }
    const timeout = window.setTimeout(() => fail('Calculation timed out.'), 35000);
    const launch = window.setTimeout(() => {
      try {
        const w = (worker.current ??= createWorker());
        w.onmessage = ({ data }) => {
          if (!pending) return;
          window.clearTimeout(timeout);
          if (data.error) {
            fail(data.error);
            return;
          }
          pending = false;
          const saved = cache.current;
          if (saved.size >= 8) saved.delete(saved.keys().next().value!);
          saved.set(key, data.result);
          setResponse({ key, value: data.result });
        };
        w.onerror = () => fail('Background calculation failed.');
        w.postMessage(JSON.parse(key));
      } catch {
        fail('Background calculations unavailable.');
      }
    }, 20);
    return () => {
      window.clearTimeout(launch);
      window.clearTimeout(timeout);
      if (pending) {
        pending = false;
        worker.current?.terminate();
        worker.current = null;
      }
    };
  }, [key]);
  return response?.key === key ? response : undefined;
}
