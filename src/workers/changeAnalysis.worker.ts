/**
 * Web Worker for CPU-intensive categorical raster alignment, nearest-neighbor
 * resampling, geodetic pixel-area computation, transition matrix calculation,
 * and persistence/loss/gain/transition raster generation without blocking the UI.
 */

import {
  computeChangeAnalysisGrid,
  type ChangeWorkerRequest,
  type ChangeWorkerResponse,
} from '../utils/changeAnalysisCore';

export type { ChangeWorkerRequest, ChangeWorkerResponse };

self.onmessage = (event: MessageEvent<ChangeWorkerRequest>) => {
  const result = computeChangeAnalysisGrid(event.data);

  if ('error' in result) {
    self.postMessage(result);
    return;
  }

  self.postMessage(result, {
    transfer: [
      result.alignedT1.buffer,
      result.alignedT2.buffer,
      result.persistenceRaster.buffer,
      result.transitionRaster.buffer,
    ],
  });
};
