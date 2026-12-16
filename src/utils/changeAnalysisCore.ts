/**
 * Pure scientific core for aligned categorical temporal change analysis:
 * - Strict nearest-neighbor resampling (never interpolates class codes)
 * - Geodetic spherical-zone pixel areas (never treats degrees as metric units)
 * - Explicit NoData (65535) masking and valid-intersection exclusion accounting
 * - Optional cross-product category recoding (homologation)
 * - Complete N×N transition matrix, persistence, gross loss/gain, net/total change, and annual rate
 */

export const CHANGE_NODATA = 65535;
const EARTH_RADIUS_M = 6371008.8;

const TRANSITION_COLORS: Array<{ color: string; rgb: [number, number, number] }> = [
  { color: '#C4281B', rgb: [196, 40, 27] },
  { color: '#E49635', rgb: [228, 150, 53] },
  { color: '#2D6A4F', rgb: [45, 106, 79] },
  { color: '#419BDF', rgb: [65, 155, 223] },
  { color: '#8F5A1F', rgb: [143, 90, 31] },
  { color: '#7A87C6', rgb: [122, 135, 198] },
  { color: '#D4B655', rgb: [212, 182, 85] },
  { color: '#5E3F20', rgb: [94, 63, 32] },
];

export interface ChangeWorkerClassDef {
  code: number;
  nameEs: string;
  color: string;
  rgb: [number, number, number];
}

export interface ChangeWorkerRequest {
  t1: {
    width: number;
    height: number;
    bbox: [number, number, number, number];
    values: Uint16Array;
  };
  t2: {
    width: number;
    height: number;
    bbox: [number, number, number, number];
    values: Uint16Array;
  };
  /** Optional code remap tables for cross-product homologation (rawCode -> targetCode) */
  remapT1: Record<number, number> | null;
  remapT2: Record<number, number> | null;
  commonClasses: ChangeWorkerClassDef[];
  /** Polygon rings in WGS84 [lng, lat] for AOI masking (outer rings of polygons) */
  aoiRings: Array<Array<[number, number]>> | null;
  totalAoiAreaHa: number;
  yearsElapsed: number | null;
}

export interface ChangeWorkerResponse {
  gridWidth: number;
  gridHeight: number;
  commonBbox: [number, number, number, number];
  validIntersectionAreaHa: number;
  validIntersectionAreaSqKm: number;
  excludedAreaHa: number;
  excludedAreaSqKm: number;
  excludedPctOfAoi: number;
  excludedOnlyT1InvalidHa: number;
  excludedOnlyT2InvalidHa: number;
  excludedBothInvalidHa: number;
  totalPersistenceHa: number;
  totalChangedHa: number;
  persistencePct: number;
  changedPct: number;
  classes: ChangeWorkerClassDef[];
  matrixHa: number[][];
  categoryMetrics: Array<{
    code: number;
    nameEs: string;
    color: string;
    areaT1Ha: number;
    areaT2Ha: number;
    persistenceHa: number;
    grossLossHa: number;
    grossGainHa: number;
    netChangeHa: number;
    totalChangeHa: number;
    annualRatePct: number | null;
    annualNetHaPerYear: number | null;
  }>;
  flows: Array<{
    fromCode: number;
    fromName: string;
    fromColor: string;
    toCode: number;
    toName: string;
    toColor: string;
    areaHa: number;
    areaSqKm: number;
    pctOfValidIntersection: number;
    isPersistence: boolean;
  }>;
  topTransitionLegend: Array<{
    id: number;
    fromCode: number;
    toCode: number;
    label: string;
    color: string;
    rgb: [number, number, number];
    areaHa: number;
  }>;
  alignedT1: Uint16Array;
  alignedT2: Uint16Array;
  persistenceRaster: Uint8Array;
  transitionRaster: Uint8Array;
  hasTreeLossTransition: boolean;
}

