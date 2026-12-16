import {
  LANDSCAPE_LIMITS,
  PATCH_SIZE_BINS_SPEC,
} from '../config/landscapeMetrics';
import type { SnapshotClassDef } from '../types/analysis';
import type {
  ConnectivityRule,
  EdgeDistanceMeters,
  LandscapeClassComposition,
  LandscapeMetricsSummary,
  PatchRecord,
  PatchSizeDistributionBin,
} from '../types/landscape';

const RASTER_NODATA = 65535;
const WGS84_A = 6378137.0;
const WGS84_E2 = 0.00669437999014;
const INF = 1e20;

export interface LandscapeWorkerRequest {
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  values: Uint16Array;
  classes: SnapshotClassDef[];
  habitatCodes: number[];
  connectivity: ConnectivityRule;
  edgeDistanceM: EdgeDistanceMeters;
  connectanceThresholdM: number;
}

export interface LandscapeWorkerProgress {
  type: 'progress';
  stage: string;
}

export interface LandscapeWorkerSuccess {
  type: 'result';
  gridWidth: number;
  gridHeight: number;
  originalWidth: number;
  originalHeight: number;
  wasDownsampled: boolean;
  cellWidthM: number;
  cellHeightM: number;
  metrics: LandscapeMetricsSummary;
  patches: PatchRecord[];
  sizeDistribution: PatchSizeDistributionBin[];
  landscapeClasses: LandscapeClassComposition[];
  habitatZoneGrid: Uint8Array;
  patchIdGrid: Int32Array;
  patchEnnLookupM: Float32Array;
  warnings: string[];
  elapsedMs: number;
}

export interface LandscapeWorkerError {
  type: 'error';
  error: string;
}

export type LandscapeWorkerMessage =
  | LandscapeWorkerProgress
  | LandscapeWorkerSuccess
  | LandscapeWorkerError;

function computeRowMetricDimensions(
  bbox: [number, number, number, number],
  width: number,
  height: number
): {
  rowDxM: Float64Array;
  rowDyM: Float64Array;
  rowAreaM2: Float64Array;
  centerDxM: number;
  centerDyM: number;
} {
  const [west, south, east, north] = bbox;
  const dLngRad = (((east - west) / width) * Math.PI) / 180;
  const dLatRad = (((north - south) / height) * Math.PI) / 180;
  const stepLatDeg = (north - south) / height;

  const rowDxM = new Float64Array(height);
  const rowDyM = new Float64Array(height);
  const rowAreaM2 = new Float64Array(height);

  for (let r = 0; r < height; r++) {
    const latDeg = north - (r + 0.5) * stepLatDeg;
    const phi = (latDeg * Math.PI) / 180;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const denom = 1 - WGS84_E2 * sinP * sinP;
    const sqrtDenom = Math.sqrt(denom);
    const N = WGS84_A / sqrtDenom;
    const M = (WGS84_A * (1 - WGS84_E2)) / (denom * sqrtDenom);

    const dx = Math.max(0.01, N * cosP * dLngRad);
    const dy = Math.max(0.01, M * dLatRad);
    rowDxM[r] = dx;
    rowDyM[r] = dy;
    rowAreaM2[r] = dx * dy;
  }

  const midRow = Math.min(height - 1, Math.floor(height / 2));
  return {
    rowDxM,
    rowDyM,
    rowAreaM2,
    centerDxM: rowDxM[midRow],
    centerDyM: rowDyM[midRow],
  };
}

/**
 * 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, 2012)
 * with anisotropic spacing `scaleSq = spacing^2`. Runs in O(n).
 */
