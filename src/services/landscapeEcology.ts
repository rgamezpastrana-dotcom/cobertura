import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER } from '../config/landscapeMetrics';
import type { RasterSnapshot, SnapshotClassDef } from '../types/analysis';
import type {
  ConnectivityRule,
  EdgeDistanceMeters,
  LandscapeAnalysisResult,
  LandscapeComparisonDeltaRow,
  LandscapeMapMode,
  LandscapePeriodComparison,
  LandscapeRenderedOverlay,
} from '../types/landscape';
import type { InegiVectorFeature } from '../types/mexicoVegetation';
import type {
  LandscapeWorkerMessage,
  LandscapeWorkerRequest,
  LandscapeWorkerSuccess,
} from '../workers/landscapeEcology.worker';
import { RASTER_NODATA } from './analysisService';

/** High-contrast ecological patch palette (Patch #1 = deep forest green; patches 2..N cycle clearly) */
const PATCH_PALETTE_RGB: Array<[number, number, number]> = [
  [27, 67, 50], // #1B4332 (Largest Patch #1)
  [64, 145, 108], // #40916C
  [43, 122, 120], // #2B7A78
  [116, 165, 127], // #74A57F
  [166, 124, 82], // #A67C52
  [58, 134, 168], // #3A86A8
  [132, 169, 140], // #84A98C
  [196, 142, 65], // #C48E41
  [82, 121, 111], // #52796F
  [143, 93, 56], // #8F5D38
  [74, 124, 89], // #4A7C59
  [107, 144, 128], // #6B9080
];

/** Sequential isolation ramp (low ENN = green → moderate = amber → high ENN = crimson) */
const ISOLATION_RAMP: Array<{ pos: number; rgb: [number, number, number] }> = [
  { pos: 0.0, rgb: [27, 120, 55] },
  { pos: 0.35, rgb: [166, 217, 106] },
  { pos: 0.65, rgb: [244, 196, 48] },
  { pos: 0.85, rgb: [230, 97, 1] },
  { pos: 1.0, rgb: [153, 0, 13] },
];

function sampleIsolationRgb(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm));
  if (t <= ISOLATION_RAMP[0].pos) return ISOLATION_RAMP[0].rgb;
  for (let i = 1; i < ISOLATION_RAMP.length; i++) {
    const prev = ISOLATION_RAMP[i - 1];
    const curr = ISOLATION_RAMP[i];
    if (t <= curr.pos) {
      const frac = (t - prev.pos) / Math.max(1e-6, curr.pos - prev.pos);
      return [
        Math.round(prev.rgb[0] + (curr.rgb[0] - prev.rgb[0]) * frac),
        Math.round(prev.rgb[1] + (curr.rgb[1] - prev.rgb[1]) * frac),
        Math.round(prev.rgb[2] + (curr.rgb[2] - prev.rgb[2]) * frac),
      ];
    }
  }
  return ISOLATION_RAMP[ISOLATION_RAMP.length - 1].rgb;
}

/**
 * Runs connected-components patch detection, EDT edge/core areas, ENN, diversity,
 * and structural connectivity asynchronously inside a dedicated Web Worker.
 */