function pointInRing(
  lng: number,
  lat: number,
  ring: Array<[number, number]>
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInAnyRing(
  lng: number,
  lat: number,
  rings: Array<Array<[number, number]>>
): boolean {
  for (let i = 0; i < rings.length; i++) {
    if (pointInRing(lng, lat, rings[i])) return true;
  }
  return false;
}

export function computeGeodeticRowPixelAreasM2(
  bbox: [number, number, number, number],
  width: number,
  height: number
): Float64Array {
  const [west, south, east, north] = bbox;
  const dLonRad = (((east - west) / width) * Math.PI) / 180;
  const stepLat = (north - south) / height;
  const areas = new Float64Array(height);

  for (let r = 0; r < height; r++) {
    const latTopRad = ((north - r * stepLat) * Math.PI) / 180;
    const latBotRad = ((north - (r + 1) * stepLat) * Math.PI) / 180;
    areas[r] =
      EARTH_RADIUS_M *
      EARTH_RADIUS_M *
      Math.abs(dLonRad) *
      Math.abs(Math.sin(latTopRad) - Math.sin(latBotRad));
  }
  return areas;
}

export function computeChangeAnalysisGrid(
  request: ChangeWorkerRequest
): ChangeWorkerResponse | { error: string } {
  const {
    t1,
    t2,
    remapT1,
    remapT2,
    commonClasses,
    aoiRings,
    totalAoiAreaHa,
    yearsElapsed,
  } = request;

  // 1. Common spatial intersection extent
  const west = Math.max(t1.bbox[0], t2.bbox[0]);
  const south = Math.max(t1.bbox[1], t2.bbox[1]);
  const east = Math.min(t1.bbox[2], t2.bbox[2]);
  const north = Math.min(t1.bbox[3], t2.bbox[3]);

  if (east <= west || north <= south) {
    return {
      error:
        'Los dos periodos seleccionados no comparten extensión espacial común.',
    };
  }

  const commonBbox: [number, number, number, number] = [west, south, east, north];

  // 2. Common aligned resolution (coarser safe pixel step capped at 460 px for fast accurate processing)
  const t1ResX = (t1.bbox[2] - t1.bbox[0]) / t1.width;
  const t1ResY = (t1.bbox[3] - t1.bbox[1]) / t1.height;
  const t2ResX = (t2.bbox[2] - t2.bbox[0]) / t2.width;
  const t2ResY = (t2.bbox[3] - t2.bbox[1]) / t2.height;

  const targetStepX = Math.max(t1ResX, t2ResX);
  const targetStepY = Math.max(t1ResY, t2ResY);

  let gridWidth = Math.max(1, Math.round((east - west) / targetStepX));
  let gridHeight = Math.max(1, Math.round((north - south) / targetStepY));

  const maxDim = Math.max(gridWidth, gridHeight);
  if (maxDim > 460) {
    const scale = 460 / maxDim;
    gridWidth = Math.max(1, Math.round(gridWidth * scale));
    gridHeight = Math.max(1, Math.round(gridHeight * scale));
  }

  const totalPx = gridWidth * gridHeight;
  const alignedT1 = new Uint16Array(totalPx);
  const alignedT2 = new Uint16Array(totalPx);
  const persistenceRaster = new Uint8Array(totalPx);
  const transitionRaster = new Uint8Array(totalPx);
  alignedT1.fill(CHANGE_NODATA);
  alignedT2.fill(CHANGE_NODATA);

  const stepLng = (east - west) / gridWidth;
  const stepLat = (north - south) / gridHeight;
  const rowAreasM2 = computeGeodeticRowPixelAreasM2(
    commonBbox,
    gridWidth,
    gridHeight
  );

  // Class index lookup
  const codeToIndex = new Map<number, number>();
  commonClasses.forEach((cls, idx) => codeToIndex.set(cls.code, idx));
  const numClasses = commonClasses.length;
  const matrixM2: Float64Array[] = Array.from(
    { length: numClasses },
    () => new Float64Array(numClasses)
  );

  let validIntersectionM2 = 0;
  let onlyT1InvalidM2 = 0;
  let onlyT2InvalidM2 = 0;
  let bothInvalidM2 = 0;
  let totalPersistenceM2 = 0;
  let totalChangedM2 = 0;

  const t1SpanX = t1.bbox[2] - t1.bbox[0];
  const t1SpanY = t1.bbox[3] - t1.bbox[1];
  const t2SpanX = t2.bbox[2] - t2.bbox[0];
  const t2SpanY = t2.bbox[3] - t2.bbox[1];

  // 3. Nearest-neighbor resampling strictly for categorical rasters
  for (let r = 0; r < gridHeight; r++) {
    const lat = north - (r + 0.5) * stepLat;
    const pxArea = rowAreasM2[r];
    const rowOff = r * gridWidth;

    const r1 = Math.min(
      t1.height - 1,
      Math.max(0, Math.floor(((t1.bbox[3] - lat) / t1SpanY) * t1.height))
    );
    const r2 = Math.min(
      t2.height - 1,
      Math.max(0, Math.floor(((t2.bbox[3] - lat) / t2SpanY) * t2.height))
    );

    for (let c = 0; c < gridWidth; c++) {
      const lng = west + (c + 0.5) * stepLng;

      if (aoiRings && aoiRings.length > 0 && !pointInAnyRing(lng, lat, aoiRings)) {
        continue;
      }

      const c1 = Math.min(
        t1.width - 1,
        Math.max(0, Math.floor(((lng - t1.bbox[0]) / t1SpanX) * t1.width))
      );
      const c2 = Math.min(
        t2.width - 1,
        Math.max(0, Math.floor(((lng - t2.bbox[0]) / t2SpanX) * t2.width))
      );

      let v1 = t1.values[r1 * t1.width + c1];
      let v2 = t2.values[r2 * t2.width + c2];

      if (v1 !== CHANGE_NODATA && remapT1) {
        v1 = v1 in remapT1 ? remapT1[v1] : CHANGE_NODATA;
      }
      if (v2 !== CHANGE_NODATA && remapT2) {
        v2 = v2 in remapT2 ? remapT2[v2] : CHANGE_NODATA;
      }

      const i1 = v1 !== CHANGE_NODATA ? codeToIndex.get(v1) : undefined;
      const i2 = v2 !== CHANGE_NODATA ? codeToIndex.get(v2) : undefined;

      const idx = rowOff + c;
      if (i1 !== undefined) alignedT1[idx] = v1;
      if (i2 !== undefined) alignedT2[idx] = v2;

      if (i1 === undefined && i2 === undefined) {
        bothInvalidM2 += pxArea;
        continue;
      }
      if (i1 === undefined) {
        onlyT1InvalidM2 += pxArea;
        continue;
      }
      if (i2 === undefined) {
        onlyT2InvalidM2 += pxArea;
        continue;
      }

      // Valid in BOTH T1 and T2 (valid intersection)
      validIntersectionM2 += pxArea;
      matrixM2[i1][i2] += pxArea;

      if (i1 === i2) {
        persistenceRaster[idx] = 1;
        totalPersistenceM2 += pxArea;
      } else {
        persistenceRaster[idx] = 2;
        totalChangedM2 += pxArea;
      }
    }
  }

  const validIntersectionAreaHa = validIntersectionM2 / 10_000;
  const validIntersectionAreaSqKm = validIntersectionM2 / 1_000_000;
  const totalPersistenceHa = totalPersistenceM2 / 10_000;
  const totalChangedHa = totalChangedM2 / 10_000;

  const excludedOnlyT1InvalidHa = onlyT1InvalidM2 / 10_000;
  const excludedOnlyT2InvalidHa = onlyT2InvalidM2 / 10_000;
  const excludedBothInvalidHa = bothInvalidM2 / 10_000;

  const gridExcludedHa =
    excludedOnlyT1InvalidHa + excludedOnlyT2InvalidHa + excludedBothInvalidHa;
  const aoiRefHa =
    totalAoiAreaHa > 0
      ? totalAoiAreaHa
      : validIntersectionAreaHa + gridExcludedHa;
  const excludedAreaHa = Math.max(0, aoiRefHa - validIntersectionAreaHa);
  const excludedAreaSqKm = excludedAreaHa / 100;
  const excludedPctOfAoi =
    aoiRefHa > 0 ? Math.min(100, (excludedAreaHa / aoiRefHa) * 100) : 0;

  // 4. Filter active classes (present in T1 or T2) and build compact N×N matrix
  const activeIndices: number[] = [];
  for (let i = 0; i < numClasses; i++) {
    let rowSum = 0;
    let colSum = 0;
    for (let j = 0; j < numClasses; j++) {
      rowSum += matrixM2[i][j];
      colSum += matrixM2[j][i];
    }
    if (rowSum > 0 || colSum > 0) activeIndices.push(i);
  }

  const activeClasses = activeIndices.map((idx) => commonClasses[idx]);
  const matrixHa: number[][] = activeIndices.map((rowIdx) =>
    activeIndices.map((colIdx) => matrixM2[rowIdx][colIdx] / 10_000)
  );

  // 5. Category metrics & flows
  const flows: ChangeWorkerResponse['flows'] = [];
  const categoryMetrics: ChangeWorkerResponse['categoryMetrics'] = [];
  let hasTreeLossTransition = false;

  for (let r = 0; r < activeClasses.length; r++) {
    const cls = activeClasses[r];
    let areaT1Ha = 0;
    let areaT2Ha = 0;
    for (let c = 0; c < activeClasses.length; c++) {
      areaT1Ha += matrixHa[r][c];
      areaT2Ha += matrixHa[c][r];

      const flowHa = matrixHa[r][c];
      if (flowHa > 0) {
        const toCls = activeClasses[c];
        const isPersistence = r === c;
        if (
          !isPersistence &&
          /arbol|árbol|bosque|tree/i.test(cls.nameEs) &&
          flowHa > 0
        ) {
          hasTreeLossTransition = true;
        }
        flows.push({
          fromCode: cls.code,
          fromName: cls.nameEs,
          fromColor: cls.color,
          toCode: toCls.code,
          toName: toCls.nameEs,
          toColor: toCls.color,
          areaHa: flowHa,
          areaSqKm: flowHa / 100,
          pctOfValidIntersection:
            validIntersectionAreaHa > 0
              ? (flowHa / validIntersectionAreaHa) * 100
              : 0,
          isPersistence,
        });
      }
    }

    const persistenceHa = matrixHa[r][r];
    const grossLossHa = Math.max(0, areaT1Ha - persistenceHa);
    const grossGainHa = Math.max(0, areaT2Ha - persistenceHa);
    const netChangeHa = areaT2Ha - areaT1Ha;
    const totalChangeHa = grossLossHa + grossGainHa;

    let annualRatePct: number | null = null;
    let annualNetHaPerYear: number | null = null;
    if (yearsElapsed && yearsElapsed > 0) {
      annualNetHaPerYear = netChangeHa / yearsElapsed;
      if (areaT1Ha > 0 && areaT2Ha > 0) {
        // FAO / Puyravaud compound annual change rate (%)
        annualRatePct =
          (Math.pow(areaT2Ha / areaT1Ha, 1 / yearsElapsed) - 1) * 100;
      }
    }

    categoryMetrics.push({
      code: cls.code,
      nameEs: cls.nameEs,
      color: cls.color,
      areaT1Ha,
      areaT2Ha,
      persistenceHa,
      grossLossHa,
      grossGainHa,
      netChangeHa,
      totalChangeHa,
      annualRatePct,
      annualNetHaPerYear,
    });
  }

  // 6. Top 8 non-persistence transitions for thematic transition map
  const changedFlows = flows
    .filter((f) => !f.isPersistence)
    .sort((a, b) => b.areaHa - a.areaHa);

  const topTransitionLegend = changedFlows.slice(0, 8).map((f, i) => ({
    id: i + 1,
    fromCode: f.fromCode,
    toCode: f.toCode,
    label: `${f.fromName} → ${f.toName}`,
    color: TRANSITION_COLORS[i % TRANSITION_COLORS.length].color,
    rgb: TRANSITION_COLORS[i % TRANSITION_COLORS.length].rgb,
    areaHa: f.areaHa,
  }));

  const pairToTopId = new Map<string, number>();
  topTransitionLegend.forEach((item) => {
    pairToTopId.set(`${item.fromCode}::${item.toCode}`, item.id);
  });

  for (let i = 0; i < totalPx; i++) {
    if (persistenceRaster[i] !== 2) continue;
    const key = `${alignedT1[i]}::${alignedT2[i]}`;
    transitionRaster[i] = pairToTopId.get(key) ?? 9;
  }

  return {
    gridWidth,
    gridHeight,
    commonBbox,
    validIntersectionAreaHa,
    validIntersectionAreaSqKm,
    excludedAreaHa,
    excludedAreaSqKm,
    excludedPctOfAoi,
    excludedOnlyT1InvalidHa,
    excludedOnlyT2InvalidHa,
    excludedBothInvalidHa,
    totalPersistenceHa,
    totalChangedHa,
    persistencePct:
      validIntersectionAreaHa > 0
        ? (totalPersistenceHa / validIntersectionAreaHa) * 100
        : 0,
    changedPct:
      validIntersectionAreaHa > 0
        ? (totalChangedHa / validIntersectionAreaHa) * 100
        : 0,
    classes: activeClasses,
    matrixHa,
    categoryMetrics,
    flows,
    topTransitionLegend,
    alignedT1,
    alignedT2,
    persistenceRaster,
    transitionRaster,
    hasTreeLossTransition,
  };
}
