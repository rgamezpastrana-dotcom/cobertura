import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { jsPDF } from 'jspdf';
import {
  getInegiFeatureColor,
  INEGI_GENERALIZED_GROUP_MAP,
  resolveGeneralizedGroup,
} from '../config/inegiCatalog';
import { SPECTRAL_INDEX_MAP } from '../config/spectralIndices';
import type {
  ChangeAnalysisResult,
  ChangeMapMode,
  RasterSnapshot,
} from '../types/analysis';
import type { DynamicWorldRenderedOverlay } from '../types/dynamicWorld';
import type {
  CartographicLayoutConfig,
  ExportDpi,
  MapLayerChoice,
  PageOrientation,
  PaperDimensionSpec,
  PaperSize,
  VerifiedOutputDimensions,
} from '../types/export';
import type {
  LandscapeAnalysisResult,
  LandscapeMapMode,
  LandscapeRenderedOverlay,
} from '../types/landscape';
import type {
  HomologationRule,
  InegiVectorDataset,
  InegiVectorFeature,
} from '../types/mexicoVegetation';
import type {
  SpectralRasterLayer,
  SpectralRenderedOverlay,
} from '../types/spectral';
import { canvasToDpiPngBlob } from '../utils/pngDpi';
import {
  formatCategoryLabelWithCode,
  isOfficialThematicCode,
} from '../utils/thematicCode';
import { RASTER_NODATA } from './analysisService';
import {
  ADMINISTRATIVE_BOUNDARY_SYMBOLOGY,
  dissolveMunicipalitiesIntoStateBoundaries,
  fetchInegiMunicipalitiesForEntities,
  fetchInegiOfficialStatesForEntities,
  findOfficialIntersectingStates,
  findOfficialStatesInBbox,
  isPointInMexicoExtent,
  type DissolvedStateBoundary,
  type InegiMunicipalityFeature,
} from './aoiReportCartography';

export const PAPER_SPECS: Record<PaperSize, PaperDimensionSpec> = {
  a4: { id: 'a4', label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297 },
  letter: {
    id: 'letter',
    label: 'Carta / Letter (215.9 × 279.4 mm)',
    widthMm: 215.9,
    heightMm: 279.4,
  },
};

export function computeVerifiedOutputDimensions(
  paperSize: PaperSize,
  orientation: PageOrientation,
  dpi: ExportDpi
): VerifiedOutputDimensions {
  const base = PAPER_SPECS[paperSize];
  const widthMm = orientation === 'landscape' ? base.heightMm : base.widthMm;
  const heightMm = orientation === 'landscape' ? base.widthMm : base.heightMm;
  return {
    widthMm,
    heightMm,
    widthPx: Math.round((widthMm / 25.4) * dpi),
    heightPx: Math.round((heightMm / 25.4) * dpi),
    dpi,
  };
}

export interface CartographicLegendDiscrete {
  kind: 'discrete';
  title: string;
  items: Array<{ color: string; label: string }>;
}

export interface CartographicLegendGradient {
  kind: 'gradient';
  title: string;
  stops: Array<{ pos: number; color: string }>;
  minLabel: string;
  midLabel: string;
  maxLabel: string;
}

export type CartographicLegendSpec =
  | CartographicLegendDiscrete
  | CartographicLegendGradient;

export interface CartographicDataBundle {
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  snapshots: RasterSnapshot[];
  inegiDataset: InegiVectorDataset | null;
  inegiVisibleFeatures: InegiVectorFeature[];
  inegiViewMode: 'original' | 'generalized';
  inegiHomologationRules: HomologationRule[];
  dwOverlay: DynamicWorldRenderedOverlay | null;
  dwLegendItems: Array<{ color: string; label: string }>;
  changeResult: ChangeAnalysisResult | null;
  changeMapMode: ChangeMapMode;
  changeOverlay: { dataUrl: string; bounds: [[number, number], [number, number]] } | null;
  spectralLayer: SpectralRasterLayer | null;
  spectralOverlay: SpectralRenderedOverlay | null;
  landscapeResult: LandscapeAnalysisResult | null;
  landscapeMapMode: LandscapeMapMode;
  landscapeOverlay: LandscapeRenderedOverlay | null;
}

export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Exportación cancelada por el usuario.');
    err.name = 'AbortError';
    throw err;
  }
}

function loadDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('No fue posible decodificar la capa ráster interna.'));
    img.src = dataUrl;
  });
}