function edt1D(
  f: Float64Array,
  n: number,
  scaleSq: number,
  out: Float64Array,
  v: Int32Array,
  z: Float64Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;

  for (let q = 1; q < n; q++) {
    const fq = f[q];
    if (fq >= INF * 0.5) continue;
    let s = 0;
    while (k >= 0) {
      const vk = v[k];
      const fvk = f[vk];
      if (fvk >= INF * 0.5) {
        k--;
        continue;
      }
      s =
        (fq + scaleSq * q * q - (fvk + scaleSq * vk * vk)) /
        (2 * scaleSq * (q - vk));
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = k === 0 ? -INF : s;
    z[k + 1] = INF;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const vk = v[k];
    const fvk = f[vk];
    if (fvk >= INF * 0.5) {
      out[q] = INF;
    } else {
      const diff = q - vk;
      out[q] = scaleSq * diff * diff + fvk;
    }
  }
}

/**
 * Exact 2D anisotropic squared Euclidean Distance Transform in meters^2
 * from all cells where `isFeature(idx)` is true (non-habitat matrix cells).
 */
function computeAnisotropicEdtSqM(
  width: number,
  height: number,
  dxM: number,
  dyM: number,
  zoneGrid: Uint8Array
): Float64Array {
  const total = width * height;
  const g = new Float64Array(total);
  const dSq = new Float64Array(total);

  const maxDim = Math.max(width, height);
  const fBuf = new Float64Array(maxDim);
  const outBuf = new Float64Array(maxDim);
  const vBuf = new Int32Array(maxDim);
  const zBuf = new Float64Array(maxDim + 1);

  const dxSq = dxM * dxM;
  const dySq = dyM * dyM;

  // Pass 1: Along rows (horizontal distance in meters^2)
  for (let r = 0; r < height; r++) {
    const off = r * width;
    for (let c = 0; c < width; c++) {
      // Feature = valid non-habitat matrix cell (code 1)
      fBuf[c] = zoneGrid[off + c] === 1 ? 0 : INF;
    }
    edt1D(fBuf, width, dxSq, outBuf, vBuf, zBuf);
    for (let c = 0; c < width; c++) {
      g[off + c] = outBuf[c];
    }
  }

  // Pass 2: Along columns (vertical distance in meters^2)
  for (let c = 0; c < width; c++) {
    for (let r = 0; r < height; r++) {
      fBuf[r] = g[r * width + c];
    }
    edt1D(fBuf, height, dySq, outBuf, vBuf, zBuf);
    for (let r = 0; r < height; r++) {
      dSq[r * width + c] = outBuf[r];
    }
  }

  return dSq;
}

function bboxMinDistSq(
  aMinX: number,
  aMinY: number,
  aMaxX: number,
  aMaxY: number,
  bMinX: number,
  bMinY: number,
  bMaxX: number,
  bMaxY: number
): number {
  let dx = 0;
  if (aMaxX < bMinX) dx = bMinX - aMaxX;
  else if (bMaxX < aMinX) dx = aMinX - bMaxX;

  let dy = 0;
  if (aMaxY < bMinY) dy = bMinY - aMaxY;
  else if (bMaxY < aMinY) dy = aMinY - bMaxY;

  return dx * dx + dy * dy;
}

function computeMedian(sortedAsc: number[]): number {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1
    ? sortedAsc[mid]
    : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

function computeStdDev(values: number[], mean: number): number {
  if (values.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / values.length);
}

self.onmessage = (ev: MessageEvent<LandscapeWorkerRequest>) => {
  const t0 = performance.now();
  try {
    const {
      width: origW,
      height: origH,
      bbox,
      values: origValues,
      classes,
      habitatCodes,
      connectivity,
      edgeDistanceM,
      connectanceThresholdM,
    } = ev.data;

    if (origW <= 0 || origH <= 0 || origValues.length < origW * origH) {
      throw new Error('Cuadrícula ráster inválida para el análisis de paisaje.');
    }

    if (!habitatCodes || habitatCodes.length === 0) {
      throw new Error(
        'Seleccione al menos una categoría de cobertura para definir el hábitat focal.'
      );
    }

    const warnings: string[] = [];

    // Step 1: Processing guardrail — nearest-neighbor downsample if raster exceeds safe working cap
    let w = origW;
    let h = origH;
    let values = origValues;
    let wasDownsampled = false;

    const scaleByDim = Math.min(
      1,
      LANDSCAPE_LIMITS.maxWorkingDimension / Math.max(origW, origH)
    );
    const scaleByCells = Math.min(
      1,
      Math.sqrt(LANDSCAPE_LIMITS.maxWorkingCells / (origW * origH))
    );
    const scale = Math.min(scaleByDim, scaleByCells);

    if (scale < 0.999) {
      w = Math.max(2, Math.round(origW * scale));
      h = Math.max(2, Math.round(origH * scale));
      const resampled = new Uint16Array(w * h);
      for (let r = 0; r < h; r++) {
        const sr = Math.min(origH - 1, Math.floor(((r + 0.5) * origH) / h));
        const srcRow = sr * origW;
        const dstRow = r * w;
        for (let c = 0; c < w; c++) {
          const sc = Math.min(origW - 1, Math.floor(((c + 0.5) * origW) / w));
          resampled[dstRow + c] = origValues[srcRow + sc];
        }
      }
      values = resampled;
      wasDownsampled = true;
    }

    self.postMessage({
      type: 'progress',
      stage: 'Calculando geometría métrica WGS84 y diversidad del paisaje…',
    } satisfies LandscapeWorkerProgress);

    const { rowDxM, rowDyM, rowAreaM2, centerDxM, centerDyM } =
      computeRowMetricDimensions(bbox, w, h);

    if (wasDownsampled) {
      warnings.push(
        `Límite de procesamiento aplicado: la cuadrícula original (${origW}×${origH} px) se remuestreó por vecino más cercano a ${w}×${h} px (celda métrica ~${centerDxM.toFixed(1)}×${centerDyM.toFixed(1)} m) para preservar la fluidez del navegador.`
      );
    }

    const minCellM = Math.min(centerDxM, centerDyM);
    const maxCellM = Math.max(centerDxM, centerDyM);
    if (edgeDistanceM < maxCellM) {
      warnings.push(
        `La distancia de efecto de borde seleccionada (${edgeDistanceM} m) es menor que el tamaño efectivo de celda (${centerDxM.toFixed(1)}×${centerDyM.toFixed(1)} m). Se aplica el mínimo resoluble de 1 celda en la frontera hábitat–matriz; para analizar bordes finos (${edgeDistanceM} m), delimite un área de estudio menor.`
      );
    }

    const habitatSet = new Set(habitatCodes);
    const totalCells = w * h;

    // Step 2: Classify cells + Landscape Diversity (SHDI / SIDI over all valid classes)
    // habitatZoneGrid: 0 = NoData, 1 = Valid non-habitat matrix, 2 = Habitat edge, 3 = Habitat core
    const habitatZoneGrid = new Uint8Array(totalCells);
    const classAreaM2 = new Map<number, number>();
    let validLandscapeM2 = 0;
    let validCellCount = 0;
    let habitatCellCount = 0;
    let matrixCellCount = 0;

    for (let r = 0; r < h; r++) {
      const pxArea = rowAreaM2[r];
      const off = r * w;
      for (let c = 0; c < w; c++) {
        const code = values[off + c];
        if (code === RASTER_NODATA) continue;
        validCellCount++;
        validLandscapeM2 += pxArea;
        classAreaM2.set(code, (classAreaM2.get(code) ?? 0) + pxArea);
        if (habitatSet.has(code)) {
          habitatZoneGrid[off + c] = 3; // provisional habitat (refined into edge=2 / core=3 after EDT)
          habitatCellCount++;
        } else {
          habitatZoneGrid[off + c] = 1; // valid non-habitat matrix
          matrixCellCount++;
        }
      }
    }

    if (validCellCount === 0 || validLandscapeM2 <= 0) {
      throw new Error(
        'La capa seleccionada no contiene píxeles válidos dentro del área de estudio.'
      );
    }

    const classLookup = new Map(classes.map((c) => [c.code, c]));
    const landscapeClasses: LandscapeClassComposition[] = Array.from(
      classAreaM2.entries()
    )
      .map(([code, areaM2]) => {
        const meta = classLookup.get(code);
        return {
          code,
          nameEs: meta?.nameEs ?? `Clase ${code}`,
          color: meta?.color ?? '#6C7D72',
          areaHa: areaM2 / 10_000,
          proportion: areaM2 / validLandscapeM2,
          isHabitat: habitatSet.has(code),
        };
      })
      .sort((a, b) => b.areaHa - a.areaHa);

    const mClasses = landscapeClasses.length;
    let shannonDiversity = 0;
    let sumP2 = 0;
    for (const cls of landscapeClasses) {
      const p = cls.proportion;
      if (p > 0) {
        shannonDiversity -= p * Math.log(p);
        sumP2 += p * p;
      }
    }
    const simpsonDiversity = Math.max(0, 1 - sumP2);
    const shannonEvenness =
      mClasses > 1 ? shannonDiversity / Math.log(mClasses) : 0;
    const simpsonEvenness =
      mClasses > 1 ? simpsonDiversity / (1 - 1 / mClasses) : 0;

    const validLandscapeAreaHa = validLandscapeM2 / 10_000;
    const validLandscapeAreaSqKm = validLandscapeM2 / 1_000_000;

    // Step 3: Exact 2D Anisotropic Euclidean Distance Transform for Edge vs Core
    self.postMessage({
      type: 'progress',
      stage: `Calculando distancia euclidiana de efecto de borde (${edgeDistanceM} m)…`,
    } satisfies LandscapeWorkerProgress);

    const effectiveEdgeThresholdM = Math.max(edgeDistanceM, minCellM * 1.001);
    const effectiveEdgeThresholdSq =
      effectiveEdgeThresholdM * effectiveEdgeThresholdM;

    if (habitatCellCount > 0 && matrixCellCount > 0) {
      const distSqM = computeAnisotropicEdtSqM(
        w,
        h,
        centerDxM,
        centerDyM,
        habitatZoneGrid
      );
      for (let i = 0; i < totalCells; i++) {
        if (habitatZoneGrid[i] === 3) {
          if (distSqM[i] <= effectiveEdgeThresholdSq) {
            habitatZoneGrid[i] = 2; // Edge zone
          }
        }
      }
    }

    // Step 4: Connected Components Labeling (4-neighbor or 8-neighbor BFS)
    self.postMessage({
      type: 'progress',
      stage: `Identificando parches (${connectivity} vecinos)…`,
    } satisfies LandscapeWorkerProgress);

    const rawPatchId = new Int32Array(totalCells);
    const bfsQueue = new Int32Array(Math.max(1, habitatCellCount));

    const dr4 = [-1, 1, 0, 0];
    const dc4 = [0, 0, -1, 1];
    const dr8 = [-1, -1, -1, 0, 0, 1, 1, 1];
    const dc8 = [-1, 0, 1, -1, 1, -1, 0, 1];
    const drs = connectivity === 8 ? dr8 : dr4;
    const dcs = connectivity === 8 ? dc8 : dc4;
    const neighborCount = drs.length;

    const [west, south, east, north] = bbox;
    const stepLng = (east - west) / w;
    const stepLat = (north - south) / h;

    interface RawPatchAccum {
      rawId: number;
      cellCount: number;
      areaSqM: number;
      coreAreaSqM: number;
      edgeAreaSqM: number;
      perimeterM: number;
      /** Perimeter in cell-edge units (all 4-sides facing non-habitat or outer boundary) for Schumaker COHESION */
      cohesionPerimCells: number;
      sumLat: number;
      sumLng: number;
      minX: number;
      minY: number;
      maxX: number;
      maxY: number;
      /** Packed boundary coordinates in metric space [x0, y0, x1, y1, ...] */
      boundaryXY: number[];
    }

    const rawPatches: RawPatchAccum[] = [];
    let currentRawId = 0;

    for (let startR = 0; startR < h; startR++) {
      const startRowOff = startR * w;
      for (let startC = 0; startC < w; startC++) {
        const startIdx = startRowOff + startC;
        const zVal = habitatZoneGrid[startIdx];
        if ((zVal !== 2 && zVal !== 3) || rawPatchId[startIdx] !== 0) continue;

        currentRawId++;
        let head = 0;
        let tail = 0;
        bfsQueue[tail++] = startIdx;
        rawPatchId[startIdx] = currentRawId;

        let cellCount = 0;
        let areaSqM = 0;
        let coreAreaSqM = 0;
        let edgeAreaSqM = 0;
        let perimeterM = 0;
        let cohesionPerimCells = 0;
        let sumLat = 0;
        let sumLng = 0;
        let minX = INF;
        let minY = INF;
        let maxX = -INF;
        let maxY = -INF;
        const boundaryXY: number[] = [];

        while (head < tail) {
          const idx = bfsQueue[head++];
          const r = Math.floor(idx / w);
          const c = idx - r * w;
          const pxArea = rowAreaM2[r];
          const pxDx = rowDxM[r];
          const pxDy = rowDyM[r];

          cellCount++;
          areaSqM += pxArea;
          if (habitatZoneGrid[idx] === 3) {
            coreAreaSqM += pxArea;
          } else {
            edgeAreaSqM += pxArea;
          }

          sumLat += north - (r + 0.5) * stepLat;
          sumLng += west + (c + 0.5) * stepLng;

          const xM = (c + 0.5) * centerDxM;
          const yM = (r + 0.5) * centerDyM;
          if (xM < minX) minX = xM;
          if (xM > maxX) maxX = xM;
          if (yM < minY) minY = yM;
          if (yM > maxY) maxY = yM;

          // True habitat-matrix perimeter (4 cardinal edges) + boundary pixel detection
          let isBoundaryCell = false;

          // North edge
          if (r === 0) {
            cohesionPerimCells++;
            isBoundaryCell = true;
          } else {
            const nz = habitatZoneGrid[idx - w];
            if (nz === 1) {
              perimeterM += pxDx;
              cohesionPerimCells++;
              isBoundaryCell = true;
            } else if (nz === 0) {
              cohesionPerimCells++;
              isBoundaryCell = true;
            }
          }

          // South edge
          if (r === h - 1) {
            cohesionPerimCells++;
            isBoundaryCell = true;
          } else {
            const sz = habitatZoneGrid[idx + w];
            if (sz === 1) {
              perimeterM += pxDx;
              cohesionPerimCells++;
              isBoundaryCell = true;
            } else if (sz === 0) {
              cohesionPerimCells++;
              isBoundaryCell = true;
            }
          }

          // West edge
          if (c === 0) {
            cohesionPerimCells++;
            isBoundaryCell = true;
          } else {
            const wz = habitatZoneGrid[idx - 1];
            if (wz === 1) {
              perimeterM += pxDy;
              cohesionPerimCells++;
              isBoundaryCell = true;
            } else if (wz === 0) {
              cohesionPerimCells++;
              isBoundaryCell = true;
            }
          }

          // East edge
          if (c === w - 1) {
            cohesionPerimCells++;
            isBoundaryCell = true;
          } else {
            const ez = habitatZoneGrid[idx + 1];
            if (ez === 1) {
              perimeterM += pxDy;
              cohesionPerimCells++;
              isBoundaryCell = true;
            } else if (ez === 0) {
              cohesionPerimCells++;
              isBoundaryCell = true;
            }
          }

          if (isBoundaryCell) {
            boundaryXY.push(xM, yM);
          }

          // Explore 4 or 8 neighbors
          for (let nIdx = 0; nIdx < neighborCount; nIdx++) {
            const nr = r + drs[nIdx];
            const nc = c + dcs[nIdx];
            if (nr < 0 || nr >= h || nc < 0 || nc >= w) continue;
            const nFlat = nr * w + nc;
            if (rawPatchId[nFlat] !== 0) continue;
            const nz = habitatZoneGrid[nFlat];
            if (nz === 2 || nz === 3) {
              rawPatchId[nFlat] = currentRawId;
              bfsQueue[tail++] = nFlat;
            }
          }
        }

        rawPatches.push({
          rawId: currentRawId,
          cellCount,
          areaSqM,
          coreAreaSqM,
          edgeAreaSqM,
          perimeterM,
          cohesionPerimCells,
          sumLat,
          sumLng,
          minX,
          minY,
          maxX,
          maxY,
          boundaryXY,
        });
      }
    }

    // Sort patches descending by area so Patch #1 is always the Largest Patch
    rawPatches.sort((a, b) => b.areaSqM - a.areaSqM);
    const patchCount = rawPatches.length;

    const rawToSortedId = new Int32Array(patchCount + 1);
    for (let i = 0; i < patchCount; i++) {
      rawToSortedId[rawPatches[i].rawId] = i + 1;
    }

    const patchIdGrid = new Int32Array(totalCells);
    for (let i = 0; i < totalCells; i++) {
      const rid = rawPatchId[i];
      if (rid > 0) {
        patchIdGrid[i] = rawToSortedId[rid];
      }
    }

    // Step 5: Euclidean Nearest-Neighbor (ENN) & Structural Connectance (CONNECT)
    self.postMessage({
      type: 'progress',
      stage: `Calculando aislamiento espacial (ENN) y conectividad estructural (${patchCount} parches)…`,
    } satisfies LandscapeWorkerProgress);

    const patchEnnLookupM = new Float32Array(patchCount + 1);
    patchEnnLookupM.fill(Number.NaN);

    let ennComputedExact = true;
    const ennValues: number[] = [];
    let connectedPairCount = 0;
    let totalPairCount = 0;

    if (patchCount > 1) {
      const ennLimit = Math.min(patchCount, LANDSCAPE_LIMITS.maxExactEnnPatches);
      if (patchCount > LANDSCAPE_LIMITS.maxExactEnnPatches) {
        ennComputedExact = false;
        warnings.push(
          `Se detectaron ${patchCount.toLocaleString('es-MX')} parches; la distancia al vecino más cercano (ENN) se calculó de forma exacta para los ${ennLimit.toLocaleString('es-MX')} parches mayores para evitar bloqueo de memoria.`
        );
      }

      // Prepare stride-capped boundary arrays so huge patches remain super fast
      const sampledBounds: Float32Array[] = new Array(ennLimit);
      for (let i = 0; i < ennLimit; i++) {
        const b = rawPatches[i].boundaryXY;
        const pts = b.length / 2;
        const step = Math.max(1, Math.floor(pts / 180));
        const kept = Math.ceil(pts / step);
        const arr = new Float32Array(kept * 2);
        let ptr = 0;
        for (let p = 0; p < pts; p += step) {
          arr[ptr++] = b[p * 2];
          arr[ptr++] = b[p * 2 + 1];
        }
        sampledBounds[i] = arr;
      }

      const threshSq = connectanceThresholdM * connectanceThresholdM;
      const connectLimit = Math.min(
        ennLimit,
        LANDSCAPE_LIMITS.maxConnectancePatches
      );
      totalPairCount = (connectLimit * (connectLimit - 1)) / 2;

      for (let i = 0; i < ennLimit; i++) {
        const pi = rawPatches[i];
        const bi = sampledBounds[i];
        let bestSq = INF;

        // First pass: estimate upper bound from centroid/bbox to aggressively prune
        for (let j = 0; j < ennLimit; j++) {
          if (i === j) continue;
          const pj = rawPatches[j];
          const lbSq = bboxMinDistSq(
            pi.minX,
            pi.minY,
            pi.maxX,
            pi.maxY,
            pj.minX,
            pj.minY,
            pj.maxX,
            pj.maxY
          );

          const needConnectCheck =
            i < connectLimit && j > i && j < connectLimit && lbSq <= threshSq;

          if (lbSq >= bestSq && !needConnectCheck) continue;

          const bj = sampledBounds[j];
          let pairMinSq = INF;
          for (let a = 0; a < bi.length; a += 2) {
            const ax = bi[a];
            const ay = bi[a + 1];
            for (let b = 0; b < bj.length; b += 2) {
              const dx = ax - bj[b];
              const dy = ay - bj[b + 1];
              const dSq = dx * dx + dy * dy;
              if (dSq < pairMinSq) {
                pairMinSq = dSq;
              }
            }
          }

          if (pairMinSq < bestSq) {
            bestSq = pairMinSq;
          }
          if (needConnectCheck && pairMinSq <= threshSq) {
            connectedPairCount++;
          }
        }

        if (bestSq < INF * 0.5) {
          const distM = Math.sqrt(bestSq);
          patchEnnLookupM[i + 1] = distM;
          ennValues.push(distM);
        }
      }
    }

    // Step 6: Aggregate all 14 landscape metrics
    let totalHabitatM2 = 0;
    let totalCoreM2 = 0;
    let totalEdgeZoneM2 = 0;
    let totalPerimeterM = 0;
    let patchesWithCoreCount = 0;
    let sumAreaSqHa2 = 0;
    let sumPerimCells = 0;
    let sumPerimSqrtCells = 0;

    const patchAreasHa: number[] = [];
    const patches: PatchRecord[] = new Array(patchCount);

    for (let i = 0; i < patchCount; i++) {
      const rp = rawPatches[i];
      const id = i + 1;
      const areaHa = rp.areaSqM / 10_000;
      const coreAreaHa = rp.coreAreaSqM / 10_000;
      const edgeAreaHa = rp.edgeAreaSqM / 10_000;
      const ennVal = Number.isFinite(patchEnnLookupM[id])
        ? patchEnnLookupM[id]
        : null;

      totalHabitatM2 += rp.areaSqM;
      totalCoreM2 += rp.coreAreaSqM;
      totalEdgeZoneM2 += rp.edgeAreaSqM;
      totalPerimeterM += rp.perimeterM;
      if (coreAreaHa > 0) patchesWithCoreCount++;
      sumAreaSqHa2 += areaHa * areaHa;
      sumPerimCells += rp.cohesionPerimCells;
      sumPerimSqrtCells += rp.cohesionPerimCells * Math.sqrt(rp.cellCount);
      patchAreasHa.push(areaHa);

      patches[i] = {
        id,
        cellCount: rp.cellCount,
        areaSqM: rp.areaSqM,
        areaHa,
        perimeterM: rp.perimeterM,
        coreAreaHa,
        edgeAreaHa,
        ennM: ennVal,
        centroidLat: rp.sumLat / rp.cellCount,
        centroidLng: rp.sumLng / rp.cellCount,
      };
    }

    const habitatAreaHa = totalHabitatM2 / 10_000;
    const habitatAreaSqKm = totalHabitatM2 / 1_000_000;
    const plandPct = (habitatAreaHa / validLandscapeAreaHa) * 100;
    const patchDensityPer100Ha = (patchCount / validLandscapeAreaHa) * 100;
    const meanPatchAreaHa = patchCount > 0 ? habitatAreaHa / patchCount : 0;

    const sortedAreasAsc = [...patchAreasHa].sort((a, b) => a - b);
    const medianPatchAreaHa = computeMedian(sortedAreasAsc);
    const stdPatchAreaHa = computeStdDev(patchAreasHa, meanPatchAreaHa);
    const maxPatchAreaHa =
      sortedAreasAsc.length > 0
        ? sortedAreasAsc[sortedAreasAsc.length - 1]
        : 0;
    const minPatchAreaHa = sortedAreasAsc.length > 0 ? sortedAreasAsc[0] : 0;
    const largestPatchIndexPct = (maxPatchAreaHa / validLandscapeAreaHa) * 100;

    const totalPerimeterKm = totalPerimeterM / 1000;
    const meanPatchPerimeterM =
      patchCount > 0 ? totalPerimeterM / patchCount : 0;
    const edgeDensityMPerHa = totalPerimeterM / validLandscapeAreaHa;

    const totalCoreAreaHa = totalCoreM2 / 10_000;
    const totalEdgeZoneAreaHa = totalEdgeZoneM2 / 10_000;
    const corePctOfHabitat =
      habitatAreaHa > 0 ? (totalCoreAreaHa / habitatAreaHa) * 100 : 0;
    const corePctOfLandscape = (totalCoreAreaHa / validLandscapeAreaHa) * 100;
    const meanCoreAreaPerPatchHa =
      patchCount > 0 ? totalCoreAreaHa / patchCount : 0;

    // ENN summary
    let ennMeanM: number | null = null;
    let ennMedianM: number | null = null;
    let ennMinM: number | null = null;
    let ennMaxM: number | null = null;
    let ennStdM: number | null = null;
    if (ennValues.length > 0) {
      const sortedEnn = [...ennValues].sort((a, b) => a - b);
      let s = 0;
      for (let i = 0; i < sortedEnn.length; i++) s += sortedEnn[i];
      ennMeanM = s / sortedEnn.length;
      ennMedianM = computeMedian(sortedEnn);
      ennMinM = sortedEnn[0];
      ennMaxM = sortedEnn[sortedEnn.length - 1];
      ennStdM = computeStdDev(sortedEnn, ennMeanM);
    }

    // Structural connectivity: COHESION (Schumaker 1996 / FRAGSTATS), MESH (Jaeger 2000), CONNECT (%)
    let cohesionIndex = 0;
    if (
      patchCount > 0 &&
      sumPerimSqrtCells > 0 &&
      validCellCount > 1
    ) {
      const term1 = 1 - sumPerimCells / sumPerimSqrtCells;
      const term2 = 1 - 1 / Math.sqrt(validCellCount);
      cohesionIndex = Math.max(0, Math.min(100, (term1 / term2) * 100));
    }

    const effectiveMeshSizeHa = sumAreaSqHa2 / validLandscapeAreaHa;
    const structuralConnectancePct =
      totalPairCount > 0
        ? (connectedPairCount / totalPairCount) * 100
        : patchCount === 1
          ? 100
          : 0;

    // Patch Size Distribution Bins
    const sizeDistribution: PatchSizeDistributionBin[] =
      PATCH_SIZE_BINS_SPEC.map((spec) => {
        let binCount = 0;
        let binArea = 0;
        for (let i = 0; i < patchAreasHa.length; i++) {
          const a = patchAreasHa[i];
          const inLower = a >= spec.minHa;
          const inUpper = spec.maxHa === null ? true : a < spec.maxHa;
          if (inLower && inUpper) {
            binCount++;
            binArea += a;
          }
        }
        return {
          id: spec.id,
          label: spec.label,
          minHa: spec.minHa,
          maxHa: spec.maxHa,
          patchCount: binCount,
          totalAreaHa: binArea,
          pctOfHabitatArea: habitatAreaHa > 0 ? (binArea / habitatAreaHa) * 100 : 0,
          pctOfPatchCount: patchCount > 0 ? (binCount / patchCount) * 100 : 0,
        };
      });

    const metrics: LandscapeMetricsSummary = {
      validLandscapeAreaHa,
      validLandscapeAreaSqKm,
      habitatAreaHa,
      habitatAreaSqKm,
      plandPct,
      patchCount,
      patchDensityPer100Ha,
      meanPatchAreaHa,
      medianPatchAreaHa,
      stdPatchAreaHa,
      maxPatchAreaHa,
      minPatchAreaHa,
      largestPatchIndexPct,
      totalPerimeterM,
      totalPerimeterKm,
      meanPatchPerimeterM,
      edgeDensityMPerHa,
      edgeDistanceM,
      totalCoreAreaHa,
      totalEdgeZoneAreaHa,
      corePctOfHabitat,
      corePctOfLandscape,
      meanCoreAreaPerPatchHa,
      patchesWithCoreCount,
      ennMeanM,
      ennMedianM,
      ennMinM,
      ennMaxM,
      ennStdM,
      ennComputedExact,
      classCountPresent: mClasses,
      shannonDiversity,
      shannonEvenness,
      simpsonDiversity,
      simpsonEvenness,
      cohesionIndex,
      effectiveMeshSizeHa,
      connectanceThresholdM,
      structuralConnectancePct,
    };

    const elapsedMs = Math.round(performance.now() - t0);

    const response: LandscapeWorkerSuccess = {
      type: 'result',
      gridWidth: w,
      gridHeight: h,
      originalWidth: origW,
      originalHeight: origH,
      wasDownsampled,
      cellWidthM: centerDxM,
      cellHeightM: centerDyM,
      metrics,
      patches,
      sizeDistribution,
      landscapeClasses,
      habitatZoneGrid,
      patchIdGrid,
      patchEnnLookupM,
      warnings,
      elapsedMs,
    };

    self.postMessage(response, {
      transfer: [
        habitatZoneGrid.buffer,
        patchIdGrid.buffer,
        patchEnnLookupM.buffer,
      ],
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      error:
        err instanceof Error
          ? err.message
          : 'Error inesperado en el Web Worker de ecología del paisaje.',
    } satisfies LandscapeWorkerError);
  }
};
