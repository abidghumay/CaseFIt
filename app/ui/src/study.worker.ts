import { runGalleryStudy } from '@casefit/physics';

self.onmessage = ({ data }: MessageEvent<boolean>) => {
  try {
    const rows = runGalleryStudy(data, (done, total) => self.postMessage({ done, total }));
    self.postMessage({ rows });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Study failed' });
  }
};
