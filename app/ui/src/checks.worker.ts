import { assess, type Draft } from '@casefit/studio';
self.onmessage = ({ data }: MessageEvent<Draft>) => {
  try {
    self.postMessage(assess(data));
  } catch {
    self.postMessage(null);
  }
};
