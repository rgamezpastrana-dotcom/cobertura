import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type {
  AnnualEvolutionPoint,
  ChangeAnalysisResult,
  ChangeMapMode,
  CommonClassDef,
  CrossProductMappingRow,
  IndividualCategoryStat,
  IndividualTerritorialStats,
  RasterSnapshot,
  SnapshotClassDef,
  SnapshotProductId,
} from '../types/analysis';
import type { LandCoverStatsResult } from '../types/landcover';
import type { InegiAnalysisStats } from '../types/mexicoVegetation';
import type {
  ChangeWorkerRequest,
  ChangeWorkerResponse,
} from '../workers/changeAnalysis.worker';

export const RASTER_NODATA = 65535;
const EARTH_RADIUS_M = 6371008.8;

/**
 * Standardized 9-class ecological crosswalk used exclusively when comparing
 * two rasters from DIFFERENT cartographic products (after user review/editing).
 */
export const COMMON_CROSS_PRODUCT_CLASSES: CommonClassDef[] = [
  { code: 1, nameEs: 'Agua', color: '#419BDF', rgb: [65, 155, 223] },
  {
    code: 2,
    nameEs: 'Cobertura arbórea / Bosque',
    color: '#2D6A4F',
    rgb: [45, 106, 79],
  },
  {
    code: 3,
    nameEs: 'Pastizal / Herbazal',
    color: '#88B053',
    rgb: [136, 176, 83],
  },
  {
    code: 4,
    nameEs: 'Matorral / Arbustal',
    color: '#DFC35A',
    rgb: [223, 195, 90],
  },
  {
    code: 5,
    nameEs: 'Vegetación inundable / Humedal',
    color: '#7A87C6',
    rgb: [122, 135, 198],
  },
  {
    code: 6,
    nameEs: 'Cultivos agrícolas',
    color: '#E49635',
    rgb: [228, 150, 53],
  },
  {
    code: 7,
    nameEs: 'Área construida / Urbana',
    color: '#C4281B',
    rgb: [196, 40, 27],
  },
  {
    code: 8,
    nameEs: 'Suelo desnudo / Sin vegetación',
    color: '#A59B8F',
    rgb: [165, 155, 143],
  },
  { code: 9, nameEs: 'Nieve / Hielo', color: '#B39FE1', rgb: [179, 159, 225] },
];

export const COMMON_CROSS_PRODUCT_MAP: Record<number, CommonClassDef> =
  Object.fromEntries(COMMON_CROSS_PRODUCT_CLASSES.map((c) => [c.code, c]));

function guessCommonTargetCode(
  productId: SnapshotProductId,
  cls: SnapshotClassDef
): number {
  if (productId === 'esri-s2') {
    switch (cls.code) {
      case 1:
        return 1; // Water
      case 2:
        return 2; // Trees
      case 4:
        return 5; // Flooded vegetation
      case 5:
        return 6; // Crops
      case 7:
        return 7; // Built
      case 8:
        return 8; // Bare ground
      case 9:
        return 9; // Snow/Ice
      case 11:
        return 3; // Rangeland -> Pastizal/Herbazal
      default:
        return 8;
    }
  }

  if (productId === 'esa-worldcover') {
    switch (cls.code) {
      case 10:
        return 2; // Tree cover
      case 20:
        return 4; // Shrubland
      case 30:
        return 3; // Grassland
      case 40:
        return 6; // Cropland
      case 50:
        return 7; // Built-up
      case 60:
        return 8; // Bare / sparse
      case 70:
        return 9; // Snow and ice
      case 80:
        return 1; // Permanent water
      case 90:
      case 95:
        return 5; // Herbaceous wetland / Mangroves
      case 100:
        return 3; // Moss and lichen
      default:
        return 8;
    }
  }

  if (productId === 'dynamic-world') {
    switch (cls.code) {
      case 0:
        return 1; // Water
      case 1:
        return 2; // Trees
      case 2:
        return 3; // Grass
      case 3:
        return 5; // Flooded vegetation
      case 4:
        return 6; // Crops
      case 5:
        return 4; // Shrub & scrub
      case 6:
        return 7; // Built
      case 7:
        return 8; // Bare
      case 8:
        return 9; // Snow & ice
      default:
        return 8;
    }
  }

  // Local GeoTIFF heuristic by Spanish/English class name
  const name = cls.nameEs.toLowerCase();
  if (/agua|water/.test(name)) return 1;
  if (/árbol|arbol|bosque|selva|tree|forest/.test(name)) return 2;
  if (/matorral|arbust|shrub|scrub/.test(name)) return 4;
  if (/pasto|pastizal|herbazal|grass|rangeland|pradera/.test(name)) return 3;
  if (/humedal|inund|manglar|wetland|flood/.test(name)) return 5;
  if (/cultivo|agríc|agric|crop/.test(name)) return 6;
  if (/urban|constru|asentamiento|built/.test(name)) return 7;
  if (/nieve|hielo|snow|ice/.test(name)) return 9;
  return 8;
}