function renderSnapshotToOffscreenCanvas(
  snapshot: RasterSnapshot
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = snapshot.width;
  canvas.height = snapshot.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(snapshot.width, snapshot.height);
  const data = img.data;
  const rgbMap = new Map(snapshot.classes.map((c) => [c.code, c.rgb]));

  for (let i = 0; i < snapshot.values.length; i++) {
    const code = snapshot.values[i];
    if (code === RASTER_NODATA) continue;
    const rgb = rgbMap.get(code);
    if (!rgb) continue;
    const off = i * 4;
    data[off] = rgb[0];
    data[off + 1] = rgb[1];
    data[off + 2] = rgb[2];
    data[off + 3] = 245;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function pickNiceStep(spanDeg: number): number {
  const raw = spanDeg / 4.2;
  const candidates = [
    0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10,
  ];
  for (const c of candidates) {
    if (c >= raw) return c;
  }
  return 10;
}

function formatCoordTick(val: number, isLat: boolean, step: number): string {
  const dec = step < 0.05 ? 3 : step < 0.25 ? 2 : 1;
  const hemi = isLat ? (val >= 0 ? 'N' : 'S') : val >= 0 ? 'E' : 'O';
  return `${Math.abs(val).toFixed(dec)}°${hemi}`;
}

function pickNiceScaleBarMeters(maxMeters: number): number {
  const candidates = [
    50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000,
    100000, 200000, 500000,
  ];
  let best = candidates[0];
  for (const c of candidates) {
    if (c <= maxMeters) best = c;
  }
  return best;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawPolygonCoords(
  ctx: CanvasRenderingContext2D,
  rings: Position[][],
  project: (lng: number, lat: number) => [number, number]
) {
  for (const ring of rings) {
    if (ring.length < 2) continue;
    const [x0, y0] = project(ring[0][0], ring[0][1]);
    ctx.moveTo(x0, y0);
    for (let i = 1; i < ring.length; i++) {
      const [x, y] = project(ring[i][0], ring[i][1]);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

function resolveLegendForChoice(
  choice: MapLayerChoice,
  bundle: CartographicDataBundle
): CartographicLegendSpec {
  if (choice.kind === 'raster-snapshot') {
    const snap = bundle.snapshots.find((s) => s.id === choice.refId);
    if (snap) {
      const present = new Set<number>();
      for (let i = 0; i < snap.values.length; i++) {
        if (snap.values[i] !== RASTER_NODATA) present.add(snap.values[i]);
      }
      const items = snap.classes
        .filter((c) => present.size === 0 || present.has(c.code))
        .map((c) => ({ color: c.color, label: `${c.nameEs} (${c.code})` }));
      return { kind: 'discrete', title: 'Cobertura terrestre', items };
    }
  }

  if (choice.kind === 'inegi-vector' && bundle.inegiVisibleFeatures.length > 0) {
    const seen = new Map<string, string>();
    for (const f of bundle.inegiVisibleFeatures) {
      const p = f.properties;
      if (bundle.inegiViewMode === 'generalized') {
        const gId = resolveGeneralizedGroup(
          p.originalName,
          p.originalCode,
          bundle.inegiHomologationRules
        );
        const g = INEGI_GENERALIZED_GROUP_MAP[gId];
        if (g && !seen.has(g.nameEs)) seen.set(g.nameEs, g.color);
      } else {
        const label = formatCategoryLabelWithCode(
          p.originalName,
          p.originalCode,
          isOfficialThematicCode(p.originalCode),
          'suffix'
        );
        if (!seen.has(label)) {
          seen.set(
            label,
            getInegiFeatureColor(
              p.originalName,
              p.originalCode,
              p.condition,
              p.successionPhase,
              bundle.inegiHomologationRules
            )
          );
        }
      }
      if (seen.size >= 14) break;
    }
    return {
      kind: 'discrete',
      title: 'Vegetación y uso del suelo (INEGI)',
      items: Array.from(seen.entries()).map(([label, color]) => ({
        color,
        label,
      })),
    };
  }

  if (choice.kind === 'dynamic-world' && bundle.dwLegendItems.length > 0) {
    return {
      kind: 'discrete',
      title: 'Dynamic World V1',
      items: bundle.dwLegendItems,
    };
  }

  if (choice.kind === 'change-analysis' && bundle.changeResult) {
    const cr = bundle.changeResult;
    if (bundle.changeMapMode === 'persistence') {
      return {
        kind: 'discrete',
        title: 'Permanencia vs. cambio',
        items: [
          { color: '#2D6A4F', label: 'Permanencia (sin cambio)' },
          { color: '#C45B2C', label: 'Cambio de cobertura' },
        ],
      };
    }
    if (bundle.changeMapMode === 'transitions') {
      return {
        kind: 'discrete',
        title: 'Transiciones principales',
        items: [
          ...cr.topTransitionLegend.slice(0, 8).map((t) => ({
            color: t.color,
            label: t.label,
          })),
          { color: '#E0E8E2', label: 'Permanencia' },
        ],
      };
    }
    return {
      kind: 'discrete',
      title: 'Cambio de cobertura',
      items: [
        { color: '#C4281B', label: 'Pérdida de cobertura focal' },
        { color: '#1B4332', label: 'Ganancia de cobertura focal' },
        { color: '#D8E3DC', label: 'Permanencia / estable' },
      ],
    };
  }

  if (choice.kind === 'spectral-index' && bundle.spectralLayer) {
    const def = SPECTRAL_INDEX_MAP[bundle.spectralLayer.indexId];
    return {
      kind: 'gradient',
      title: `${def.id} (${bundle.spectralLayer.effectiveResolutionM} m)`,
      stops: def.colorStops.map((s) => ({ pos: s.position, color: s.hex })),
      minLabel: def.displayMin.toFixed(2),
      midLabel: ((def.displayMin + def.displayMax) / 2).toFixed(2),
      maxLabel: def.displayMax.toFixed(2),
    };
  }

  if (choice.kind === 'landscape-ecology' && bundle.landscapeResult) {
    const lr = bundle.landscapeResult;
    if (bundle.landscapeMapMode === 'isolation' && lr.metrics.ennMinM !== null && lr.metrics.ennMaxM !== null) {
      return {
        kind: 'gradient',
        title: 'Aislamiento espacial (ENN)',
        stops: [
          { pos: 0, color: '#1B7837' },
          { pos: 0.35, color: '#A6D96A' },
          { pos: 0.65, color: '#F4C430' },
          { pos: 0.85, color: '#E66101' },
          { pos: 1, color: '#99000D' },
        ],
        minLabel: `${lr.metrics.ennMinM.toFixed(0)} m`,
        midLabel: `${((lr.metrics.ennMinM + lr.metrics.ennMaxM) / 2).toFixed(0)} m`,
        maxLabel: `${lr.metrics.ennMaxM.toFixed(0)} m`,
      };
    }
    if (bundle.landscapeMapMode === 'edges') {
      return {
        kind: 'discrete',
        title: `Bordes (${lr.edgeDistanceM} m)`,
        items: [
          { color: '#C45B2C', label: `Zona de borde (≤ ${lr.edgeDistanceM} m)` },
          { color: '#2D6A4F', label: 'Interior / núcleo' },
          { color: '#EAEFEB', label: 'Matriz no-hábitat' },
        ],
      };
    }
    if (bundle.landscapeMapMode === 'core') {
      return {
        kind: 'discrete',
        title: `Áreas núcleo (> ${lr.edgeDistanceM} m)`,
        items: [
          { color: '#0F5132', label: 'Área núcleo' },
          { color: '#D9A05B', label: 'Franja de borde' },
          { color: '#EDF1EE', label: 'Matriz no-hábitat' },
        ],
      };
    }
    return {
      kind: 'discrete',
      title: `Parches (${lr.connectivity}-vecinos)`,
      items: [
        { color: '#1B4332', label: 'Parche mayor (#1)' },
        { color: '#40916C', label: 'Parches de hábitat' },
        { color: '#E5ECE7', label: 'Matriz no-hábitat' },
      ],
    };
  }

  return {
    kind: 'discrete',
    title: 'Elementos vectoriales',
    items: [
      {
        color: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.hex,
        label: 'Límite del área de estudio (WGS84)',
      },
    ],
  };
}

function resolveExtentBbox(
  choice: MapLayerChoice,
  bundle: CartographicDataBundle
): [number, number, number, number] {
  if (bundle.studyAreaFeature) {
    return turf.bbox(bundle.studyAreaFeature) as [number, number, number, number];
  }
  if (choice.kind === 'raster-snapshot') {
    const snap = bundle.snapshots.find((s) => s.id === choice.refId);
    if (snap) return snap.bbox;
  }
  if (choice.kind === 'spectral-index' && bundle.spectralLayer) {
    return bundle.spectralLayer.bbox;
  }
  if (choice.kind === 'landscape-ecology' && bundle.landscapeResult) {
    return bundle.landscapeResult.bbox;
  }
  if (choice.kind === 'change-analysis' && bundle.changeResult) {
    return bundle.changeResult.commonBbox;
  }
  if (choice.kind === 'inegi-vector' && bundle.inegiVisibleFeatures.length > 0) {
    return turf.bbox({
      type: 'FeatureCollection',
      features: bundle.inegiVisibleFeatures,
    }) as [number, number, number, number];
  }
  return [-102.5, 19.0, -98.5, 21.5];
}

/**
 * Renders a complete, CORS-safe, independent scientific cartographic composition
 * to an offscreen HTML5 Canvas at exact verifiable 150 or 300 DPI dimensions,
 * returning a PNG Blob with embedded `pHYs` DPI metadata and freeing canvas memory.
 */
export async function composeCartographicMapCanvasBlob(params: {
  config: CartographicLayoutConfig;
  choice: MapLayerChoice;
  bundle: CartographicDataBundle;
  overrideMunicipalities?: InegiMunicipalityFeature[];
  disableExternalBoundaryFetch?: boolean;
  onProgress?: (stage: string, percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; dims: VerifiedOutputDimensions }> {
  const {
    config,
    choice,
    bundle,
    overrideMunicipalities,
    disableExternalBoundaryFetch = false,
    onProgress,
    signal,
  } = params;
  const dims = computeVerifiedOutputDimensions(
    config.paperSize,
    config.orientation,
    config.dpi
  );

  checkAborted(signal);
  onProgress?.(
    `Preparando lienzo cartográfico (${dims.widthPx}×${dims.heightPx} px · ${dims.dpi} dpi)…`,
    12
  );
  await yieldToBrowser();

  const canvas = document.createElement('canvas');
  canvas.width = dims.widthPx;
  canvas.height = dims.heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el contexto gráfico 2D para exportar el mapa.');
  }

  let tempSnapshotCanvas: HTMLCanvasElement | null = null;

  try {
    const W = dims.widthPx;
    const H = dims.heightPx;
    const S = dims.dpi / 150; // 1.0 at 150 dpi, 2.0 at 300 dpi
    const ptToPx = dims.dpi / 72; // Exact typographic point-to-pixel ratio at export DPI
    const isLandscape = config.orientation === 'landscape';

    // 1. Paper white canvas + outer neatline
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    const margin = Math.round(44 * S);
    const innerX = margin;
    const innerY = margin;
    const innerW = W - margin * 2;
    const innerH = H - margin * 2;

    ctx.strokeStyle = '#1B4332';
    ctx.lineWidth = Math.max(1.5, 2 * S);
    ctx.strokeRect(innerX, innerY, innerW, innerH);

    // 2. Title Header Band
    const headerH = Math.round(92 * S);
    ctx.fillStyle = '#F4F6F4';
    ctx.fillRect(innerX + 1, innerY + 1, innerW - 2, headerH);
    ctx.strokeStyle = '#D6DFD8';
    ctx.lineWidth = Math.max(1, 1 * S);
    ctx.beginPath();
    ctx.moveTo(innerX, innerY + headerH);
    ctx.lineTo(innerX + innerW, innerY + headerH);
    ctx.stroke();

    const pad = Math.round(18 * S);
    ctx.fillStyle = '#1B4332';
    ctx.font = `700 ${Math.round(22 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(
      config.title.trim() || 'Mapa temático de cobertura terrestre',
      innerX + pad,
      innerY + Math.round(14 * S),
      innerW - pad * 2 - Math.round(180 * S)
    );

    ctx.fillStyle = '#4B5D51';
    ctx.font = `500 ${Math.round(13 * S)}px "Public Sans", system-ui, sans-serif`;
    const subParts = [
      `Área de estudio: ${config.studyAreaName || 'Sin definir'}`,
      `Periodo: ${config.periodLabel || choice.periodLabel}`,
    ];
    ctx.fillText(
      subParts.join('   ·   '),
      innerX + pad,
      innerY + Math.round(46 * S),
      innerW - pad * 2
    );

    ctx.fillStyle = '#6C7D72';
    ctx.font = `400 ${Math.round(11 * S)}px "IBM Plex Mono", monospace`;
    const authorPart = config.author.trim()
      ? `Autor: ${config.author.trim()}   ·   `
      : '';
    ctx.fillText(
      `${authorPart}Elaboración: ${config.elaborationDate}`,
      innerX + pad,
      innerY + Math.round(67 * S),
      innerW - pad * 2
    );

    // Right corner GeoCOVER branding
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1B4332';
    ctx.font = `700 ${Math.round(14 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText('GeoCOVER', innerX + innerW - pad, innerY + Math.round(16 * S));
    ctx.fillStyle = '#6C7D72';
    ctx.font = `400 ${Math.round(10 * S)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `${config.paperSize === 'a4' ? 'A4' : 'Carta'}`,
      innerX + innerW - pad,
      innerY + Math.round(35 * S)
    );
    ctx.textAlign = 'left';

    checkAborted(signal);
    onProgress?.('Proyectando geometría y capas temáticas (sin bloqueo CORS)…', 35);
    await yieldToBrowser();

    // 3. Layout Map Frame + Legend/Metadata Panel
    const bodyX = innerX;
    const bodyY = innerY + headerH;
    const bodyW = innerW;
    const bodyH = innerH - headerH;

    const coordGutter = Math.round(46 * S);
    let mapOuterX: number;
    let mapOuterY: number;
    let mapOuterW: number;
    let mapOuterH: number;
    let sideX: number;
    let sideY: number;
    let sideW: number;
    let sideH: number;

    if (isLandscape) {
      sideW = Math.round(bodyW * 0.27);
      mapOuterX = bodyX;
      mapOuterY = bodyY;
      mapOuterW = bodyW - sideW;
      mapOuterH = bodyH;
      sideX = bodyX + mapOuterW;
      sideY = bodyY;
      sideH = bodyH;
    } else {
      sideH = Math.round(bodyH * 0.29);
      mapOuterX = bodyX;
      mapOuterY = bodyY;
      mapOuterW = bodyW;
      mapOuterH = bodyH - sideH;
      sideX = bodyX;
      sideY = bodyY + mapOuterH;
      sideW = bodyW;
    }

    const frameX = mapOuterX + coordGutter;
    const frameY = mapOuterY + coordGutter;
    const frameW = mapOuterW - coordGutter * 2;
    const frameH = mapOuterH - coordGutter * 2;

    // Divider line between map area and legend panel
    ctx.strokeStyle = '#D6DFD8';
    ctx.lineWidth = Math.max(1, 1 * S);
    ctx.beginPath();
    if (isLandscape) {
      ctx.moveTo(sideX, sideY);
      ctx.lineTo(sideX, sideY + sideH);
    } else {
      ctx.moveTo(sideX, sideY);
      ctx.lineTo(sideX + sideW, sideY);
    }
    ctx.stroke();

    // Compute equirectangular cos(phi) metric-corrected viewport extent with 10% padding
    const rawBbox = resolveExtentBbox(choice, bundle);
    const rawSpanX = Math.max(0.005, rawBbox[2] - rawBbox[0]);
    const rawSpanY = Math.max(0.005, rawBbox[3] - rawBbox[1]);
    const padX = rawSpanX * 0.1;
    const padY = rawSpanY * 0.1;
    let viewW = rawBbox[0] - padX;
    let viewE = rawBbox[2] + padX;
    let viewS = Math.max(-85, rawBbox[1] - padY);
    let viewN = Math.min(85, rawBbox[3] + padY);

    const midLat = (viewS + viewN) / 2;
    const cosLat = Math.max(0.15, Math.cos((midLat * Math.PI) / 180));
    const geoRatio = ((viewE - viewW) * cosLat) / Math.max(1e-6, viewN - viewS);
    const frameRatio = frameW / Math.max(1, frameH);

    if (geoRatio > frameRatio) {
      const targetSpanLat = ((viewE - viewW) * cosLat) / frameRatio;
      const half = targetSpanLat / 2;
      viewS = Math.max(-85, midLat - half);
      viewN = Math.min(85, midLat + half);
    } else {
      const targetSpanLng = ((viewN - viewS) * frameRatio) / cosLat;
      const midLng = (viewW + viewE) / 2;
      const half = targetSpanLng / 2;
      viewW = midLng - half;
      viewE = midLng + half;
    }

    const project = (lng: number, lat: number): [number, number] => {
      const x = frameX + ((lng - viewW) / (viewE - viewW)) * frameW;
      const y = frameY + ((viewN - lat) / (viewN - viewS)) * frameH;
      return [x, y];
    };

    // Map Frame Background
    ctx.fillStyle = '#F7F9F7';
    ctx.fillRect(frameX, frameY, frameW, frameH);

    // Resolve official INEGI Marco Geoestadístico municipal & coincident dissolved state boundaries
    const viewBounds: [number, number, number, number] = [viewW, viewS, viewE, viewN];
    const centerLng = (viewW + viewE) / 2;
    const centerLat = (viewS + viewN) / 2;
    const visibleStates = findOfficialStatesInBbox(viewBounds);
    const intersectedStates = bundle.studyAreaFeature
      ? findOfficialIntersectingStates(bundle.studyAreaFeature)
      : [];
    const extentInMexico =
      visibleStates.length > 0 ||
      intersectedStates.length > 0 ||
      isPointInMexicoExtent(centerLng, centerLat);

    let exportMunicipalities: InegiMunicipalityFeature[] = [];
    let exportDissolvedStates: DissolvedStateBoundary[] = [];
    if (overrideMunicipalities && overrideMunicipalities.length > 0) {
      exportMunicipalities = overrideMunicipalities;
      exportDissolvedStates = dissolveMunicipalitiesIntoStateBoundaries(
        exportMunicipalities,
        viewBounds
      );
    } else if (extentInMexico) {
      const entityClaves = Array.from(
        new Set([
          ...intersectedStates.map((s) => s.properties.cve_ent),
          ...visibleStates.map((s) => s.properties.cve_ent),
        ])
      ).slice(0, 6);
      if (entityClaves.length > 0) {
        const [munRes, stateRes] = await Promise.all([
          fetchInegiMunicipalitiesForEntities({
            entityClaves,
            disableExternalFetch: disableExternalBoundaryFetch,
            signal,
          }),
          fetchInegiOfficialStatesForEntities({
            entityClaves,
            disableExternalFetch: disableExternalBoundaryFetch,
            signal,
          }),
        ]);
        exportMunicipalities = munRes.municipalities;
        const stateMap = new Map<string, DissolvedStateBoundary>();
        for (const st of stateRes.states) {
          stateMap.set(st.cve_ent, st);
        }
        if (exportMunicipalities.length > 0) {
          const missingMuns = exportMunicipalities.filter(
            (m) => !stateMap.has(m.cve_ent)
          );
          if (missingMuns.length > 0) {
            for (const st of dissolveMunicipalitiesIntoStateBoundaries(
              missingMuns,
              viewBounds
            )) {
              stateMap.set(st.cve_ent, st);
            }
          }
        }
        exportDissolvedStates = Array.from(stateMap.values());
      }
    }

    // Clip to map frame for layers + administrative boundaries + graticule
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX, frameY, frameW, frameH);
    ctx.clip();

    // Draw thematic layer (100% CORS-safe client memory rendering)
    const drawOverlayBounds = async (
      dataUrl: string,
      bounds: [[number, number], [number, number]]
    ) => {
      const imgEl = await loadDataUrlImage(dataUrl);
      const [x1, y1] = project(bounds[0][1], bounds[1][0]); // west, north
      const [x2, y2] = project(bounds[1][1], bounds[0][0]); // east, south
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(imgEl, x1, y1, x2 - x1, y2 - y1);
      ctx.imageSmoothingEnabled = true;
    };

    if (choice.kind === 'raster-snapshot') {
      const snap = bundle.snapshots.find((s) => s.id === choice.refId);
      if (snap) {
        tempSnapshotCanvas = renderSnapshotToOffscreenCanvas(snap);
        const [x1, y1] = project(snap.bbox[0], snap.bbox[3]);
        const [x2, y2] = project(snap.bbox[2], snap.bbox[1]);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tempSnapshotCanvas, x1, y1, x2 - x1, y2 - y1);
        ctx.imageSmoothingEnabled = true;
      }
    } else if (
      choice.kind === 'inegi-vector' &&
      bundle.inegiVisibleFeatures.length > 0
    ) {
      ctx.save();
      if (bundle.studyAreaFeature && bundle.inegiDataset?.clippedToStudyArea) {
        ctx.beginPath();
        if (bundle.studyAreaFeature.geometry.type === 'Polygon') {
          drawPolygonCoords(
            ctx,
            bundle.studyAreaFeature.geometry.coordinates,
            project
          );
        } else {
          for (const poly of bundle.studyAreaFeature.geometry.coordinates) {
            drawPolygonCoords(ctx, poly, project);
          }
        }
        ctx.clip('evenodd');
      }

      for (const f of bundle.inegiVisibleFeatures) {
        const p = f.properties;
        const fillColor =
          bundle.inegiViewMode === 'generalized'
            ? INEGI_GENERALIZED_GROUP_MAP[
                resolveGeneralizedGroup(
                  p.originalName,
                  p.originalCode,
                  bundle.inegiHomologationRules
                )
              ]?.color ?? '#6C7D72'
            : getInegiFeatureColor(
                p.originalName,
                p.originalCode,
                p.condition,
                p.successionPhase,
                bundle.inegiHomologationRules
              );

        const parts =
          f.geometry.type === 'Polygon'
            ? [f.geometry.coordinates]
            : f.geometry.coordinates;

        for (const polyRings of parts) {
          ctx.beginPath();
          drawPolygonCoords(ctx, polyRings, project);
          ctx.fillStyle = fillColor;
          ctx.globalAlpha = 0.85;
          ctx.fill('evenodd');
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#26382D';
          ctx.lineWidth = Math.max(0.5, 0.7 * S);
          ctx.stroke();
        }
      }
      ctx.restore();
    } else if (choice.kind === 'dynamic-world' && bundle.dwOverlay?.dataUrl) {
      await drawOverlayBounds(bundle.dwOverlay.dataUrl, bundle.dwOverlay.bounds);
    } else if (
      choice.kind === 'change-analysis' &&
      bundle.changeOverlay?.dataUrl
    ) {
      await drawOverlayBounds(
        bundle.changeOverlay.dataUrl,
        bundle.changeOverlay.bounds
      );
    } else if (
      choice.kind === 'spectral-index' &&
      bundle.spectralOverlay?.dataUrl
    ) {
      await drawOverlayBounds(
        bundle.spectralOverlay.dataUrl,
        bundle.spectralOverlay.bounds
      );
    } else if (
      choice.kind === 'landscape-ecology' &&
      bundle.landscapeOverlay?.dataUrl
    ) {
      await drawOverlayBounds(
        bundle.landscapeOverlay.dataUrl,
        bundle.landscapeOverlay.bounds
      );
    }

    checkAborted(signal);
    onProgress?.('Dibujando retícula, límite del AOI, escala y norte…', 62);
    await yieldToBrowser();

    // Subtle interior graticule grid
    const stepLng = pickNiceStep(viewE - viewW);
    const stepLat = pickNiceStep(viewN - viewS);
    const firstLng = Math.ceil(viewW / stepLng) * stepLng;
    const firstLat = Math.ceil(viewS / stepLat) * stepLat;

    ctx.strokeStyle = 'rgba(27, 67, 50, 0.16)';
    ctx.lineWidth = Math.max(0.6, 0.8 * S);
    ctx.setLineDash([4 * S, 4 * S]);

    for (let lng = firstLng; lng <= viewE; lng += stepLng) {
      const [x] = project(lng, viewN);
      ctx.beginPath();
      ctx.moveTo(x, frameY);
      ctx.lineTo(x, frameY + frameH);
      ctx.stroke();
    }
    for (let lat = firstLat; lat <= viewN; lat += stepLat) {
      const [, y] = project(viewW, lat);
      ctx.beginPath();
      ctx.moveTo(frameX, y);
      ctx.lineTo(frameX + frameW, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 3. Draw official INEGI municipal boundaries ABOVE thematic polygons (visible inside & outside AOI)
    //    Continuous solid line, #8C969C, 0.6 pt, 100% opacity, no fill
    if (exportMunicipalities.length > 0) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.rgbaCanvas;
      ctx.lineWidth = Math.max(
        0.6,
        ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.widthPt * ptToPx
      );
      for (const mun of exportMunicipalities) {
        if (
          mun.bbox[2] < viewW ||
          mun.bbox[0] > viewE ||
          mun.bbox[3] < viewS ||
          mun.bbox[1] > viewN
        ) {
          continue;
        }
        const parts =
          mun.geometry.type === 'Polygon'
            ? [mun.geometry.coordinates]
            : mun.geometry.coordinates;
        ctx.beginPath();
        for (const rings of parts) {
          drawPolygonCoords(ctx, rings, project);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Draw official INEGI state boundaries ABOVE municipal boundaries (visible inside & outside AOI)
    //    Continuous solid line, #475A60, 1.2 pt, 100% opacity, no fill
    if (exportDissolvedStates.length > 0) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.rgbaCanvas;
      ctx.lineWidth = Math.max(
        1.0,
        ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.widthPt * ptToPx
      );
      for (const st of exportDissolvedStates) {
        if (
          st.bbox[2] < viewW ||
          st.bbox[0] > viewE ||
          st.bbox[3] < viewS ||
          st.bbox[1] > viewN
        ) {
          continue;
        }
        const parts =
          st.geometry.type === 'Polygon'
            ? [st.geometry.coordinates]
            : st.geometry.coordinates;
        ctx.beginPath();
        for (const rings of parts) {
          drawPolygonCoords(ctx, rings, project);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Draw Study Area Vector Boundary on top (1.2 pt continuous dark red #B52B27, top visual hierarchy)
    if (bundle.studyAreaFeature) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (bundle.studyAreaFeature.geometry.type === 'Polygon') {
        drawPolygonCoords(ctx, bundle.studyAreaFeature.geometry.coordinates, project);
      } else {
        for (const poly of bundle.studyAreaFeature.geometry.coordinates) {
          drawPolygonCoords(ctx, poly, project);
        }
      }
      if (choice.kind === 'study-area-only') {
        ctx.fillStyle = 'rgba(181, 43, 39, 0.14)';
        ctx.fill('evenodd');
      }
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(
        2.0,
        ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.haloWidthPt * ptToPx
      );
      ctx.stroke();
      ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.hex;
      ctx.lineWidth = Math.max(
        1.3,
        ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.widthPt * ptToPx
      );
      ctx.stroke();
      ctx.restore();
    }

    // North Arrow (top-right inside map frame)
    const naBox = Math.round(46 * S);
    const naX = frameX + frameW - naBox - Math.round(14 * S);
    const naY = frameY + Math.round(14 * S);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(naX, naY, naBox, naBox + Math.round(12 * S));
    ctx.strokeStyle = '#B8C8BD';
    ctx.lineWidth = Math.max(1, 1 * S);
    ctx.strokeRect(naX, naY, naBox, naBox + Math.round(12 * S));

    const cx = naX + naBox / 2;
    const tipY = naY + Math.round(18 * S);
    const baseY = naY + naBox + Math.round(6 * S);
    const halfW = Math.round(10 * S);
    const notchY = baseY - Math.round(7 * S);

    // Left dark half of north arrow
    ctx.beginPath();
    ctx.moveTo(cx, tipY);
    ctx.lineTo(cx - halfW, baseY);
    ctx.lineTo(cx, notchY);
    ctx.closePath();
    ctx.fillStyle = '#1B4332';
    ctx.fill();

    // Right white half of north arrow
    ctx.beginPath();
    ctx.moveTo(cx, tipY);
    ctx.lineTo(cx + halfW, baseY);
    ctx.lineTo(cx, notchY);
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#1B4332';
    ctx.lineWidth = Math.max(1, 1.2 * S);
    ctx.stroke();

    ctx.fillStyle = '#1B4332';
    ctx.font = `700 ${Math.round(11 * S)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('N', cx, naY + Math.round(4 * S));
    ctx.textAlign = 'left';

    // Geodesic Metric Scale Bar (bottom-left inside map frame)
    const metersPerDegLng =
      111319.4908 * Math.cos((midLat * Math.PI) / 180);
    const frameSpanMeters = Math.max(10, (viewE - viewW) * metersPerDegLng);
    const barMeters = pickNiceScaleBarMeters(frameSpanMeters * 0.28);
    const barPx = Math.max(
      Math.round(60 * S),
      Math.round((barMeters / frameSpanMeters) * frameW)
    );
    const sbPadX = Math.round(12 * S);
    const sbPadY = Math.round(8 * S);
    const sbBoxW = barPx + sbPadX * 2 + Math.round(24 * S);
    const sbBoxH = Math.round(38 * S);
    const sbX = frameX + Math.round(14 * S);
    const sbY = frameY + frameH - sbBoxH - Math.round(14 * S);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fillRect(sbX, sbY, sbBoxW, sbBoxH);
    ctx.strokeStyle = '#B8C8BD';
    ctx.lineWidth = Math.max(1, 1 * S);
    ctx.strokeRect(sbX, sbY, sbBoxW, sbBoxH);

    const barStartX = sbX + sbPadX;
    const barY = sbY + sbPadY + Math.round(14 * S);
    const barH = Math.round(7 * S);
    const segCount = 4;
    const segW = barPx / segCount;

    for (let i = 0; i < segCount; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1B4332' : '#FFFFFF';
      ctx.fillRect(barStartX + i * segW, barY, segW, barH);
    }
    ctx.strokeStyle = '#1B4332';
    ctx.lineWidth = Math.max(1, 1 * S);
    ctx.strokeRect(barStartX, barY, barPx, barH);

    const useKm = barMeters >= 1000;
    const totalLabel = useKm
      ? `${(barMeters / 1000).toLocaleString('es-MX')} km`
      : `${barMeters} m`;
    const halfLabel = useKm
      ? `${(barMeters / 2000).toLocaleString('es-MX')}`
      : `${barMeters / 2}`;

    ctx.fillStyle = '#17231B';
    ctx.font = `600 ${Math.round(9.5 * S)}px "IBM Plex Mono", monospace`;
    ctx.textBaseline = 'top';
    ctx.fillText('0', barStartX, sbY + Math.round(7 * S));
    ctx.textAlign = 'center';
    ctx.fillText(halfLabel, barStartX + barPx / 2, sbY + Math.round(7 * S));
    ctx.textAlign = 'right';
    ctx.fillText(
      totalLabel,
      barStartX + barPx + Math.round(14 * S),
      sbY + Math.round(7 * S)
    );
    ctx.textAlign = 'left';

    ctx.restore(); // End map frame clip

    // Crisp map frame border + Perimeter Coordinate Ticks & Labels
    ctx.strokeStyle = '#1B4332';
    ctx.lineWidth = Math.max(1.2, 1.4 * S);
    ctx.strokeRect(frameX, frameY, frameW, frameH);

    const tickLen = Math.round(6 * S);
    ctx.font = `500 ${Math.round(9.5 * S)}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#33463A';
    ctx.strokeStyle = '#1B4332';
    ctx.lineWidth = Math.max(1, 1 * S);

    // Top & Bottom Longitude labels
    ctx.textAlign = 'center';
    for (let lng = firstLng; lng <= viewE; lng += stepLng) {
      const [x] = project(lng, viewN);
      if (x < frameX + 20 * S || x > frameX + frameW - 20 * S) continue;
      const lbl = formatCoordTick(lng, false, stepLng);

      ctx.beginPath();
      ctx.moveTo(x, frameY);
      ctx.lineTo(x, frameY - tickLen);
      ctx.moveTo(x, frameY + frameH);
      ctx.lineTo(x, frameY + frameH + tickLen);
      ctx.stroke();

      ctx.textBaseline = 'bottom';
      ctx.fillText(lbl, x, frameY - tickLen - Math.round(3 * S));
      ctx.textBaseline = 'top';
      ctx.fillText(lbl, x, frameY + frameH + tickLen + Math.round(3 * S));
    }

    // Left & Right Latitude labels (rotated 90° cleanly along gutters)
    for (let lat = firstLat; lat <= viewN; lat += stepLat) {
      const [, y] = project(viewW, lat);
      if (y < frameY + 20 * S || y > frameY + frameH - 20 * S) continue;
      const lbl = formatCoordTick(lat, true, stepLat);

      ctx.beginPath();
      ctx.moveTo(frameX, y);
      ctx.lineTo(frameX - tickLen, y);
      ctx.moveTo(frameX + frameW, y);
      ctx.lineTo(frameX + frameW + tickLen, y);
      ctx.stroke();

      ctx.save();
      ctx.translate(frameX - tickLen - Math.round(4 * S), y);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(lbl, 0, 0);
      ctx.restore();

      ctx.save();
      ctx.translate(frameX + frameW + tickLen + Math.round(4 * S), y);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(lbl, 0, 0);
      ctx.restore();
    }

    // 4. Legend & Technical Metadata Panel
    const legend = resolveLegendForChoice(choice, bundle);
    const sPad = Math.round(16 * S);

    if (isLandscape) {
      let curY = sideY + sPad;
      const colW = sideW - sPad * 2;

      ctx.fillStyle = '#1B4332';
      ctx.font = `700 ${Math.round(12.5 * S)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('LEYENDA TEMÁTICA', sideX + sPad, curY);
      curY += Math.round(18 * S);

      ctx.fillStyle = '#4B5D51';
      ctx.font = `600 ${Math.round(11 * S)}px "Public Sans", sans-serif`;
      ctx.fillText(legend.title, sideX + sPad, curY, colW);
      curY += Math.round(18 * S);

      if (legend.kind === 'gradient') {
        const grad = ctx.createLinearGradient(
          sideX + sPad,
          0,
          sideX + sPad + colW,
          0
        );
        for (const st of legend.stops) grad.addColorStop(st.pos, st.color);
        ctx.fillStyle = grad;
        ctx.fillRect(sideX + sPad, curY, colW, Math.round(14 * S));
        ctx.strokeStyle = '#9EB0A3';
        ctx.strokeRect(sideX + sPad, curY, colW, Math.round(14 * S));
        curY += Math.round(18 * S);

        ctx.fillStyle = '#17231B';
        ctx.font = `500 ${Math.round(10 * S)}px "IBM Plex Mono", monospace`;
        ctx.fillText(legend.minLabel, sideX + sPad, curY);
        ctx.textAlign = 'center';
        ctx.fillText(legend.midLabel, sideX + sPad + colW / 2, curY);
        ctx.textAlign = 'right';
        ctx.fillText(legend.maxLabel, sideX + sPad + colW, curY);
        ctx.textAlign = 'left';
        curY += Math.round(22 * S);
      } else {
        const sw = Math.round(13 * S);
        const rowH = Math.round(18 * S);
        const maxItems = Math.min(legend.items.length, 16);
        for (let i = 0; i < maxItems; i++) {
          const item = legend.items[i];
          ctx.fillStyle = item.color;
          ctx.fillRect(sideX + sPad, curY + Math.round(1 * S), sw, sw);
          ctx.strokeStyle = 'rgba(0,0,0,0.22)';
          ctx.strokeRect(sideX + sPad, curY + Math.round(1 * S), sw, sw);

          ctx.fillStyle = '#17231B';
          ctx.font = `400 ${Math.round(10.5 * S)}px "Public Sans", sans-serif`;
          ctx.fillText(
            item.label,
            sideX + sPad + sw + Math.round(8 * S),
            curY + Math.round(1 * S),
            colW - sw - Math.round(8 * S)
          );
          curY += rowH;
        }
      }

      // Study Area & Administrative Boundary symbol rows
      const sw = Math.round(13 * S);
      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.hex;
      ctx.lineWidth = Math.max(
        1.4,
        ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.widthPt * ptToPx
      );
      ctx.strokeRect(sideX + sPad, curY + Math.round(2 * S), sw, sw);
      ctx.fillStyle = '#17231B';
      ctx.font = `500 ${Math.round(10.5 * S)}px "Public Sans", sans-serif`;
      ctx.fillText(
        'Límite del área de estudio',
        sideX + sPad + sw + Math.round(8 * S),
        curY + Math.round(2 * S),
        colW - sw - Math.round(8 * S)
      );
      curY += Math.round(20 * S);

      const metaThresholdY = sideY + sideH - Math.round(255 * S);
      if (exportDissolvedStates.length > 0 && curY + Math.round(18 * S) <= metaThresholdY) {
        const lyMid = curY + Math.round(7 * S);
        ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.hex;
        ctx.lineWidth = Math.max(
          1.0,
          ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.widthPt * ptToPx
        );
        ctx.beginPath();
        ctx.moveTo(sideX + sPad, lyMid);
        ctx.lineTo(sideX + sPad + sw, lyMid);
        ctx.stroke();
        ctx.fillStyle = '#17231B';
        ctx.font = `400 ${Math.round(10 * S)}px "Public Sans", sans-serif`;
        ctx.fillText(
          'Límite estatal (INEGI)',
          sideX + sPad + sw + Math.round(8 * S),
          curY + Math.round(1 * S),
          colW - sw - Math.round(8 * S)
        );
        curY += Math.round(16 * S);
      }

      if (exportMunicipalities.length > 0 && curY + Math.round(18 * S) <= metaThresholdY) {
        const lyMid = curY + Math.round(7 * S);
        ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.rgbaCanvas;
        ctx.lineWidth = Math.max(
          0.7,
          ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.widthPt * ptToPx
        );
        ctx.beginPath();
        ctx.moveTo(sideX + sPad, lyMid);
        ctx.lineTo(sideX + sPad + sw, lyMid);
        ctx.stroke();
        ctx.fillStyle = '#17231B';
        ctx.font = `400 ${Math.round(10 * S)}px "Public Sans", sans-serif`;
        ctx.fillText(
          'Límite municipal (INEGI)',
          sideX + sPad + sw + Math.round(8 * S),
          curY + Math.round(1 * S),
          colW - sw - Math.round(8 * S)
        );
        curY += Math.round(16 * S);
      }
      ctx.restore();
      curY += Math.round(6 * S);

      // Metadata section anchored cleanly below divider
      const metaStartY = Math.max(curY, sideY + sideH - Math.round(255 * S));
      ctx.strokeStyle = '#D6DFD8';
      ctx.lineWidth = Math.max(1, 1 * S);
      ctx.beginPath();
      ctx.moveTo(sideX + sPad, metaStartY);
      ctx.lineTo(sideX + sideW - sPad, metaStartY);
      ctx.stroke();

      let my = metaStartY + Math.round(12 * S);
      ctx.fillStyle = '#1B4332';
      ctx.font = `700 ${Math.round(11.5 * S)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText('METADATOS CARTOGRÁFICOS', sideX + sPad, my);
      my += Math.round(18 * S);

      const metaItems: Array<[string, string]> = [
        ['Fuente:', config.sourceOverride.trim() || choice.sourceAttribution],
        [
          'Resolución / Escala:',
          config.resolutionOverride.trim() || choice.resolutionOrScale,
        ],
        ['Sistema de referencia:', config.crsLabel],
        ['Periodo:', config.periodLabel || choice.periodLabel],
        ...(config.author.trim()
          ? ([['Autor:', config.author.trim()]] as Array<[string, string]>)
          : []),
        ['Fecha elaboración:', config.elaborationDate],
      ];

      for (const [k, v] of metaItems) {
        ctx.fillStyle = '#4B5D51';
        ctx.font = `600 ${Math.round(9.5 * S)}px "Public Sans", sans-serif`;
        ctx.fillText(k, sideX + sPad, my);
        my += Math.round(12 * S);

        ctx.fillStyle = '#17231B';
        ctx.font = `400 ${Math.round(9.5 * S)}px "Public Sans", sans-serif`;
        const lines = wrapTextLines(ctx, v, colW).slice(0, 2);
        for (const ln of lines) {
          ctx.fillText(ln, sideX + sPad, my);
          my += Math.round(12 * S);
        }
        my += Math.round(4 * S);
      }
    } else {
      // Portrait bottom panel split into 2 columns: Left = Legend, Right = Metadata
      const leftW = Math.round(sideW * 0.52);
      const rightX = sideX + leftW;
      const rightW = sideW - leftW;

      ctx.strokeStyle = '#D6DFD8';
      ctx.lineWidth = Math.max(1, 1 * S);
      ctx.beginPath();
      ctx.moveTo(rightX, sideY + sPad);
      ctx.lineTo(rightX, sideY + sideH - sPad);
      ctx.stroke();

      let ly = sideY + sPad;
      const lColW = leftW - sPad * 2;
      ctx.fillStyle = '#1B4332';
      ctx.font = `700 ${Math.round(12 * S)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`LEYENDA · ${legend.title}`, sideX + sPad, ly, lColW);
      ly += Math.round(20 * S);

      if (legend.kind === 'gradient') {
        const grad = ctx.createLinearGradient(
          sideX + sPad,
          0,
          sideX + sPad + lColW,
          0
        );
        for (const st of legend.stops) grad.addColorStop(st.pos, st.color);
        ctx.fillStyle = grad;
        ctx.fillRect(sideX + sPad, ly, lColW, Math.round(14 * S));
        ctx.strokeStyle = '#9EB0A3';
        ctx.strokeRect(sideX + sPad, ly, lColW, Math.round(14 * S));
        ly += Math.round(18 * S);

        ctx.fillStyle = '#17231B';
        ctx.font = `500 ${Math.round(10 * S)}px "IBM Plex Mono", monospace`;
        ctx.fillText(legend.minLabel, sideX + sPad, ly);
        ctx.textAlign = 'center';
        ctx.fillText(legend.midLabel, sideX + sPad + lColW / 2, ly);
        ctx.textAlign = 'right';
        ctx.fillText(legend.maxLabel, sideX + sPad + lColW, ly);
        ctx.textAlign = 'left';
      } else {
        const sw = Math.round(12 * S);
        const halfCol = Math.floor(lColW / 2) - Math.round(6 * S);
        const maxItems = Math.min(legend.items.length, 14);
        for (let i = 0; i < maxItems; i++) {
          const col = i >= 7 ? 1 : 0;
          const row = i % 7;
          const ix = sideX + sPad + col * (halfCol + Math.round(12 * S));
          const iy = ly + row * Math.round(18 * S);
          const item = legend.items[i];
          ctx.fillStyle = item.color;
          ctx.fillRect(ix, iy + 1, sw, sw);
          ctx.strokeStyle = 'rgba(0,0,0,0.22)';
          ctx.strokeRect(ix, iy + 1, sw, sw);
          ctx.fillStyle = '#17231B';
          ctx.font = `400 ${Math.round(9.8 * S)}px "Public Sans", sans-serif`;
          ctx.fillText(
            item.label,
            ix + sw + Math.round(6 * S),
            iy + 1,
            halfCol - sw - Math.round(6 * S)
          );
        }
      }

      // Right Metadata Column
      let my = sideY + sPad;
      const rColW = rightW - sPad * 2;
      ctx.fillStyle = '#1B4332';
      ctx.font = `700 ${Math.round(12 * S)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText('METADATOS CARTOGRÁFICOS', rightX + sPad, my);
      my += Math.round(20 * S);

      const metaRows: Array<[string, string]> = [
        ['Fuente:', config.sourceOverride.trim() || choice.sourceAttribution],
        [
          'Resolución / Escala:',
          config.resolutionOverride.trim() || choice.resolutionOrScale,
        ],
        ['CRS:', config.crsLabel],
        ['Periodo:', config.periodLabel || choice.periodLabel],
        ...(config.author.trim()
          ? ([['Autor:', config.author.trim()]] as Array<[string, string]>)
          : []),
        ['Elaboración:', config.elaborationDate],
      ];

      for (const [k, v] of metaRows) {
        ctx.fillStyle = '#4B5D51';
        ctx.font = `600 ${Math.round(9.5 * S)}px "Public Sans", sans-serif`;
        const kw = ctx.measureText(`${k} `).width;
        ctx.fillText(k, rightX + sPad, my);
        ctx.fillStyle = '#17231B';
        ctx.font = `400 ${Math.round(9.5 * S)}px "Public Sans", sans-serif`;
        ctx.fillText(v, rightX + sPad + kw, my, Math.max(40, rColW - kw));
        my += Math.round(15 * S);
      }
    }

    checkAborted(signal);
    onProgress?.(
      `Codificando PNG con metadatos verificables (${dims.dpi} dpi)…`,
      85
    );
    await yieldToBrowser();

    const blob = await canvasToDpiPngBlob(canvas, dims.dpi);
    onProgress?.('Composición cartográfica lista.', 100);
    return { blob, dims };
  } finally {
    // Explicit GPU & RAM memory release after export
    canvas.width = 0;
    canvas.height = 0;
    if (tempSnapshotCanvas) {
      tempSnapshotCanvas.width = 0;
      tempSnapshotCanvas.height = 0;
    }
  }
}

/**
 * Generates a print-ready Cartographic Map PDF (A4 or Letter, Portrait or Landscape)
 * embedding the exact 150 or 300 DPI composition with verifiable physical dimensions.
 */
export async function composeCartographicMapPdfBlob(params: {
  config: CartographicLayoutConfig;
  choice: MapLayerChoice;
  bundle: CartographicDataBundle;
  onProgress?: (stage: string, percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; dims: VerifiedOutputDimensions }> {
  const { config, onProgress, signal } = params;
  const { blob: pngBlob, dims } = await composeCartographicMapCanvasBlob({
    ...params,
    onProgress: (stage, pct) => onProgress?.(stage, Math.round(pct * 0.85)),
  });

  checkAborted(signal);
  onProgress?.('Empaquetando mapa en documento PDF…', 92);
  await yieldToBrowser();

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new Error('Error al convertir imagen cartográfica para PDF.'));
    reader.readAsDataURL(pngBlob);
  });

  const doc = new jsPDF({
    orientation: config.orientation,
    unit: 'mm',
    format: config.paperSize,
    compress: true,
  });

  doc.setProperties({
    title: config.title || 'Mapa GeoCOVER',
    subject: `Cartografía temática — ${config.studyAreaName}`,
    author: config.author || 'GeoCOVER',
    creator: 'GeoCOVER — Vegetación, uso del suelo y dinámica de la cobertura terrestre',
  });

  doc.addImage(
    dataUrl,
    'PNG',
    0,
    0,
    dims.widthMm,
    dims.heightMm,
    undefined,
    'FAST'
  );

  const pdfBlob = doc.output('blob');
  onProgress?.('Mapa PDF listo.', 100);
  return { blob: pdfBlob, dims };
}