export async function runLandscapeEcologyInWorker(params: {
  snapshot: RasterSnapshot;
  habitatCodes: number[];
  connectivity: ConnectivityRule;
  edgeDistanceM: EdgeDistanceMeters;
  connectanceThresholdM: number;
  onProgress?: (stage: string) => void;
  signal?: AbortSignal;
}): Promise<LandscapeAnalysisResult> {
  const {
    snapshot,
    habitatCodes,
    connectivity,
    edgeDistanceM,
    connectanceThresholdM,
    onProgress,
    signal,
  } = params;

  const worker = new Worker(
    new URL('../workers/landscapeEcology.worker.ts', import.meta.url),
    { type: 'module' }
  );

  // Clone values buffer so cached snapshots in AnalysisContext remain intact
  const valuesCopy = new Uint16Array(snapshot.values);

  const payload: LandscapeWorkerRequest = {
    width: snapshot.width,
    height: snapshot.height,
    bbox: snapshot.bbox,
    values: valuesCopy,
    classes: snapshot.classes,
    habitatCodes,
    connectivity,
    edgeDistanceM,
    connectanceThresholdM,
  };

  const workerResult = await new Promise<LandscapeWorkerSuccess>(
    (resolve, reject) => {
      const onAbort = () => {
        worker.terminate();
        const abortErr = new Error('Análisis de ecología del paisaje cancelado.');
        abortErr.name = 'AbortError';
        reject(abortErr);
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      worker.onmessage = (ev: MessageEvent<LandscapeWorkerMessage>) => {
        const msg = ev.data;
        if (msg.type === 'progress') {
          onProgress?.(msg.stage);
          return;
        }
        signal?.removeEventListener('abort', onAbort);
        worker.terminate();
        if (msg.type === 'error') {
          reject(new Error(msg.error));
        } else {
          resolve(msg);
        }
      };

      worker.onerror = (err) => {
        signal?.removeEventListener('abort', onAbort);
        worker.terminate();
        reject(
          new Error(
            err.message ||
              'Error interno en el Web Worker de ecología del paisaje.'
          )
        );
      };

      worker.postMessage(payload, [valuesCopy.buffer]);
    }
  );

  const classMap = new Map(snapshot.classes.map((c) => [c.code, c.nameEs]));
  const habitatLabels = habitatCodes.map(
    (code) => classMap.get(code) ?? `Clase ${code}`
  );

  return {
    id: `le-${snapshot.id}-${Date.now()}`,
    snapshotId: snapshot.id,
    snapshotLabel: snapshot.label,
    productLabel: snapshot.productLabel,
    dateLabel: snapshot.dateLabel,
    year: snapshot.year,
    habitatCodes,
    habitatLabels,
    connectivity,
    edgeDistanceM,
    connectanceThresholdM,
    gridWidth: workerResult.gridWidth,
    gridHeight: workerResult.gridHeight,
    originalWidth: workerResult.originalWidth,
    originalHeight: workerResult.originalHeight,
    wasDownsampled: workerResult.wasDownsampled,
    cellWidthM: workerResult.cellWidthM,
    cellHeightM: workerResult.cellHeightM,
    bbox: snapshot.bbox,
    metrics: workerResult.metrics,
    patches: workerResult.patches,
    sizeDistribution: workerResult.sizeDistribution,
    landscapeClasses: workerResult.landscapeClasses,
    habitatZoneGrid: workerResult.habitatZoneGrid,
    patchIdGrid: workerResult.patchIdGrid,
    patchEnnLookupM: workerResult.patchEnnLookupM,
    warnings: workerResult.warnings,
    elapsedMs: workerResult.elapsedMs,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Rasterizes active INEGI USyV 1:250 000 polygons into a categorical RasterSnapshot
 * so users can analyze Mexican vegetation fragmentation directly alongside global rasters.
 */
export function rasterizeInegiFeaturesToSnapshot(params: {
  features: InegiVectorFeature[];
  seriesLabel: string;
  referenceYear: number;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
}): RasterSnapshot {
  const { features, seriesLabel, referenceYear, studyAreaFeature } = params;
  const targetBbox = (
    studyAreaFeature
      ? turf.bbox(studyAreaFeature)
      : turf.bbox({ type: 'FeatureCollection', features })
  ) as [number, number, number, number];

  const [west, south, east, north] = targetBbox;
  const spanX = Math.max(1e-6, east - west);
  const spanY = Math.max(1e-6, north - south);
  const maxDim = 220;
  const aspect = spanX / spanY;
  const width =
    aspect >= 1 ? maxDim : Math.max(24, Math.round(maxDim * aspect));
  const height =
    aspect >= 1 ? Math.max(24, Math.round(maxDim / aspect)) : maxDim;

  const paletteHex = [
    '#1B4332',
    '#2D6A4F',
    '#40916C',
    '#52B788',
    '#74C69D',
    '#7A542E',
    '#A67C52',
    '#C48E41',
    '#419BDF',
    '#7A87C6',
    '#C4281B',
    '#A59B8F',
  ];

  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };

  const nameToCode = new Map<string, number>();
  const classes: SnapshotClassDef[] = [];

  const indexed = features.map((f) => {
    const name = `${f.properties.originalName} [${f.properties.originalCode}]`;
    let code = nameToCode.get(name);
    if (code === undefined) {
      code = classes.length + 1;
      nameToCode.set(name, code);
      const color = paletteHex[(code - 1) % paletteHex.length];
      classes.push({
        code,
        nameEs: name,
        color,
        rgb: hexToRgb(color),
      });
    }
    return {
      feature: f,
      code,
      bbox: turf.bbox(f) as [number, number, number, number],
    };
  });

  const values = new Uint16Array(width * height);
  values.fill(RASTER_NODATA);

  const stepLng = spanX / width;
  const stepLat = spanY / height;

  for (let r = 0; r < height; r++) {
    const lat = north - (r + 0.5) * stepLat;
    const rowOff = r * width;
    for (let c = 0; c < width; c++) {
      const lng = west + (c + 0.5) * stepLng;
      if (
        studyAreaFeature &&
        !turf.booleanPointInPolygon([lng, lat], studyAreaFeature)
      ) {
        continue;
      }
      for (let i = 0; i < indexed.length; i++) {
        const item = indexed[i];
        const [fw, fs, fe, fn] = item.bbox;
        if (lng < fw || lng > fe || lat < fs || lat > fn) continue;
        if (turf.booleanPointInPolygon([lng, lat], item.feature)) {
          values[rowOff + c] = item.code;
          break;
        }
      }
    }
  }

  return {
    id: `inegi-raster-${seriesLabel}-${referenceYear}`,
    label: `INEGI USyV 1:250 000 (${seriesLabel})`,
    productId: 'local-geotiff',
    productLabel: 'INEGI USyV 1:250 000 (rasterizado)',
    year: referenceYear,
    dateLabel: `${seriesLabel} (${referenceYear})`,
    width,
    height,
    bbox: targetBbox,
    values,
    classes,
    resolutionLabel: `Cuadrícula analítica (${width}×${height} px)`,
    attribution: `INEGI — Carta de Uso del Suelo y Vegetación 1:250 000 (${seriesLabel})`,
  };
}

/**
 * Renders one of the 4 thematic landscape ecology maps (patches, edges, core, isolation)
 * as a crisp pixelated PNG data URL aligned to exact WGS84 bounds.
 */
export function renderLandscapeMapOverlay(
  result: LandscapeAnalysisResult,
  mode: LandscapeMapMode
): LandscapeRenderedOverlay {
  const {
    gridWidth: width,
    gridHeight: height,
    bbox,
    habitatZoneGrid,
    patchIdGrid,
    patchEnnLookupM,
    metrics,
  } = result;

  const bounds: [[number, number], [number, number]] = [
    [bbox[1], bbox[0]],
    [bbox[3], bbox[2]],
  ];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      mode,
      dataUrl: '',
      bounds,
      key: `${result.id}-${mode}-empty`,
      ennMinM: metrics.ennMinM,
      ennMaxM: metrics.ennMaxM,
    };
  }

  ctx.imageSmoothingEnabled = false;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const ennMin = metrics.ennMinM ?? 0;
  const ennMax = metrics.ennMaxM ?? 1;
  const ennSpan = Math.max(1e-3, ennMax - ennMin);

  for (let i = 0; i < habitatZoneGrid.length; i++) {
    const z = habitatZoneGrid[i];
    if (z === 0) continue; // NoData transparent

    const off = i * 4;

    if (mode === 'patches') {
      if (z === 1) {
        // Non-habitat matrix
        data[off] = 229;
        data[off + 1] = 236;
        data[off + 2] = 231;
        data[off + 3] = 135;
      } else {
        const pid = patchIdGrid[i];
        const rgb =
          pid === 1
            ? PATCH_PALETTE_RGB[0]
            : PATCH_PALETTE_RGB[
                1 + ((Math.max(0, pid - 2)) % (PATCH_PALETTE_RGB.length - 1))
              ];
        data[off] = rgb[0];
        data[off + 1] = rgb[1];
        data[off + 2] = rgb[2];
        data[off + 3] = 245;
      }
    } else if (mode === 'edges') {
      if (z === 1) {
        data[off] = 234;
        data[off + 1] = 239;
        data[off + 2] = 235;
        data[off + 3] = 125;
      } else if (z === 2) {
        // Edge belt emphasized in terracotta
        data[off] = 196;
        data[off + 1] = 91;
        data[off + 2] = 44;
        data[off + 3] = 250;
      } else {
        // Core interior muted forest
        data[off] = 45;
        data[off + 1] = 106;
        data[off + 2] = 79;
        data[off + 3] = 175;
      }
    } else if (mode === 'core') {
      if (z === 1) {
        data[off] = 237;
        data[off + 1] = 241;
        data[off + 2] = 238;
        data[off + 3] = 120;
      } else if (z === 3) {
        // Core habitat emphasized in deep emerald
        data[off] = 15;
        data[off + 1] = 81;
        data[off + 2] = 50;
        data[off + 3] = 250;
      } else {
        // Eroded edge belt in muted sand
        data[off] = 217;
        data[off + 1] = 160;
        data[off + 2] = 91;
        data[off + 3] = 215;
      }
    } else {
      // mode === 'isolation'
      if (z === 1) {
        data[off] = 234;
        data[off + 1] = 239;
        data[off + 2] = 235;
        data[off + 3] = 125;
      } else {
        const pid = patchIdGrid[i];
        const ennVal =
          pid > 0 && pid < patchEnnLookupM.length
            ? patchEnnLookupM[pid]
            : Number.NaN;
        if (!Number.isFinite(ennVal)) {
          // Single patch or uncomputed ENN: neutral forest green
          data[off] = 27;
          data[off + 1] = 67;
          data[off + 2] = 50;
          data[off + 3] = 225;
        } else {
          const norm =
            ennMax > ennMin ? (ennVal - ennMin) / ennSpan : 0;
          const [r, g, b] = sampleIsolationRgb(norm);
          data[off] = r;
          data[off + 1] = g;
          data[off + 2] = b;
          data[off + 3] = 248;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return {
    mode,
    dataUrl: canvas.toDataURL('image/png'),
    bounds,
    key: `${result.id}-${mode}`,
    ennMinM: metrics.ennMinM,
    ennMaxM: metrics.ennMaxM,
  };
}

/**
 * Builds a structured quantitative comparison of all 14 landscape ecology metrics
 * between two periods (T1 and T2).
 */
export function buildLandscapePeriodComparison(
  t1: LandscapeAnalysisResult,
  t2: LandscapeAnalysisResult
): LandscapePeriodComparison {
  const m1 = t1.metrics;
  const m2 = t2.metrics;

  const makeRow = (
    metricId: string,
    code: string,
    label: string,
    units: string,
    v1: number | null,
    v2: number | null
  ): LandscapeComparisonDeltaRow => {
    const absDelta = v1 !== null && v2 !== null ? v2 - v1 : null;
    const relDeltaPct =
      absDelta !== null && v1 !== null && Math.abs(v1) > 1e-9
        ? (absDelta / Math.abs(v1)) * 100
        : null;
    return {
      metricId,
      code,
      label,
      units,
      t1Value: v1,
      t2Value: v2,
      absDelta,
      relDeltaPct,
    };
  };

  const rows: LandscapeComparisonDeltaRow[] = [
    makeRow('ca', 'CA', 'Superficie total del hábitat', 'ha', m1.habitatAreaHa, m2.habitatAreaHa),
    makeRow('pland', 'PLAND', 'Porcentaje de hábitat', '%', m1.plandPct, m2.plandPct),
    makeRow('np', 'NP', 'Número de parches', 'parches', m1.patchCount, m2.patchCount),
    makeRow('pd', 'PD', 'Densidad de parches', 'parches/100 ha', m1.patchDensityPer100Ha, m2.patchDensityPer100Ha),
    makeRow('area_mn', 'AREA_MN', 'Tamaño medio de parche', 'ha', m1.meanPatchAreaHa, m2.meanPatchAreaHa),
    makeRow('area_max', 'AREA_MAX', 'Tamaño máximo de parche', 'ha', m1.maxPatchAreaHa, m2.maxPatchAreaHa),
    makeRow('lpi', 'LPI', 'Índice del parche mayor', '%', m1.largestPatchIndexPct, m2.largestPatchIndexPct),
    makeRow('te', 'TE', 'Perímetro total de parches', 'km', m1.totalPerimeterKm, m2.totalPerimeterKm),
    makeRow('ed', 'ED', 'Densidad de bordes', 'm/ha', m1.edgeDensityMPerHa, m2.edgeDensityMPerHa),
    makeRow('tca', 'TCA', `Área núcleo (borde ${t1.edgeDistanceM} m)`, 'ha', m1.totalCoreAreaHa, m2.totalCoreAreaHa),
    makeRow('enn_mn', 'ENN_MN', 'Distancia media vecino más cercano', 'm', m1.ennMeanM, m2.ennMeanM),
    makeRow('shdi', 'SHDI', 'Diversidad de Shannon', 'nats', m1.shannonDiversity, m2.shannonDiversity),
    makeRow('sidi', 'SIDI', 'Diversidad de Simpson', '0–1', m1.simpsonDiversity, m2.simpsonDiversity),
    makeRow('cohesion', 'COHESION', 'Cohesión estructural', '%', m1.cohesionIndex, m2.cohesionIndex),
    makeRow('mesh', 'MESH', 'Tamaño efectivo de malla', 'ha', m1.effectiveMeshSizeHa, m2.effectiveMeshSizeHa),
    makeRow(
      'connect',
      'CONNECT',
      `Conectividad estructural (≤ ${t1.connectanceThresholdM} m)`,
      '%',
      m1.structuralConnectancePct,
      m2.structuralConnectancePct
    ),
  ];

  const warnings: string[] = [];
  if (t1.productLabel !== t2.productLabel) {
    warnings.push(
      `Los periodos comparados provienen de productos distintos (${t1.productLabel} vs ${t2.productLabel}); interprete los cambios con cautela por diferencias de resolución y leyenda.`
    );
  }
  if (
    Math.abs(t1.cellWidthM - t2.cellWidthM) / Math.max(1, t1.cellWidthM) >
    0.15
  ) {
    warnings.push(
      `Las resoluciones efectivas de trabajo difieren (${t1.cellWidthM.toFixed(1)} m vs ${t2.cellWidthM.toFixed(1)} m), lo cual puede influir en NP, perímetro y área núcleo.`
    );
  }

  const yearsElapsed =
    t1.year !== null && t2.year !== null && t2.year !== t1.year
      ? Math.abs(t2.year - t1.year)
      : null;

  return {
    t1,
    t2,
    yearsElapsed,
    rows,
    warnings,
    computedAt: new Date().toISOString(),
  };
}

export function exportLandscapeSummaryCsv(
  result: LandscapeAnalysisResult,
  comparison?: LandscapePeriodComparison | null
): string {
  const m = result.metrics;
  const meta = [
    ['fuente', `"${result.snapshotLabel.replace(/"/g, '""')}"`],
    ['producto', `"${result.productLabel.replace(/"/g, '""')}"`],
    ['fecha_periodo', `"${result.dateLabel.replace(/"/g, '""')}"`],
    ['habitat_focal', `"${result.habitatLabels.join('; ').replace(/"/g, '""')}"`],
    ['conectividad_vecinos', `${result.connectivity}-vecinos`],
    ['distancia_efecto_borde_m', String(result.edgeDistanceM)],
    ['umbral_conectividad_estructural_m', String(result.connectanceThresholdM)],
    ['cuadricula_trabajo_px', `${result.gridWidth}x${result.gridHeight}`],
    ['tamano_celda_metrica_m', `${result.cellWidthM.toFixed(2)}x${result.cellHeightM.toFixed(2)}`],
    ['nota_conectividad', `"${STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER.replace(/"/g, '""')}"`],
  ];

  const metricRows = [
    ['area_paisaje_valido_ha', m.validLandscapeAreaHa.toFixed(4)],
    ['CA_superficie_habitat_ha', m.habitatAreaHa.toFixed(4)],
    ['CA_superficie_habitat_km2', m.habitatAreaSqKm.toFixed(6)],
    ['PLAND_porcentaje_habitat_pct', m.plandPct.toFixed(4)],
    ['NP_numero_parches', String(m.patchCount)],
    ['PD_densidad_parches_por_100ha', m.patchDensityPer100Ha.toFixed(4)],
    ['AREA_MN_tamano_medio_parche_ha', m.meanPatchAreaHa.toFixed(4)],
    ['AREA_MD_tamano_mediano_parche_ha', m.medianPatchAreaHa.toFixed(4)],
    ['AREA_SD_desviacion_parche_ha', m.stdPatchAreaHa.toFixed(4)],
    ['AREA_MAX_tamano_maximo_parche_ha', m.maxPatchAreaHa.toFixed(4)],
    ['LPI_indice_parche_mayor_pct', m.largestPatchIndexPct.toFixed(4)],
    ['TE_perimetro_total_m', m.totalPerimeterM.toFixed(2)],
    ['PERIM_MN_perimetro_medio_m', m.meanPatchPerimeterM.toFixed(2)],
    ['ED_densidad_bordes_m_por_ha', m.edgeDensityMPerHa.toFixed(4)],
    ['TCA_area_nucleo_ha', m.totalCoreAreaHa.toFixed(4)],
    ['area_zona_borde_ha', m.totalEdgeZoneAreaHa.toFixed(4)],
    ['porcentaje_nucleo_del_habitat_pct', m.corePctOfHabitat.toFixed(4)],
    ['parches_con_area_nucleo', String(m.patchesWithCoreCount)],
    ['ENN_MN_distancia_vecino_cercano_media_m', m.ennMeanM !== null ? m.ennMeanM.toFixed(2) : 'NA'],
    ['ENN_MD_distancia_vecino_cercano_mediana_m', m.ennMedianM !== null ? m.ennMedianM.toFixed(2) : 'NA'],
    ['ENN_MIN_m', m.ennMinM !== null ? m.ennMinM.toFixed(2) : 'NA'],
    ['ENN_MAX_m', m.ennMaxM !== null ? m.ennMaxM.toFixed(2) : 'NA'],
    ['SHDI_diversidad_shannon_nats', m.shannonDiversity.toFixed(5)],
    ['SHEI_equitatividad_shannon', m.shannonEvenness.toFixed(5)],
    ['SIDI_diversidad_simpson', m.simpsonDiversity.toFixed(5)],
    ['SIEI_equitatividad_simpson', m.simpsonEvenness.toFixed(5)],
    ['COHESION_conectividad_estructural_pct', m.cohesionIndex.toFixed(4)],
    ['MESH_tamano_efectivo_malla_ha', m.effectiveMeshSizeHa.toFixed(4)],
    ['CONNECT_conectividad_estructural_umbral_pct', m.structuralConnectancePct.toFixed(4)],
  ];

  const lines = [
    'parametro,valor',
    ...meta.map((r) => r.join(',')),
    ...metricRows.map((r) => r.join(',')),
  ];

  if (comparison) {
    lines.push('');
    lines.push('COMPARACION_DOS_PERIODOS: codigo,indicador,unidades,T1,T2,delta_absoluto,delta_relativo_pct');
    for (const row of comparison.rows) {
      lines.push(
        [
          row.code,
          `"${row.label.replace(/"/g, '""')}"`,
          `"${row.units}"`,
          row.t1Value !== null ? row.t1Value.toFixed(4) : 'NA',
          row.t2Value !== null ? row.t2Value.toFixed(4) : 'NA',
          row.absDelta !== null ? row.absDelta.toFixed(4) : 'NA',
          row.relDeltaPct !== null ? row.relDeltaPct.toFixed(2) : 'NA',
        ].join(',')
      );
    }
  }

  return lines.join('\n');
}

export function exportLandscapePatchesCsv(result: LandscapeAnalysisResult): string {
  const headers = [
    'patch_id',
    'area_ha',
    'area_m2',
    'perimetro_m',
    'area_nucleo_ha',
    'area_borde_ha',
    'enn_vecino_cercano_m',
    'celdas',
    'centroide_lat',
    'centroide_lng',
  ];
  const rows = result.patches.map((p) => [
    p.id,
    p.areaHa.toFixed(5),
    p.areaSqM.toFixed(2),
    p.perimeterM.toFixed(2),
    p.coreAreaHa.toFixed(5),
    p.edgeAreaHa.toFixed(5),
    p.ennM !== null ? p.ennM.toFixed(2) : 'NA',
    p.cellCount,
    p.centroidLat.toFixed(6),
    p.centroidLng.toFixed(6),
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