export function buildDefaultCrossProductMappings(
  t1: RasterSnapshot,
  t2: RasterSnapshot
): CrossProductMappingRow[] {
  const rows: CrossProductMappingRow[] = [];
  const seen = new Set<string>();

  const append = (snap: RasterSnapshot) => {
    for (const cls of snap.classes) {
      const key = `${snap.productId}::${cls.code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        sourceProduct: snap.productId,
        sourceCode: cls.code,
        sourceName: cls.nameEs,
        targetCode: guessCommonTargetCode(snap.productId, cls),
      });
    }
  };

  append(t1);
  append(t2);
  return rows;
}

/**
 * Computes exact geodetic area in m² for every pixel row on a WGS84 grid
 * using spherical zone area: R² · Δλ · |sin(φ_top) - sin(φ_bottom)|.
 */
export function computeRowGeodeticPixelAreasM2(
  bbox: [number, number, number, number],
  width: number,
  height: number
): Float64Array {
  const [west, south, east, north] = bbox;
  const dLonRad = (((east - west) / Math.max(1, width)) * Math.PI) / 180;
  const stepLat = (north - south) / Math.max(1, height);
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

/**
 * Module 5: Computes individual territorial statistics from any categorical RasterSnapshot
 * using exact geodetic pixel areas (never treating degrees as meters).
 */
export function computeIndividualStatsFromRaster(
  snapshot: RasterSnapshot,
  totalAoiAreaHa: number | null
): IndividualTerritorialStats {
  const rowAreasM2 = computeRowGeodeticPixelAreasM2(
    snapshot.bbox,
    snapshot.width,
    snapshot.height
  );

  const classMap = new Map<number, SnapshotClassDef>();
  snapshot.classes.forEach((c) => classMap.set(c.code, c));

  const areaM2ByCode = new Map<number, number>();
  const pxByCode = new Map<number, number>();

  let validAreaM2 = 0;
  let nodataInGridM2 = 0;

  for (let r = 0; r < snapshot.height; r++) {
    const pxArea = rowAreasM2[r];
    const rowOff = r * snapshot.width;
    for (let c = 0; c < snapshot.width; c++) {
      const code = snapshot.values[rowOff + c];
      if (code === RASTER_NODATA || !classMap.has(code)) {
        nodataInGridM2 += pxArea;
        continue;
      }
      validAreaM2 += pxArea;
      areaM2ByCode.set(code, (areaM2ByCode.get(code) ?? 0) + pxArea);
      pxByCode.set(code, (pxByCode.get(code) ?? 0) + 1);
    }
  }

  const validAreaHa = validAreaM2 / 10_000;
  const validAreaSqKm = validAreaM2 / 1_000_000;

  const refTotalHa =
    totalAoiAreaHa && totalAoiAreaHa > 0
      ? Math.max(totalAoiAreaHa, validAreaHa)
      : validAreaHa + nodataInGridM2 / 10_000;
  const refTotalSqKm = refTotalHa / 100;

  const nodataAreaHa = Math.max(0, refTotalHa - validAreaHa);
  const nodataAreaSqKm = nodataAreaHa / 100;
  const nodataPctOfTotal =
    refTotalHa > 0 ? Math.min(100, (nodataAreaHa / refTotalHa) * 100) : 0;

  const categories: IndividualCategoryStat[] = Array.from(areaM2ByCode.entries())
    .map(([code, m2]) => {
      const def = classMap.get(code)!;
      const areaHectares = m2 / 10_000;
      const areaSqKm = m2 / 1_000_000;
      return {
        code,
        nameEs: def.nameEs,
        color: def.color,
        pixelCount: pxByCode.get(code) ?? 0,
        areaHectares,
        areaSqKm,
        pctOfTotalAoi: refTotalHa > 0 ? (areaHectares / refTotalHa) * 100 : 0,
        pctOfValidArea: validAreaHa > 0 ? (areaHectares / validAreaHa) * 100 : 0,
      };
    })
    .sort((a, b) => b.areaHectares - a.areaHectares);

  return {
    sourceLabel: snapshot.label,
    productLabel: snapshot.productLabel,
    dateLabel: snapshot.dateLabel,
    totalAoiAreaHa: refTotalHa,
    totalAoiAreaSqKm: refTotalSqKm,
    validAreaHa,
    validAreaSqKm,
    nodataAreaHa,
    nodataAreaSqKm,
    nodataPctOfTotal,
    categoriesPresentCount: categories.length,
    dominantCategory: categories[0] ?? null,
    categories,
    methodNote: `Superficies calculadas mediante áreas geodésicas de píxel WGS84 (${snapshot.resolutionLabel}).`,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Module 5 adapter for Module 2 (INEGI USyV 1:250 000 vector dataset).
 */
export function computeIndividualStatsFromInegi(
  inegiStats: InegiAnalysisStats,
  totalAoiAreaHa: number | null
): IndividualTerritorialStats {
  const validAreaHa = inegiStats.totalAreaHectares;
  const validAreaSqKm = inegiStats.totalAreaSqKm;
  const refTotalHa =
    totalAoiAreaHa && totalAoiAreaHa > 0
      ? Math.max(totalAoiAreaHa, validAreaHa)
      : validAreaHa;
  const refTotalSqKm = refTotalHa / 100;
  const nodataAreaHa = Math.max(0, refTotalHa - validAreaHa);
  const nodataAreaSqKm = nodataAreaHa / 100;

  const categories: IndividualCategoryStat[] = inegiStats.categories
    .map((c, idx) => ({
      code: idx + 1,
      nameEs: `${c.name} [${c.code}]`,
      color: c.color,
      pixelCount: c.polygonCount,
      areaHectares: c.areaHectares,
      areaSqKm: c.areaSqKm,
      pctOfTotalAoi: refTotalHa > 0 ? (c.areaHectares / refTotalHa) * 100 : 0,
      pctOfValidArea: validAreaHa > 0 ? (c.areaHectares / validAreaHa) * 100 : 0,
    }))
    .sort((a, b) => b.areaHectares - a.areaHectares);

  return {
    sourceLabel: `INEGI USyV 1:250 000 (Serie ${inegiStats.seriesId})`,
    productLabel: 'Vegetación y uso del suelo de México (INEGI)',
    dateLabel: inegiStats.referenceYear,
    totalAoiAreaHa: refTotalHa,
    totalAoiAreaSqKm: refTotalSqKm,
    validAreaHa,
    validAreaSqKm,
    nodataAreaHa,
    nodataAreaSqKm,
    nodataPctOfTotal:
      refTotalHa > 0 ? Math.min(100, (nodataAreaHa / refTotalHa) * 100) : 0,
    categoriesPresentCount: categories.length,
    dominantCategory: categories[0] ?? null,
    categories,
    methodNote:
      'Superficies vectoriales geodésicas calculadas sobre polígonos INEGI 1:250 000 recortados al área de estudio.',
    computedAt: inegiStats.computedAt,
  };
}

/**
 * Module 5 adapter for Module 3 LandCoverStatsResult (e.g., Esri histogram stats).
 */
export function computeIndividualStatsFromLandCoverStats(
  lcStats: LandCoverStatsResult,
  totalAoiAreaHa: number | null
): IndividualTerritorialStats {
  const validAreaHa = lcStats.classes.reduce((acc, c) => acc + c.areaHectares, 0);
  const validAreaSqKm = validAreaHa / 100;
  const refTotalHa =
    totalAoiAreaHa && totalAoiAreaHa > 0
      ? Math.max(totalAoiAreaHa, validAreaHa)
      : Math.max(lcStats.totalGeodeticHa, validAreaHa);
  const refTotalSqKm = refTotalHa / 100;
  const nodataAreaHa = Math.max(0, refTotalHa - validAreaHa);
  const nodataAreaSqKm = nodataAreaHa / 100;

  const categories: IndividualCategoryStat[] = lcStats.classes
    .map((c) => ({
      code: c.code,
      nameEs: c.nameEs,
      color: c.color,
      pixelCount: c.pixelCount,
      areaHectares: c.areaHectares,
      areaSqKm: c.areaSqKm,
      pctOfTotalAoi: refTotalHa > 0 ? (c.areaHectares / refTotalHa) * 100 : 0,
      pctOfValidArea: validAreaHa > 0 ? (c.areaHectares / validAreaHa) * 100 : 0,
    }))
    .sort((a, b) => b.areaHectares - a.areaHectares);

  const productLabel =
    lcStats.source === 'esri-s2'
      ? 'Esri Sentinel-2 10m Land Cover'
      : lcStats.source === 'esa-worldcover'
        ? 'ESA WorldCover 10m COG'
        : 'GeoTIFF categórico local';

  return {
    sourceLabel: `${productLabel} (${lcStats.requestedYearLabel})`,
    productLabel,
    dateLabel: lcStats.requestedYearLabel,
    totalAoiAreaHa: refTotalHa,
    totalAoiAreaSqKm: refTotalSqKm,
    validAreaHa,
    validAreaSqKm,
    nodataAreaHa,
    nodataAreaSqKm,
    nodataPctOfTotal:
      refTotalHa > 0 ? Math.min(100, (nodataAreaHa / refTotalHa) * 100) : 0,
    categoriesPresentCount: categories.length,
    dominantCategory: categories[0] ?? null,
    categories,
    methodNote: lcStats.calculationMethod,
    computedAt: lcStats.computedAt,
  };
}

/**
 * Extracts outer polygon rings [lng, lat][] for Web Worker point-in-polygon AOI masking.
 */
export function extractAoiOuterRings(
  feature: Feature<Polygon | MultiPolygon> | null
): Array<Array<[number, number]>> | null {
  if (!feature) return null;
  if (feature.geometry.type === 'Polygon') {
    const outer = feature.geometry.coordinates[0];
    return outer
      ? [outer.map((pt) => [pt[0], pt[1]] as [number, number])]
      : null;
  }
  const rings: Array<Array<[number, number]>> = [];
  for (const poly of feature.geometry.coordinates) {
    if (poly[0]) {
      rings.push(poly[0].map((pt) => [pt[0], pt[1]] as [number, number]));
    }
  }
  return rings.length > 0 ? rings : null;
}

/**
 * Runs aligned categorical temporal change detection inside a dedicated Web Worker
 * using strict nearest-neighbor resampling, geodetic pixel areas, and valid-pixel intersection.
 */
export async function runChangeAnalysisInWorker(params: {
  t1: RasterSnapshot;
  t2: RasterSnapshot;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  totalAoiAreaHa: number;
  crossProductMappings: CrossProductMappingRow[];
}): Promise<ChangeAnalysisResult> {
  const { t1, t2, studyAreaFeature, totalAoiAreaHa, crossProductMappings } =
    params;

  const sameProduct = t1.productId === t2.productId;
  const usedHomologation = !sameProduct;

  let commonClasses: CommonClassDef[];
  let remapT1: Record<number, number> | null = null;
  let remapT2: Record<number, number> | null = null;

  if (sameProduct) {
    // Preserve native classes verbatim when comparing the same cartographic product
    const byCode = new Map<number, CommonClassDef>();
    t1.classes.forEach((c) => byCode.set(c.code, c));
    t2.classes.forEach((c) => {
      if (!byCode.has(c.code)) byCode.set(c.code, c);
    });
    commonClasses = Array.from(byCode.values()).sort((a, b) => a.code - b.code);
  } else {
    commonClasses = COMMON_CROSS_PRODUCT_CLASSES;
    remapT1 = {};
    remapT2 = {};
    for (const row of crossProductMappings) {
      if (row.sourceProduct === t1.productId) {
        remapT1[row.sourceCode] = row.targetCode;
      }
      if (row.sourceProduct === t2.productId) {
        remapT2[row.sourceCode] = row.targetCode;
      }
    }
  }

  const yearsElapsed =
    t1.year !== null && t2.year !== null && t2.year !== t1.year
      ? Math.abs(t2.year - t1.year)
      : null;

  const worker = new Worker(
    new URL('../workers/changeAnalysis.worker.ts', import.meta.url),
    { type: 'module' }
  );

  // Clone buffers before transferring so cached snapshots remain reusable
  const t1Copy = new Uint16Array(t1.values);
  const t2Copy = new Uint16Array(t2.values);

  const payload: ChangeWorkerRequest = {
    t1: {
      width: t1.width,
      height: t1.height,
      bbox: t1.bbox,
      values: t1Copy,
    },
    t2: {
      width: t2.width,
      height: t2.height,
      bbox: t2.bbox,
      values: t2Copy,
    },
    remapT1,
    remapT2,
    commonClasses,
    aoiRings: extractAoiOuterRings(studyAreaFeature),
    totalAoiAreaHa,
    yearsElapsed,
  };

  const workerResult = await new Promise<ChangeWorkerResponse>(
    (resolve, reject) => {
      worker.onmessage = (
        ev: MessageEvent<ChangeWorkerResponse | { error: string }>
      ) => {
        worker.terminate();
        if ('error' in ev.data && ev.data.error) {
          reject(new Error(ev.data.error));
        } else {
          resolve(ev.data as ChangeWorkerResponse);
        }
      };
      worker.onerror = (err) => {
        worker.terminate();
        reject(
          new Error(
            err.message ||
              'Error interno en el Web Worker durante el análisis de cambios.'
          )
        );
      };
      worker.postMessage(payload, [t1Copy.buffer, t2Copy.buffer]);
    }
  );

  const warnings: string[] = [];

  if (!sameProduct) {
    warnings.push(
      `Comparación entre productos distintos (${t1.productLabel} vs ${t2.productLabel}): se aplicó una tabla de homologación categórica editable. Las diferencias metodológicas, de leyenda, sensores y resolución pueden introducir cambios aparentes.`
    );
  }

  if (
    t1.productId === 'esa-worldcover' &&
    t2.productId === 'esa-worldcover' &&
    t1.year !== t2.year
  ) {
    warnings.push(
      'ESA WorldCover 2020 (v100) y 2021 (v200) utilizan versiones distintas del algoritmo de clasificación; según la documentación oficial de ESA, las diferencias entre ambas ediciones no deben atribuirse únicamente a cambios reales en el territorio.'
    );
  }

  if (workerResult.excludedPctOfAoi > 2) {
    warnings.push(
      `Se excluyeron ${workerResult.excludedAreaHa.toFixed(2)} ha (${workerResult.excludedPctOfAoi.toFixed(1)}% del área de estudio) sin píxeles válidos simultáneos en T1 y T2. La matriz y tasas se calcularon estrictamente sobre la intersección válida.`
    );
  }

  // Mandatory scientific anti-deforestation over-interpretation warning
  warnings.push(
    workerResult.hasTreeLossTransition
      ? 'Advertencia metodológica: se detectaron transiciones desde cobertura arbórea hacia otras clases. No interprete automáticamente cada pérdida de cobertura arbórea como deforestación confirmada; puede corresponder a estacionalidad fenológica, manejo forestal, incendios, sombras topográficas o diferencias de clasificación. Verifique con imágenes de referencia o trabajo de campo.'
      : 'Nota científica: las transiciones desde cobertura arbórea hacia otras clases en productos satelitales no deben interpretarse automáticamente como deforestación confirmada sin validación multitemporal o de campo.'
  );

  return {
    t1Id: t1.id,
    t2Id: t2.id,
    t1Label: t1.label,
    t2Label: t2.label,
    t1Year: t1.year,
    t2Year: t2.year,
    yearsElapsed,
    sameProduct,
    usedHomologation,
    warnings,
    gridWidth: workerResult.gridWidth,
    gridHeight: workerResult.gridHeight,
    commonBbox: workerResult.commonBbox,
    totalAoiAreaHa:
      totalAoiAreaHa > 0
        ? totalAoiAreaHa
        : workerResult.validIntersectionAreaHa + workerResult.excludedAreaHa,
    validIntersectionAreaHa: workerResult.validIntersectionAreaHa,
    validIntersectionAreaSqKm: workerResult.validIntersectionAreaSqKm,
    excludedAreaHa: workerResult.excludedAreaHa,
    excludedAreaSqKm: workerResult.excludedAreaSqKm,
    excludedPctOfAoi: workerResult.excludedPctOfAoi,
    excludedOnlyT1InvalidHa: workerResult.excludedOnlyT1InvalidHa,
    excludedOnlyT2InvalidHa: workerResult.excludedOnlyT2InvalidHa,
    excludedBothInvalidHa: workerResult.excludedBothInvalidHa,
    totalPersistenceHa: workerResult.totalPersistenceHa,
    totalChangedHa: workerResult.totalChangedHa,
    persistencePct: workerResult.persistencePct,
    changedPct: workerResult.changedPct,
    classes: workerResult.classes,
    matrixHa: workerResult.matrixHa,
    categoryMetrics: workerResult.categoryMetrics,
    flows: workerResult.flows,
    topTransitionLegend: workerResult.topTransitionLegend,
    alignedT1: workerResult.alignedT1,
    alignedT2: workerResult.alignedT2,
    persistenceRaster: workerResult.persistenceRaster,
    transitionRaster: workerResult.transitionRaster,
    hasTreeLossTransition: workerResult.hasTreeLossTransition,
    computedAt: new Date().toISOString(),
  };
}

export interface RenderedChangeOverlay {
  dataUrl: string;
  bounds: [[number, number], [number, number]];
}

/**
 * Renders an aligned categorical or thematic change raster onto an HTML Canvas
 * strictly for visual cartographic overlay (never used to derive statistics).
 */
export function renderChangeOverlayImage(
  result: ChangeAnalysisResult,
  renderKind: 't1' | 't2' | Exclude<ChangeMapMode, 'swipe' | 'sync-dual'>,
  focalClassCode: number | null
): RenderedChangeOverlay {
  const { gridWidth: w, gridHeight: h, commonBbox } = result;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const bounds: [[number, number], [number, number]] = [
    [commonBbox[1], commonBbox[0]],
    [commonBbox[3], commonBbox[2]],
  ];

  if (!ctx) {
    return { dataUrl: '', bounds };
  }

  ctx.imageSmoothingEnabled = false;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const rgbByCode = new Map<number, [number, number, number]>();
  result.classes.forEach((c) => rgbByCode.set(c.code, c.rgb));

  const transRgbById = new Map<number, [number, number, number]>();
  result.topTransitionLegend.forEach((t) => transRgbById.set(t.id, t.rgb));

  const totalPx = w * h;

  for (let i = 0; i < totalPx; i++) {
    const off = i * 4;

    if (renderKind === 't1' || renderKind === 't2') {
      const val = renderKind === 't1' ? result.alignedT1[i] : result.alignedT2[i];
      if (val === RASTER_NODATA) continue;
      const rgb = rgbByCode.get(val);
      if (!rgb) continue;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
      continue;
    }

    const pState = result.persistenceRaster[i];
    if (pState === 0) continue; // Outside valid intersection

    const v1 = result.alignedT1[i];
    const v2 = result.alignedT2[i];

    if (renderKind === 'persistence') {
      if (pState === 1) {
        // Persistence: Forest green
        data[off] = 45;
        data[off + 1] = 106;
        data[off + 2] = 79;
        data[off + 3] = 215;
      } else {
        // Change: Warm terracotta red
        data[off] = 196;
        data[off + 1] = 40;
        data[off + 2] = 27;
        data[off + 3] = 240;
      }
      continue;
    }

    if (renderKind === 'loss') {
      const isLoss =
        focalClassCode !== null
          ? v1 === focalClassCode && v2 !== focalClassCode
          : pState === 2;
      if (isLoss) {
        data[off] = 196;
        data[off + 1] = 40;
        data[off + 2] = 27;
        data[off + 3] = 245;
      } else if (focalClassCode !== null && v1 === focalClassCode && v2 === focalClassCode) {
        // Retained focal class
        data[off] = 45;
        data[off + 1] = 106;
        data[off + 2] = 79;
        data[off + 3] = 175;
      } else {
        // Neutral context inside valid intersection
        data[off] = 214;
        data[off + 1] = 223;
        data[off + 2] = 216;
        data[off + 3] = 115;
      }
      continue;
    }

    if (renderKind === 'gain') {
      const isGain =
        focalClassCode !== null
          ? v2 === focalClassCode && v1 !== focalClassCode
          : pState === 2;
      if (isGain) {
        data[off] = 29;
        data[off + 1] = 111;
        data[off + 2] = 165;
        data[off + 3] = 245;
      } else if (focalClassCode !== null && v1 === focalClassCode && v2 === focalClassCode) {
        data[off] = 45;
        data[off + 1] = 106;
        data[off + 2] = 79;
        data[off + 3] = 175;
      } else {
        data[off] = 214;
        data[off + 1] = 223;
        data[off + 2] = 216;
        data[off + 3] = 115;
      }
      continue;
    }

    if (renderKind === 'transitions') {
      if (pState === 1) {
        // Muted persistence backdrop
        data[off] = 224;
        data[off + 1] = 232;
        data[off + 2] = 226;
        data[off + 3] = 120;
      } else {
        const tid = result.transitionRaster[i];
        const rgb = transRgbById.get(tid);
        if (rgb) {
          data[off] = rgb[0];
          data[off + 1] = rgb[1];
          data[off + 2] = rgb[2];
          data[off + 3] = 245;
        } else {
          // Other transitions
          data[off] = 108;
          data[off + 1] = 125;
          data[off + 2] = 114;
          data[off + 3] = 210;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds,
  };
}

/**
 * Computes a chronologically sorted annual evolution series across multiple
 * raster snapshots belonging to the same cartographic product.
 */
export function computeAnnualEvolutionSeries(
  snapshots: RasterSnapshot[]
): AnnualEvolutionPoint[] {
  const dated = snapshots
    .filter((s) => s.year !== null)
    .sort((a, b) => (a.year ?? 0) - (b.year ?? 0));

  // Deduplicate by year (keep latest snapshot for each year)
  const byYear = new Map<number, RasterSnapshot>();
  for (const snap of dated) {
    if (snap.year !== null) byYear.set(snap.year, snap);
  }

  const points: AnnualEvolutionPoint[] = [];
  for (const [year, snap] of Array.from(byYear.entries()).sort(
    (a, b) => a[0] - b[0]
  )) {
    const stats = computeIndividualStatsFromRaster(snap, null);
    const byClassHa: Record<number, number> = {};
    const byClassPct: Record<number, number> = {};
    for (const cat of stats.categories) {
      byClassHa[cat.code] = Number(cat.areaHectares.toFixed(2));
      byClassPct[cat.code] = Number(cat.pctOfValidArea.toFixed(2));
    }
    points.push({
      year,
      label: String(year),
      validAreaHa: Number(stats.validAreaHa.toFixed(2)),
      byClassHa,
      byClassPct,
    });
  }

  return points;
}

export function exportIndividualStatsCsv(stats: IndividualTerritorialStats): string {
  const headers = [
    'codigo',
    'categoria',
    'area_ha',
    'area_km2',
    'pct_area_total_aoi',
    'pct_area_valida',
    'conteo_unidades',
  ];
  const rows = stats.categories.map((c) => [
    c.code,
    `"${c.nameEs.replace(/"/g, '""')}"`,
    c.areaHectares.toFixed(4),
    c.areaSqKm.toFixed(6),
    c.pctOfTotalAoi.toFixed(4),
    c.pctOfValidArea.toFixed(4),
    c.pixelCount,
  ]);
  rows.push([
    'NODATA',
    '"Sin datos / NoData"',
    stats.nodataAreaHa.toFixed(4),
    stats.nodataAreaSqKm.toFixed(6),
    stats.nodataPctOfTotal.toFixed(4),
    '0.0000',
    0,
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportChangeMetricsCsv(result: ChangeAnalysisResult): string {
  const headers = [
    'codigo',
    'categoria',
    'area_t1_ha',
    'area_t2_ha',
    'persistencia_ha',
    'perdida_bruta_ha',
    'ganancia_bruta_ha',
    'cambio_neto_ha',
    'cambio_total_ha',
    'tasa_anual_pct',
    'cambio_neto_ha_anual',
  ];
  const rows = result.categoryMetrics.map((m) => [
    m.code,
    `"${m.nameEs.replace(/"/g, '""')}"`,
    m.areaT1Ha.toFixed(4),
    m.areaT2Ha.toFixed(4),
    m.persistenceHa.toFixed(4),
    m.grossLossHa.toFixed(4),
    m.grossGainHa.toFixed(4),
    m.netChangeHa.toFixed(4),
    m.totalChangeHa.toFixed(4),
    m.annualRatePct !== null ? m.annualRatePct.toFixed(4) : '',
    m.annualNetHaPerYear !== null ? m.annualNetHaPerYear.toFixed(4) : '',
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportTransitionMatrixCsv(result: ChangeAnalysisResult): string {
  const colHeaders = [
    '"Origen (T1) \\ Destino (T2) [ha]"',
    ...result.classes.map((c) => `"${c.nameEs.replace(/"/g, '""')}"`),
    '"Total T1 (ha)"',
  ];
  const rows = result.classes.map((rowCls, rIdx) => {
    const vals = result.matrixHa[rIdx];
    const rowSum = vals.reduce((acc, v) => acc + v, 0);
    return [
      `"${rowCls.nameEs.replace(/"/g, '""')}"`,
      ...vals.map((v) => v.toFixed(4)),
      rowSum.toFixed(4),
    ];
  });
  const colTotals = result.classes.map((_, cIdx) =>
    result.matrixHa.reduce((acc, row) => acc + row[cIdx], 0)
  );
  const grandTotal = colTotals.reduce((acc, v) => acc + v, 0);
  rows.push([
    '"Total T2 (ha)"',
    ...colTotals.map((v) => v.toFixed(4)),
    grandTotal.toFixed(4),
  ]);
  return [colHeaders.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
