import * as turf from '@turf/turf';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import type { jsPDF } from 'jspdf';
import {
  INEGI_MGEE_2025_METADATA,
  INEGI_MGEE_2025_STATES,
  type InegiStateGeometryFeature,
  type MexicoGeographicReferencePoint,
} from '../data/inegiMexicoStates';
import type {
  AoiReportDpi,
  AoiReportMapAssets,
  AoiReportMapMode,
  AoiReportSnapshot,
} from '../types/aoiReport';
import { RASTER_NODATA } from './analysisService';
import { hexToRgb } from './aoiReportCharts';
import {
  ADMINISTRATIVE_BOUNDARY_SYMBOLOGY,
  buildProjectedViewport,
  createMexicoNationalEquirectangularProjection,
  createWebMercatorProjection,
  dissolveMunicipalitiesIntoStateBoundaries,
  fetchInegiMunicipalitiesForEntities,
  fetchInegiOfficialStatesForEntities,
  findOfficialIntersectingStates,
  findOfficialStatesInBbox,
  formatScaleDistance,
  getNationalMexicoOuterContour,
  INEGI_MGEE_API_URL,
  isPointInMexicoExtent,
  NATIONAL_MEXICO_BBOX,
  pickNiceScaleMeters,
  PT_TO_MM,
  resolveBoundaryLineStyle,
  selectAppropriateProjectedCrs,
  selectReferenceToponymyForExtent,
  WEB_MERCATOR_LABEL,
  WGS84_GEOGRAPHIC_LABEL,
  type DissolvedStateBoundary,
  type InegiMunicipalityFeature,
  type ProjectedViewport,
  type ResolvedBoundaryLineStyle,
} from './aoiReportCartography';
import { yieldToBrowser } from './cartographicExport';

export { formatScaleDistance, pickNiceScaleMeters };

const MAX_CANVAS_SIDE_PX = 4096;
const MAX_CANVAS_PIXELS = 14_000_000; // ~56 MB RGBA ceiling to prevent browser OOM at 600 DPI
const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const OPENFREEMAP_PROVIDER_NAME = 'OpenFreeMap / OpenStreetMap';
const OPENFREEMAP_ATTRIBUTION =
  '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors';
const OPENFREEMAP_TIMEOUT_MS = 9000;

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Generación del informe PDF cancelada por el usuario.');
    err.name = 'AbortError';
    throw err;
  }
}

export function lngToMercX(lng: number): number {
  return (lng + 180) / 360;
}

export function latToMercY(lat: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function pickNiceCoordStep(spanDeg: number, maxTicks = 4): number {
  const raw = Math.max(1e-4, spanDeg / maxTicks);
  const candidates = [
    0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 3, 5, 10,
  ];
  for (const c of candidates) {
    if (c >= raw) return c;
  }
  return 10;
}

function formatCoordTick(val: number, isLat: boolean, step: number): string {
  const dec = step < 0.02 ? 3 : step < 0.25 ? 2 : step < 1 ? 1 : 0;
  const hemi = isLat ? (val >= 0 ? 'N' : 'S') : val >= 0 ? 'E' : 'O';
  return `${Math.abs(val).toFixed(dec)}°${hemi}`;
}

/**
 * Computes safe pixel dimensions for a cartographic frame given its physical size
 * on the PDF page (mm) and target DPI (150, 300, or 600), keeping memory under safe caps.
 */
export function computeSafeMapCanvasDimensions(
  targetWidthMm: number,
  targetHeightMm: number,
  requestedDpi: AoiReportDpi
): { widthPx: number; heightPx: number; effectiveDpi: number } {
  let widthPx = Math.max(400, Math.round((targetWidthMm / 25.4) * requestedDpi));
  let heightPx = Math.max(300, Math.round((targetHeightMm / 25.4) * requestedDpi));

  let scale = 1;
  const maxSide = Math.max(widthPx, heightPx);
  if (maxSide > MAX_CANVAS_SIDE_PX) {
    scale = Math.min(scale, MAX_CANVAS_SIDE_PX / maxSide);
  }
  const pixels = widthPx * heightPx * scale * scale;
  if (pixels > MAX_CANVAS_PIXELS) {
    scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  }

  widthPx = Math.max(400, Math.round(widthPx * scale));
  heightPx = Math.max(300, Math.round(heightPx * scale));
  const effectiveDpi = Math.round(requestedDpi * scale);

  return { widthPx, heightPx, effectiveDpi };
}

function releaseCanvas(canvas: HTMLCanvasElement) {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore cleanup errors
  }
}

function safeCanvasToDataUrl(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.94
): string | null {
  try {
    return canvas.toDataURL(mimeType, quality);
  } catch {
    return null;
  }
}

function traceRingsOnCanvas(
  ctx: CanvasRenderingContext2D,
  rings: Position[][],
  project: (lng: number, lat: number) => [number, number]
) {
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    let started = false;
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      const [x, y] = project(pt[0], pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    if (started) {
      ctx.closePath();
    }
  }
}

function tracePolygonPathOnCanvas(
  ctx: CanvasRenderingContext2D,
  geom: Polygon | MultiPolygon,
  project: (lng: number, lat: number) => [number, number]
) {
  const polygons =
    geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const rings of polygons) {
    traceRingsOnCanvas(ctx, rings, project);
  }
}

/**
 * Checks whether a captured basemap canvas contains genuine cartographic variation
 * (rejecting all-white, all-transparent, or single-color error placeholders).
 */
function hasValidBasemapImageContent(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  try {
    const sampleW = Math.min(64, canvas.width);
    const sampleH = Math.min(64, canvas.height);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let nonEmpty = 0;
    let firstR = -1;
    let firstG = -1;
    let firstB = -1;
    let distinctCount = 0;
    for (let i = 0; i < data.length; i += 16) {
      const a = data[i + 3];
      if (a < 10) continue;
      nonEmpty++;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (firstR === -1) {
        firstR = r;
        firstG = g;
        firstB = b;
      } else if (
        Math.abs(r - firstR) + Math.abs(g - firstG) + Math.abs(b - firstB) >
        14
      ) {
        distinctCount++;
      }
    }
    return nonEmpty > 20 && distinctCount > 5;
  } catch {
    return false;
  }
}

/**
 * Renders an OpenFreeMap vector basemap (no API key required) using MapLibre GL JS
 * inside an offscreen container with preserveDrawingBuffer:true.
 * Strictly returns null (never error tiles) if WebGL or OpenFreeMap is unavailable.
 */
async function renderOpenFreeMapBasemapCanvas(params: {
  widthPx: number;
  heightPx: number;
  geoBounds: [number, number, number, number]; // [west, south, east, north]
  signal?: AbortSignal;
}): Promise<HTMLCanvasElement | null> {
  const { widthPx, heightPx, geoBounds, signal } = params;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  checkAborted(signal);

  // Verify WebGL support cleanly before attempting MapLibre mount
  const probeCanvas = document.createElement('canvas');
  const gl =
    probeCanvas.getContext('webgl2') ||
    probeCanvas.getContext('webgl') ||
    probeCanvas.getContext('experimental-webgl');
  releaseCanvas(probeCanvas);
  if (!gl) return null;

  // Cap MapLibre WebGL internal resolution to safe GPU size while keeping crisp output
  const glScale = Math.min(1, 2048 / Math.max(widthPx, heightPx));
  const glW = Math.max(320, Math.round(widthPx * glScale));
  const glH = Math.max(240, Math.round(heightPx * glScale));

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '-10000px';
  container.style.width = `${glW}px`;
  container.style.height = `${glH}px`;
  container.style.pointerEvents = 'none';
  container.style.opacity = '0';
  document.body.appendChild(container);

  let mapInstance: { remove: () => void; getCanvas: () => HTMLCanvasElement } | null =
    null;

  try {
    const maplibregl = await import('maplibre-gl');
    const MapCtor = maplibregl.Map;
    if (!MapCtor) return null;

    const captured = await new Promise<HTMLCanvasElement | null>((resolve) => {
      let settled = false;
      const finish = (canvas: HTMLCanvasElement | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(canvas);
      };

      const onAbort = () => finish(null);
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = window.setTimeout(() => finish(null), OPENFREEMAP_TIMEOUT_MS);

      const map = new MapCtor({
        container,
        style: OPENFREEMAP_STYLE_URL,
        bounds: [
          [geoBounds[0], geoBounds[1]],
          [geoBounds[2], geoBounds[3]],
        ],
        fitBoundsOptions: { padding: 0, animate: false },
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true,
        },
      });
      mapInstance = map;

      map.on('error', () => {
        // Ignore transient tile warnings; fatal failure handled by timeout/pixel check
      });

      map.once('idle', () => {
        try {
          const src = map.getCanvas();
          const out = document.createElement('canvas');
          out.width = widthPx;
          out.height = heightPx;
          const octx = out.getContext('2d');
          if (!octx) {
            releaseCanvas(out);
            finish(null);
            return;
          }
          octx.drawImage(src, 0, 0, widthPx, heightPx);
          if (!hasValidBasemapImageContent(out)) {
            releaseCanvas(out);
            finish(null);
            return;
          }
          finish(out);
        } catch {
          finish(null);
        }
      });
    });

    return captured;
  } catch {
    return null;
  } finally {
    try {
      const cleanupTarget = mapInstance as { remove: () => void } | null;
      cleanupTarget?.remove();
    } catch {
      // Ignore WebGL teardown error
    }
    try {
      container.remove();
    } catch {
      // Ignore DOM cleanup error
    }
  }
}

export interface PreparedCartographyBundle {
  mapAssets: AoiReportMapAssets;
  intersectedStates: InegiStateGeometryFeature[];
  intersectedStateClaveSet: Set<string>;
  municipalities: InegiMunicipalityFeature[];
  dissolvedStateBoundaries: DissolvedStateBoundary[];
  thematicToponymy: MexicoGeographicReferencePoint[];
  thematicProjectionSpec: ReturnType<typeof selectAppropriateProjectedCrs>;
  nationalProjectionSpec: ReturnType<typeof createMexicoNationalEquirectangularProjection>;
  isInMexico: boolean;
  includeStateBoundaries: boolean;
  includeMunicipalBoundaries: boolean;
  municipalBoundaryStyle: ResolvedBoundaryLineStyle;
  stateBoundaryStyle: ResolvedBoundaryLineStyle;
  includeGeographicLabels: boolean;
}

/**
 * Prepares all geographic layers, official INEGI Marco Geoestadístico (dic. 2025)
 * municipal & state boundaries, cartographic projections, and optional high-DPI canvas
 * (Mode C basemap or Raster snapshots). Mode A & Mode B use crisp native PDF vectors.
 *
 * Official INEGI `mgem/{cve_ent}` and `mgee/{cve_ent}` are retrieved in parallel from
 * the exact same INEGI Marco Geoestadístico (dic. 2025) edition, guaranteeing 100%
 * geometric coincidence without substituting approximate geometries. If an official
 * source is unreachable, an explicit warning is reported in `administrativeBoundaryWarning`.
 */
export async function prepareAoiCartographicComposition(params: {
  snapshot: AoiReportSnapshot;
  thematicWidthMm: number;
  thematicHeightMm: number;
  nationalWidthMm: number;
  nationalHeightMm: number;
  dpi: AoiReportDpi;
  mapMode: AoiReportMapMode;
  includeStateBoundaries: boolean;
  includeMunicipalBoundaries: boolean;
  municipalBoundaryColor?: string;
  municipalBoundaryWidthPt?: number;
  municipalBoundaryOpacity?: number;
  stateBoundaryColor?: string;
  stateBoundaryWidthPt?: number;
  stateBoundaryOpacity?: number;
  includeGeographicLabels: boolean;
  includeLocatorMap: boolean;
  disableExternalBasemap?: boolean;
  overrideMunicipalities?: InegiMunicipalityFeature[];
  signal?: AbortSignal;
  onProgress?: (stage: string) => void;
}): Promise<PreparedCartographyBundle> {
  const {
    snapshot,
    thematicWidthMm,
    thematicHeightMm,
    nationalWidthMm,
    nationalHeightMm,
    dpi,
    mapMode,
    includeStateBoundaries,
    includeMunicipalBoundaries,
    municipalBoundaryColor,
    municipalBoundaryWidthPt,
    municipalBoundaryOpacity,
    stateBoundaryColor,
    stateBoundaryWidthPt,
    stateBoundaryOpacity,
    includeGeographicLabels,
    disableExternalBasemap = false,
    overrideMunicipalities,
    signal,
    onProgress,
  } = params;

  const municipalBoundaryStyle = resolveBoundaryLineStyle({
    colorHex: municipalBoundaryColor,
    widthPt: municipalBoundaryWidthPt,
    opacity: municipalBoundaryOpacity,
    fallback: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal,
  });
  const stateBoundaryStyle = resolveBoundaryLineStyle({
    colorHex: stateBoundaryColor,
    widthPt: stateBoundaryWidthPt,
    opacity: stateBoundaryOpacity,
    fallback: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state,
  });

  checkAborted(signal);
  const { widthPx, heightPx, effectiveDpi } = computeSafeMapCanvasDimensions(
    thematicWidthMm,
    thematicHeightMm,
    dpi
  );

  // 1. Identify exact official INEGI 2025 states intersecting the AOI (dynamic for ANY Mexican AOI)
  const intersectedStates = findOfficialIntersectingStates(
    snapshot.studyAreaFeature
  );
  const intersectedEntityClaves = intersectedStates.map(
    (s) => s.properties.cve_ent
  );
  const intersectedEntityNames = intersectedStates.map(
    (s) => s.properties.nomgeo
  );
  const intersectedStateClaveSet = new Set(intersectedEntityClaves);

  const [cLat, cLng] = snapshot.centroidLatLng;
  const isInMexico =
    intersectedStates.length > 0 || isPointInMexicoExtent(cLng, cLat);

  // 2. Select cartographic projections
  const nationalProjectionSpec = createMexicoNationalEquirectangularProjection();
  let thematicProjectionSpec = selectAppropriateProjectedCrs(
    snapshot.bbox,
    cLng,
    cLat
  );

  // Preliminary thematic viewport probe to determine ALL states visible inside the main map frame
  const preliminaryThematicViewport = buildProjectedViewport({
    projection: thematicProjectionSpec,
    targetBbox: snapshot.bbox,
    frameX: 0,
    frameY: 0,
    frameW: Math.max(30, thematicWidthMm - 16),
    frameH: Math.max(24, thematicHeightMm - 14),
    physicalWidthMm: Math.max(30, thematicWidthMm - 16),
    padRatio: 0.16,
  });

  // 3. Load official INEGI Marco Geoestadístico (dic. 2025) municipal & state geometries
  //    for all entities visible inside the main map frame (both inside & surrounding the AOI).
  let municipalities: InegiMunicipalityFeature[] = [];
  let officialStatesFromApi: DissolvedStateBoundary[] = [];
  const boundaryWarnings: string[] = [];
  const wantsAdministrativeBoundaries =
    mapMode !== 'white-background' &&
    (includeMunicipalBoundaries || includeStateBoundaries);

  if (overrideMunicipalities && overrideMunicipalities.length > 0) {
    municipalities = overrideMunicipalities;
  } else if (wantsAdministrativeBoundaries && isInMexico) {
    const visibleStates = findOfficialStatesInBbox(
      preliminaryThematicViewport.geoBounds
    );
    const orderedClaves = Array.from(
      new Set([
        ...intersectedEntityClaves,
        ...visibleStates.map((s) => s.properties.cve_ent),
      ])
    ).slice(0, 6);

    if (orderedClaves.length > 0) {
      onProgress?.(
        'Recuperando límites municipales y estatales oficiales (INEGI Marco Geoestadístico)…'
      );
      const [munRes, stateRes] = await Promise.all([
        includeMunicipalBoundaries
          ? fetchInegiMunicipalitiesForEntities({
              entityClaves: orderedClaves,
              disableExternalFetch: disableExternalBasemap,
              signal,
            })
          : Promise.resolve({
              municipalities: [] as InegiMunicipalityFeature[],
              loadedFromNetwork: false,
              failedClaves: [] as string[],
              errorDetails: [] as string[],
            }),
        includeStateBoundaries
          ? fetchInegiOfficialStatesForEntities({
              entityClaves: orderedClaves,
              disableExternalFetch: disableExternalBasemap,
              signal,
            })
          : Promise.resolve({
              states: [] as DissolvedStateBoundary[],
              loadedFromNetwork: false,
              failedClaves: [] as string[],
              errorDetails: [] as string[],
            }),
      ]);

      municipalities = munRes.municipalities;
      officialStatesFromApi = stateRes.states;

      if (includeMunicipalBoundaries && munRes.municipalities.length === 0) {
        boundaryWarnings.push(
          `No fue posible recuperar los límites municipales oficiales del INEGI (wscatgeo/v2/geo/mgem)${
            munRes.errorDetails.length > 0 ? `: ${munRes.errorDetails[0]}` : ''
          }.`
        );
      } else if (includeMunicipalBoundaries && munRes.failedClaves.length > 0) {
        boundaryWarnings.push(
          `Límites municipales incompletos (no disponibles para entidades ${munRes.failedClaves.join(', ')}).`
        );
      }

      if (
        includeStateBoundaries &&
        stateRes.states.length === 0 &&
        munRes.municipalities.length === 0
      ) {
        boundaryWarnings.push(
          `No fue posible recuperar los límites estatales oficiales del INEGI (wscatgeo/v2/geo/mgee)${
            stateRes.errorDetails.length > 0 ? `: ${stateRes.errorDetails[0]}` : ''
          }. No se emplearon geometrías aproximadas.`
        );
      }
    }
  }

  checkAborted(signal);

  // Compute national scale bar from true projected Equirectangular (lat_ts=23.5° N) dimensions
  const nationalViewportProbe = buildProjectedViewport({
    projection: nationalProjectionSpec,
    targetBbox: isInMexico
      ? NATIONAL_MEXICO_BBOX
      : [cLng - 8, cLat - 5.5, cLng + 8, cLat + 5.5],
    frameX: 0,
    frameY: 0,
    frameW: Math.max(20, nationalWidthMm - 8),
    frameH: Math.max(16, nationalHeightMm - 11),
    physicalWidthMm: Math.max(20, nationalWidthMm - 8),
    padRatio: 0.03,
  });

  // 4. Attempt OpenFreeMap + MapLibre GL ONLY in Mode C (full-basemap) when allowed
  let basemapCanvas: HTMLCanvasElement | null = null;
  let basemapIncluded = false;
  let basemapFallbackReason: string | null = null;

  if (mapMode === 'full-basemap') {
    if (disableExternalBasemap || typeof document === 'undefined') {
      basemapFallbackReason =
        'Sin acceso al servicio externo de mapa base; se generó la cartografía vectorial local con límites oficiales del INEGI sin teselas externas.';
    } else {
      onProgress?.('Renderizando mapa base abierto (OpenFreeMap / MapLibre)…');
      const mercSpec = createWebMercatorProjection();
      const s = widthPx / 1200;
      const frameLeft = Math.round(78 * s);
      const frameTop = Math.round(36 * s);
      const frameRight = Math.round(26 * s);
      const frameBottom = Math.round(48 * s);
      const frameW = Math.max(200, widthPx - frameLeft - frameRight);
      const frameH = Math.max(160, heightPx - frameTop - frameBottom);

      const mercViewport = buildProjectedViewport({
        projection: mercSpec,
        targetBbox: snapshot.bbox,
        frameX: frameLeft,
        frameY: frameTop,
        frameW,
        frameH,
        physicalWidthMm: thematicWidthMm * (frameW / widthPx),
        padRatio: 0.16,
      });

      basemapCanvas = await renderOpenFreeMapBasemapCanvas({
        widthPx: frameW,
        heightPx: heightPx > 0 ? frameH : 160,
        geoBounds: mercViewport.geoBounds,
        signal,
      });

      if (basemapCanvas) {
        basemapIncluded = true;
        thematicProjectionSpec = mercSpec;
      } else {
        basemapFallbackReason =
          'No fue posible exportar el mapa base OpenFreeMap en este entorno (WebGL o conectividad no disponible); se aplicó respaldo automático con composición vectorial local y límites oficiales del INEGI.';
      }
    }
  }

  // Build final thematic viewport with the exact active projection
  const thematicViewportProbe = buildProjectedViewport({
    projection: thematicProjectionSpec,
    targetBbox: snapshot.bbox,
    frameX: 0,
    frameY: 0,
    frameW: Math.max(30, thematicWidthMm - 16),
    frameH: Math.max(24, thematicHeightMm - 14),
    physicalWidthMm: Math.max(30, thematicWidthMm - 16),
    padRatio: 0.16,
  });

  // 5. Assemble official coincident state boundaries for the main thematic map:
  //    - Primary live source: official INEGI Marco Geoestadístico dic. 2025 `mgee/{cve_ent}`
  //      (100% vertex-for-vertex coincident with `mgem/{cve_ent}`, zero simplification).
  //    - Dissolution fallback (or offline overrideMunicipalities): dissolve municipal polygons
  //      grouped by `cve_ent` for any entity missing from `mgee`.
  //    - NEVER substitute approximate coarse geometries if official sources are unavailable.
  const showBoundariesInThematic = mapMode !== 'white-background';
  let dissolvedStateBoundaries: DissolvedStateBoundary[] = [];
  let stateBoundariesDerivedFromMunicipalities = false;

  if (showBoundariesInThematic && includeStateBoundaries) {
    if (overrideMunicipalities && overrideMunicipalities.length > 0) {
      dissolvedStateBoundaries = dissolveMunicipalitiesIntoStateBoundaries(
        municipalities,
        thematicViewportProbe.geoBounds
      );
      stateBoundariesDerivedFromMunicipalities =
        dissolvedStateBoundaries.length > 0;
    } else {
      const byClave = new Map<string, DissolvedStateBoundary>();
      for (const st of officialStatesFromApi) {
        byClave.set(st.cve_ent, st);
      }
      if (municipalities.length > 0) {
        const missingMuns = municipalities.filter((m) => !byClave.has(m.cve_ent));
        if (missingMuns.length > 0) {
          const backupDissolved = dissolveMunicipalitiesIntoStateBoundaries(
            missingMuns,
            thematicViewportProbe.geoBounds
          );
          for (const st of backupDissolved) {
            byClave.set(st.cve_ent, st);
          }
          if (backupDissolved.length > 0 && officialStatesFromApi.length === 0) {
            stateBoundariesDerivedFromMunicipalities = true;
          }
        }
      }
      dissolvedStateBoundaries = Array.from(byClave.values());
    }
  }

  const effectiveStateBoundaries =
    showBoundariesInThematic &&
    includeStateBoundaries &&
    dissolvedStateBoundaries.length > 0;

  const effectiveMunicipalBoundaries =
    showBoundariesInThematic &&
    includeMunicipalBoundaries &&
    municipalities.length > 0;

  // Count how many municipal & state geometries intersect the visible map extent
  const [vbW, vbS, vbE, vbN] = thematicViewportProbe.geoBounds;
  const visibleMunicipalCount = effectiveMunicipalBoundaries
    ? municipalities.filter(
        (m) =>
          m.bbox[2] >= vbW &&
          m.bbox[0] <= vbE &&
          m.bbox[3] >= vbS &&
          m.bbox[1] <= vbN
      ).length
    : 0;
  const visibleStateCount = effectiveStateBoundaries
    ? dissolvedStateBoundaries.filter(
        (s) =>
          s.bbox[2] >= vbW &&
          s.bbox[0] <= vbE &&
          s.bbox[3] >= vbS &&
          s.bbox[1] <= vbN
      ).length
    : 0;

  const administrativeBoundaryWarning =
    boundaryWarnings.length > 0 ? boundaryWarnings.join(' ') : null;

  const effectiveLocalities =
    includeGeographicLabels && mapMode !== 'white-background';

  const thematicToponymy = effectiveLocalities
    ? selectReferenceToponymyForExtent({
        geoBounds: thematicViewportProbe.geoBounds,
        municipalities,
        preferredEntityClaves: intersectedStateClaveSet,
        maxItems: 8,
      })
    : [];

  // 6. Decide between Native PDF Vector rendering (Mode A/B vector sources — infinite zoom clarity!)
  //    vs High-DPI Canvas rendering (Mode C with OpenFreeMap basemap OR Raster snapshots).
  const needsCanvasRender =
    typeof document !== 'undefined' &&
    (basemapIncluded || Boolean(snapshot.rasterSnapshot));

  let thematicMapDataUrl = '';
  if (needsCanvasRender) {
    onProgress?.(`Componiendo mapa temático de alta resolución (${effectiveDpi} DPI)…`);
    thematicMapDataUrl =
      (await renderHighDpiThematicCanvas({
        snapshot,
        widthPx,
        heightPx,
        physicalWidthMm: thematicWidthMm,
        projectionSpec: thematicProjectionSpec,
        basemapCanvas,
        includeStateBoundaries: effectiveStateBoundaries,
        includeMunicipalBoundaries: effectiveMunicipalBoundaries,
        municipalBoundaryStyle,
        stateBoundaryStyle,
        municipalities,
        dissolvedStateBoundaries,
        toponymy: thematicToponymy,
        signal,
      })) ?? '';
    if (basemapCanvas) {
      releaseCanvas(basemapCanvas);
      basemapCanvas = null;
    }
  }

  const originalDataCrs = snapshot.crsLabel.includes('4326')
    ? WGS84_GEOGRAPHIC_LABEL
    : snapshot.crsLabel;

  const mapAssets: AoiReportMapAssets = {
    mapMode,
    thematicMapDataUrl,
    thematicMapWidthPx: widthPx,
    thematicMapHeightPx: heightPx,
    effectiveDpi,
    renderFormat: thematicMapDataUrl ? 'high-dpi-canvas' : 'pdf-vector',
    basemapIncluded,
    basemapProviderName: basemapIncluded ? OPENFREEMAP_PROVIDER_NAME : null,
    basemapProviderUrl: basemapIncluded ? OPENFREEMAP_STYLE_URL : null,
    labelsIncluded: effectiveLocalities || basemapIncluded,
    basemapFallbackReason,
    basemapAttribution: basemapIncluded ? OPENFREEMAP_ATTRIBUTION : null,
    scaleBarLabel: thematicViewportProbe.scaleBarLabel,
    thematicRepresentativeScale: thematicViewportProbe.representativeScaleLabel,
    originalDataCrs,
    thematicMapCrs: basemapIncluded
      ? WEB_MERCATOR_LABEL
      : thematicProjectionSpec.label,
    nationalMapCrs: nationalProjectionSpec.label,
    nationalScaleBarLabel: nationalViewportProbe.scaleBarLabel,
    marcoGeoestadisticoSource: `${INEGI_MGEE_2025_METADATA.source} (${INEGI_MGEE_2025_METADATA.crs})`,
    marcoGeoestadisticoUrl: INEGI_MGEE_API_URL,
    intersectedEntityClaves,
    intersectedEntityNames,
    stateBoundariesIncluded: effectiveStateBoundaries,
    stateBoundariesDerivedFromMunicipalities,
    stateBoundaryCount: visibleStateCount,
    municipalBoundariesIncluded: effectiveMunicipalBoundaries,
    municipalBoundaryCount: visibleMunicipalCount,
    administrativeBoundaryWarning,
    localitiesIncluded: thematicToponymy.length > 0,
    locatorMapDataUrl: null,
  };

  return {
    mapAssets,
    intersectedStates,
    intersectedStateClaveSet,
    municipalities,
    dissolvedStateBoundaries,
    thematicToponymy,
    thematicProjectionSpec,
    nationalProjectionSpec,
    isInMexico,
    includeStateBoundaries: effectiveStateBoundaries,
    includeMunicipalBoundaries: effectiveMunicipalBoundaries,
    municipalBoundaryStyle,
    stateBoundaryStyle,
    includeGeographicLabels: effectiveLocalities,
  };
}

/**
 * High-DPI Canvas renderer used exclusively when OpenFreeMap basemap (Mode C)
 * or a Raster snapshot (ESA WorldCover / Dynamic World) is incorporated.
 */
async function renderHighDpiThematicCanvas(params: {
  snapshot: AoiReportSnapshot;
  widthPx: number;
  heightPx: number;
  physicalWidthMm: number;
  projectionSpec: ReturnType<typeof selectAppropriateProjectedCrs>;
  basemapCanvas: HTMLCanvasElement | null;
  includeStateBoundaries: boolean;
  includeMunicipalBoundaries: boolean;
  municipalBoundaryStyle: ResolvedBoundaryLineStyle;
  stateBoundaryStyle: ResolvedBoundaryLineStyle;
  municipalities: InegiMunicipalityFeature[];
  dissolvedStateBoundaries: DissolvedStateBoundary[];
  toponymy: MexicoGeographicReferencePoint[];
  signal?: AbortSignal;
}): Promise<string | null> {
  const {
    snapshot,
    widthPx,
    heightPx,
    physicalWidthMm,
    projectionSpec,
    basemapCanvas,
    includeStateBoundaries,
    includeMunicipalBoundaries,
    municipalBoundaryStyle,
    stateBoundaryStyle,
    municipalities,
    dissolvedStateBoundaries,
    toponymy,
    signal,
  } = params;

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas);
    return null;
  }

  const s = widthPx / 1200;
  const ptToPx = (widthPx / Math.max(1, physicalWidthMm)) * PT_TO_MM;
  const frameLeft = Math.round(78 * s);
  const frameTop = Math.round(36 * s);
  const frameRight = Math.round(26 * s);
  const frameBottom = Math.round(48 * s);
  const frameW = Math.max(200, widthPx - frameLeft - frameRight);
  const frameH = Math.max(160, heightPx - frameTop - frameBottom);

  const vp = buildProjectedViewport({
    projection: projectionSpec,
    targetBbox: snapshot.bbox,
    frameX: frameLeft,
    frameY: frameTop,
    frameW,
    frameH,
    physicalWidthMm: physicalWidthMm * (frameW / widthPx),
    padRatio: 0.16,
  });

  // Pure white sheet background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, widthPx, heightPx);

  // Map interior backdrop
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(frameLeft, frameTop, frameW, frameH);

  ctx.save();
  ctx.beginPath();
  ctx.rect(frameLeft, frameTop, frameW, frameH);
  ctx.clip();

  // 1. Optional verified OpenFreeMap basemap
  if (basemapCanvas) {
    ctx.drawImage(basemapCanvas, frameLeft, frameTop, frameW, frameH);
  }

  // 2. Coordinate graticule
  const [viewWest, viewSouth, viewEast, viewNorth] = vp.geoBounds;
  const lonStep = pickNiceCoordStep(viewEast - viewWest, 4);
  const latStep = pickNiceCoordStep(viewNorth - viewSouth, 4);
  ctx.strokeStyle = basemapCanvas
    ? 'rgba(23, 35, 27, 0.14)'
    : 'rgba(23, 35, 27, 0.16)';
  ctx.lineWidth = Math.max(0.75, 0.8 * s);

  const firstLon = Math.ceil(viewWest / lonStep) * lonStep;
  const firstLat = Math.ceil(viewSouth / latStep) * latStep;

  for (let lon = firstLon; lon <= viewEast + 1e-9; lon += lonStep) {
    const [xTop] = vp.project(lon, viewNorth);
    const [xBot] = vp.project(lon, viewSouth);
    ctx.beginPath();
    ctx.moveTo(xTop, frameTop);
    ctx.lineTo(xBot, frameTop + frameH);
    ctx.stroke();
  }
  for (let lat = firstLat; lat <= viewNorth + 1e-9; lat += latStep) {
    const [, yLeft] = vp.project(viewWest, lat);
    const [, yRight] = vp.project(viewEast, lat);
    ctx.beginPath();
    ctx.moveTo(frameLeft, yLeft);
    ctx.lineTo(frameLeft + frameW, yRight);
    ctx.stroke();
  }

  // 2. Thematic polygons / raster strictly clipped to AOI
  ctx.save();
  ctx.beginPath();
  tracePolygonPathOnCanvas(ctx, snapshot.studyAreaFeature.geometry, vp.project);
  ctx.clip('evenodd');

  ctx.fillStyle = '#ECEFEB';
  ctx.fillRect(frameLeft, frameTop, frameW, frameH);

  if (snapshot.vectorPolygons.length > 0) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.55, 0.6 * s);
    ctx.strokeStyle = 'rgba(23, 35, 27, 0.30)';
    for (let i = 0; i < snapshot.vectorPolygons.length; i++) {
      const poly = snapshot.vectorPolygons[i];
      const parts =
        poly.geometry.type === 'Polygon'
          ? [poly.geometry.coordinates]
          : poly.geometry.coordinates;
      ctx.fillStyle = poly.color;
      // Independent path per polygon part (outer ring + all interior holes) with even-odd fill
      for (const rings of parts) {
        ctx.beginPath();
        traceRingsOnCanvas(ctx, rings, vp.project);
        ctx.fill('evenodd');
        ctx.stroke();
      }
      if (i > 0 && i % 400 === 0) {
        checkAborted(signal);
        await yieldToBrowser();
      }
    }
  } else if (snapshot.rasterSnapshot) {
    const snap = snapshot.rasterSnapshot;
    const off = document.createElement('canvas');
    off.width = snap.width;
    off.height = snap.height;
    const octx = off.getContext('2d');
    if (octx) {
      const imgData = octx.createImageData(snap.width, snap.height);
      const rgbMap = new Map(snap.classes.map((c) => [c.code, c.rgb]));
      for (let i = 0; i < snap.values.length; i++) {
        const code = snap.values[i];
        if (code === RASTER_NODATA) continue;
        const rgb = rgbMap.get(code);
        if (!rgb) continue;
        const o = i * 4;
        imgData.data[o] = rgb[0];
        imgData.data[o + 1] = rgb[1];
        imgData.data[o + 2] = rgb[2];
        imgData.data[o + 3] = 240;
      }
      octx.putImageData(imgData, 0, 0);
      const [x0, y0] = vp.project(snap.bbox[0], snap.bbox[3]);
      const [x1, y1] = vp.project(snap.bbox[2], snap.bbox[1]);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, x0, y0, x1 - x0, y1 - y0);
      ctx.imageSmoothingEnabled = true;
    }
    releaseCanvas(off);
  }
  ctx.restore(); // Release AOI clip so administrative boundaries render both inside & outside AOI

  // 3. Official INEGI municipal boundaries (above thematic polygons, visible inside & outside AOI)
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);

  if (includeMunicipalBoundaries && municipalities.length > 0) {
    ctx.strokeStyle = municipalBoundaryStyle.rgbaCanvas;
    ctx.lineWidth = Math.max(0.6, municipalBoundaryStyle.widthPt * ptToPx);
    for (const mun of municipalities) {
      if (
        mun.bbox[2] < viewWest ||
        mun.bbox[0] > viewEast ||
        mun.bbox[3] < viewSouth ||
        mun.bbox[1] > viewNorth
      ) {
        continue;
      }
      ctx.beginPath();
      tracePolygonPathOnCanvas(ctx, mun.geometry, vp.project);
      ctx.stroke();
    }
  }

  // 4. Official INEGI state boundaries (above municipal boundaries, visible inside & outside AOI)
  if (includeStateBoundaries && dissolvedStateBoundaries.length > 0) {
    ctx.strokeStyle = stateBoundaryStyle.rgbaCanvas;
    ctx.lineWidth = Math.max(1.0, stateBoundaryStyle.widthPt * ptToPx);
    for (const st of dissolvedStateBoundaries) {
      const b = st.bbox;
      if (b[2] < viewWest || b[0] > viewEast || b[3] < viewSouth || b[1] > viewNorth) {
        continue;
      }
      ctx.beginPath();
      tracePolygonPathOnCanvas(ctx, st.geometry, vp.project);
      ctx.stroke();
    }
  }

  // 5. Crisp AOI boundary outline (1.2 pt continuous dark red #B52B27, strictly above administrative lines)
  ctx.setLineDash([]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  tracePolygonPathOnCanvas(ctx, snapshot.studyAreaFeature.geometry, vp.project);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = Math.max(
    2.2,
    ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.haloWidthPt * ptToPx
  );
  ctx.stroke();
  ctx.strokeStyle = ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.hex;
  ctx.lineWidth = Math.max(
    1.4,
    ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.widthPt * ptToPx
  );
  ctx.stroke();

  // 6. Reference localities & physiographic peaks (with crisp white halo)
  if (toponymy.length > 0 && !basemapCanvas) {
    for (const pt of toponymy) {
      const [px, py] = vp.project(pt.lng, pt.lat);
      if (
        px < frameLeft + 18 * s ||
        px > frameLeft + frameW - 22 * s ||
        py < frameTop + 18 * s ||
        py > frameTop + frameH - 22 * s
      ) {
        continue;
      }
      if (pt.kind === 'peak') {
        const tri = 4.5 * s;
        ctx.beginPath();
        ctx.moveTo(px, py - tri);
        ctx.lineTo(px - tri, py + tri * 0.8);
        ctx.lineTo(px + tri, py + tri * 0.8);
        ctx.closePath();
        ctx.fillStyle = '#4A3728';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.1 * s;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(px, py, (pt.kind === 'capital' ? 3.8 : 2.8) * s, 0, Math.PI * 2);
        ctx.fillStyle = pt.kind === 'capital' ? '#17231B' : '#3A4F41';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2 * s;
        ctx.stroke();
      }

      const label =
        pt.kind === 'peak' && pt.elevationM
          ? `${pt.name} (${pt.elevationM.toLocaleString('es-MX')} m)`
          : pt.name;
      ctx.font = `${pt.kind === 'peak' ? 'italic 600' : '600'} ${Math.round(
        10.5 * s
      )}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3 * s;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeText(label, px + 6 * s, py);
      ctx.fillStyle = pt.kind === 'peak' ? '#4A3728' : '#17231B';
      ctx.fillText(label, px + 6 * s, py);
    }
  }

  ctx.restore(); // End map frame clip

  // 7. Neatline + Coordinate ticks
  ctx.strokeStyle = '#17231B';
  ctx.lineWidth = Math.max(1.4, 1.5 * s);
  ctx.strokeRect(frameLeft, frameTop, frameW, frameH);

  ctx.fillStyle = '#2E4034';
  ctx.font = `500 ${Math.round(10.5 * s)}px monospace`;
  ctx.strokeStyle = '#17231B';
  ctx.lineWidth = Math.max(1, 1.1 * s);

  ctx.textAlign = 'center';
  for (let lon = firstLon; lon <= viewEast + 1e-9; lon += lonStep) {
    const [x] = vp.project(lon, (viewSouth + viewNorth) / 2);
    if (x < frameLeft + 26 * s || x > frameLeft + frameW - 26 * s) continue;
    ctx.beginPath();
    ctx.moveTo(x, frameTop + frameH);
    ctx.lineTo(x, frameTop + frameH + 6 * s);
    ctx.stroke();
    ctx.textBaseline = 'top';
    ctx.fillText(formatCoordTick(lon, false, lonStep), x, frameTop + frameH + 8 * s);

    ctx.beginPath();
    ctx.moveTo(x, frameTop);
    ctx.lineTo(x, frameTop - 6 * s);
    ctx.stroke();
    ctx.textBaseline = 'bottom';
    ctx.fillText(formatCoordTick(lon, false, lonStep), x, frameTop - 8 * s);
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let lat = firstLat; lat <= viewNorth + 1e-9; lat += latStep) {
    const [, y] = vp.project((viewWest + viewEast) / 2, lat);
    if (y < frameTop + 16 * s || y > frameTop + frameH - 16 * s) continue;
    ctx.beginPath();
    ctx.moveTo(frameLeft, y);
    ctx.lineTo(frameLeft - 6 * s, y);
    ctx.stroke();
    ctx.fillText(formatCoordTick(lat, true, latStep), frameLeft - 9 * s, y);
  }

  // 8. North arrow (top-right)
  const naBox = Math.round(42 * s);
  const naX = frameLeft + frameW - naBox - Math.round(12 * s);
  const naY = frameTop + Math.round(12 * s);
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.fillRect(naX, naY, naBox, naBox);
  ctx.strokeStyle = '#B8C7BD';
  ctx.lineWidth = Math.max(1, s);
  ctx.strokeRect(naX, naY, naBox, naBox);

  const ncx = naX + naBox / 2;
  const tipY = naY + Math.round(16 * s);
  const baseY = naY + naBox - Math.round(6 * s);
  const wingW = Math.round(7 * s);
  ctx.fillStyle = '#17231B';
  ctx.font = `700 ${Math.round(11.5 * s)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('N', ncx, naY + Math.round(3 * s));

  ctx.beginPath();
  ctx.moveTo(ncx, tipY);
  ctx.lineTo(ncx - wingW, baseY);
  ctx.lineTo(ncx, baseY - Math.round(4 * s));
  ctx.closePath();
  ctx.fillStyle = '#17231B';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(ncx, tipY);
  ctx.lineTo(ncx + wingW, baseY);
  ctx.lineTo(ncx, baseY - Math.round(4 * s));
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#17231B';
  ctx.stroke();

  // 9. Metric scale bar (bottom-left)
  const scalePx = Math.max(
    58 * s,
    Math.min(frameW * 0.34, (vp.scaleBarMeters / vp.groundWidthMeters) * frameW)
  );
  const sbPadX = Math.round(10 * s);
  const sbPadY = Math.round(7 * s);
  const sbW = scalePx + sbPadX * 2 + Math.round(12 * s);
  const sbH = Math.round(34 * s);
  const sbX = frameLeft + Math.round(12 * s);
  const sbY = frameTop + frameH - sbH - Math.round(12 * s);

  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.fillRect(sbX, sbY, sbW, sbH);
  ctx.strokeStyle = '#B8C7BD';
  ctx.strokeRect(sbX, sbY, sbW, sbH);

  const barX = sbX + sbPadX;
  const barY = sbY + sbH - sbPadY - Math.round(6 * s);
  const barH = Math.round(5.5 * s);
  const segW = scalePx / 4;
  for (let k = 0; k < 4; k++) {
    ctx.fillStyle = k % 2 === 0 ? '#17231B' : '#FFFFFF';
    ctx.fillRect(barX + k * segW, barY, segW, barH);
    ctx.strokeStyle = '#17231B';
    ctx.strokeRect(barX + k * segW, barY, segW, barH);
  }
  ctx.fillStyle = '#17231B';
  ctx.font = `600 ${Math.round(9.5 * s)}px monospace`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText('0', barX, barY - Math.round(3 * s));
  ctx.textAlign = 'center';
  ctx.fillText(
    formatScaleDistance(vp.scaleBarMeters / 2),
    barX + scalePx / 2,
    barY - Math.round(3 * s)
  );
  ctx.textAlign = 'right';
  ctx.fillText(vp.scaleBarLabel, barX + scalePx, barY - Math.round(3 * s));

  const dataUrl = safeCanvasToDataUrl(canvas, 'image/png');
  releaseCanvas(canvas);
  return dataUrl;
}

// =============================================================================
// NATIVE VECTOR PDF MAP RENDERERS (CRISP AT INFINITE ZOOM, 100% OFFLINE-SAFE)
// =============================================================================

/**
 * Emits all valid rings (exterior + interior holes) of a projected GeoJSON
 * Polygon or MultiPolygon into the current PDF path using native `moveTo` /
 * `lineTo` / `close` operators.
 *
 * Key invariants:
 *  - Preserves ALL interior rings (holes) — NEVER drops `rings[1..n]`.
 *  - NEVER performs independent stride decimation that breaks shared polygon edges.
 *  - Only skips sub-0.01 mm consecutive duplicate projected vertices (lossless at 600 DPI).
 *  - NEVER connects vertices across different rings or disjoint polygon parts.
 */
function emitRingsToPdfPath(
  doc: jsPDF,
  rings: Position[][],
  vp: ProjectedViewport,
  minStepMm = 0.01
): number {
  let emittedRingCount = 0;
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    const projected: Array<[number, number]> = [];
    for (let i = 0; i < ring.length; i++) {
      const raw = ring[i];
      if (!raw || !Number.isFinite(raw[0]) || !Number.isFinite(raw[1])) continue;
      const pt = vp.project(raw[0], raw[1]);
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      if (projected.length > 0 && minStepMm > 0) {
        const prev = projected[projected.length - 1];
        if (
          Math.abs(pt[0] - prev[0]) < minStepMm &&
          Math.abs(pt[1] - prev[1]) < minStepMm
        ) {
          continue;
        }
      }
      projected.push(pt);
    }

    // Remove trailing duplicate of first point since `doc.close()` closes the ring
    if (projected.length >= 2) {
      const first = projected[0];
      const last = projected[projected.length - 1];
      if (
        Math.abs(first[0] - last[0]) < 1e-6 &&
        Math.abs(first[1] - last[1]) < 1e-6
      ) {
        projected.pop();
      }
    }

    if (projected.length < 3) continue;

    doc.moveTo(projected[0][0], projected[0][1]);
    for (let i = 1; i < projected.length; i++) {
      doc.lineTo(projected[i][0], projected[i][1]);
    }
    doc.close();
    emittedRingCount += 1;
  }
  return emittedRingCount;
}

/**
 * Applies a native PDF rectangular clipping region (`q x y w h re W n`).
 * Always pair with `doc.restoreGraphicsState()`.
 */
function pushPdfRectClip(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number
) {
  doc.saveGraphicsState();
  doc.rect(x, y, w, h, null);
  doc.clip();
  doc.discardPath();
}

/**
 * Applies a native PDF even-odd polygon clipping region matching the exact AOI
 * geometry (including any interior holes). Always pair with `doc.restoreGraphicsState()`.
 */
function pushPdfGeometryEvenOddClip(
  doc: jsPDF,
  geom: Polygon | MultiPolygon,
  vp: ProjectedViewport
): boolean {
  doc.saveGraphicsState();
  const polygons =
    geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let totalRings = 0;
  for (const rings of polygons) {
    totalRings += emitRingsToPdfPath(doc, rings, vp, 0.005);
  }
  if (totalRings > 0) {
    doc.clipEvenOdd();
    doc.discardPath();
    return true;
  }
  return false;
}

/**
 * Draws a projected GeoJSON Polygon or MultiPolygon natively in jsPDF using
 * independent compound paths per polygon part and PDF even-odd fill operators
 * (`f*` / `B*`), preserving every interior hole without triangular edge artifacts.
 */
function drawProjectedGeometryInPdf(params: {
  doc: jsPDF;
  geom: Polygon | MultiPolygon;
  vp: ProjectedViewport;
  fillRgb: [number, number, number] | null;
  strokeRgb: [number, number, number] | null;
  lineWidthMm: number;
  strokeOpacity?: number;
  dashed?: boolean;
}) {
  const {
    doc,
    geom,
    vp,
    fillRgb,
    strokeRgb,
    lineWidthMm,
    strokeOpacity = 1,
    dashed = false,
  } = params;

  if (!fillRgb && !strokeRgb) return;

  const polygons =
    geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;

  const hasCustomOpacity = Boolean(strokeRgb && strokeOpacity < 1);
  if (hasCustomOpacity) {
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ 'stroke-opacity': strokeOpacity }));
  }

  if (fillRgb) {
    doc.setFillColor(fillRgb[0], fillRgb[1], fillRgb[2]);
  }
  if (strokeRgb) {
    doc.setDrawColor(strokeRgb[0], strokeRgb[1], strokeRgb[2]);
    doc.setLineWidth(lineWidthMm);
    doc.setLineJoin('round');
    doc.setLineCap('round');
  }
  if (dashed) {
    doc.setLineDashPattern([1.0, 0.8], 0);
  }

  for (const rings of polygons) {
    // Emit outer ring + ALL interior holes of this polygon part as one compound path
    const emitted = emitRingsToPdfPath(doc, rings, vp, 0.01);
    if (emitted === 0) continue;

    if (fillRgb && strokeRgb) {
      doc.fillStrokeEvenOdd();
    } else if (fillRgb) {
      doc.fillEvenOdd();
    } else {
      doc.stroke();
    }
  }

  if (dashed) {
    doc.setLineDashPattern([], 0);
  }
  if (hasCustomOpacity) {
    doc.restoreGraphicsState();
  }
}

function drawNorthArrowInPdf(
  doc: jsPDF,
  cx: number,
  topY: number,
  sizeMm: number
) {
  const half = sizeMm / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(190, 204, 195);
  doc.setLineWidth(0.18);
  doc.rect(cx - half, topY, sizeMm, sizeMm + 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.max(5.5, sizeMm * 0.85));
  doc.setTextColor(23, 35, 27);
  doc.text('N', cx, topY + sizeMm * 0.34, { align: 'center' });

  const tipY = topY + sizeMm * 0.44;
  const baseY = topY + sizeMm + 0.8;
  const wing = sizeMm * 0.22;
  const notchY = baseY - sizeMm * 0.14;

  // Left solid dark triangle
  doc.setFillColor(23, 35, 27);
  doc.setDrawColor(23, 35, 27);
  doc.setLineWidth(0.16);
  doc.triangle(cx, tipY, cx - wing, baseY, cx, notchY, 'FD');
  // Right white triangle
  doc.setFillColor(255, 255, 255);
  doc.triangle(cx, tipY, cx + wing, baseY, cx, notchY, 'FD');
}

function drawScaleBarInPdf(params: {
  doc: jsPDF;
  vp: ProjectedViewport;
  leftX: number;
  bottomY: number;
  compact?: boolean;
}) {
  const { doc, vp, leftX, bottomY, compact = false } = params;
  const maxBarMm = compact ? vp.frameW * 0.42 : vp.frameW * 0.32;
  const barMm = Math.max(
    compact ? 11 : 18,
    Math.min(maxBarMm, (vp.scaleBarMeters / vp.groundWidthMeters) * vp.frameW)
  );
  const padX = compact ? 1.6 : 2.2;
  const boxH = compact ? 5.2 : 6.6;
  const boxW = barMm + padX * 2 + (compact ? 2.5 : 4.5);
  const boxY = bottomY - boxH;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(190, 204, 195);
  doc.setLineWidth(0.18);
  doc.rect(leftX, boxY, boxW, boxH, 'FD');

  const barX = leftX + padX;
  const barY = bottomY - (compact ? 2.1 : 2.5);
  const barH = compact ? 1.0 : 1.3;
  const segs = compact ? 2 : 4;
  const segW = barMm / segs;

  doc.setDrawColor(23, 35, 27);
  doc.setLineWidth(0.16);
  for (let i = 0; i < segs; i++) {
    doc.setFillColor(i % 2 === 0 ? 23 : 255, i % 2 === 0 ? 35 : 255, i % 2 === 0 ? 27 : 255);
    doc.rect(barX + i * segW, barY, segW, barH, 'FD');
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(compact ? 4.8 : 5.6);
  doc.setTextColor(23, 35, 27);
  doc.text('0', barX, barY - 0.6);
  if (!compact && barMm >= 18) {
    const halfMeters = vp.scaleBarMeters / 2;
    const midLabel =
      vp.scaleBarMeters >= 1000
        ? String(Number((halfMeters / 1000).toFixed(1)))
        : String(Math.round(halfMeters));
    doc.text(midLabel, barX + barMm / 2, barY - 0.6, { align: 'center' });
  }
  doc.text(vp.scaleBarLabel, barX + barMm, barY - 0.6, { align: 'right' });
}

function formatCartographicLabel(
  pt: MexicoGeographicReferencePoint,
  compact: boolean
): string {
  const shortName = pt.name.replace(/\s*\([^)]*\)/g, '').trim();
  if (pt.kind === 'peak' && pt.elevationM && !compact) {
    return `${shortName} (${pt.elevationM.toLocaleString('en-US')} m)`;
  }
  return shortName;
}

function drawReferenceToponymyInPdf(params: {
  doc: jsPDF;
  vp: ProjectedViewport;
  points: MexicoGeographicReferencePoint[];
  fontSizePt: number;
  compact?: boolean;
  blockedBoxes?: Array<[number, number, number, number]>;
}) {
  const {
    doc,
    vp,
    points,
    fontSizePt,
    compact = false,
    blockedBoxes = [],
  } = params;
  const padX = compact ? 1.8 : 2.5;
  const padY = compact ? 1.8 : 2.5;
  const placedBoxes: Array<[number, number, number, number]> = [...blockedBoxes];

  for (const pt of points) {
    const [px, py] = vp.project(pt.lng, pt.lat);
    if (
      px < vp.frameX + padX ||
      px > vp.frameX + vp.frameW - padX ||
      py < vp.frameY + padY ||
      py > vp.frameY + vp.frameH - padY
    ) {
      continue;
    }

    const label = formatCartographicLabel(pt, compact);
    doc.setFont('helvetica', pt.kind === 'peak' ? 'bolditalic' : 'bold');
    doc.setFontSize(fontSizePt);
    const measuredW = doc.getTextWidth(label) * 1.12;
    const estW = Math.max(4, measuredW);
    const estH = fontSizePt * 0.48;
    const offset = compact ? 1.2 : 1.6;
    const boxTop = py - estH / 2;

    if (
      boxTop < vp.frameY + 1.2 ||
      boxTop + estH > vp.frameY + vp.frameH - 1.2
    ) {
      continue;
    }

    const overlapsAny = (x0: number, y0: number, x1: number, y1: number) =>
      placedBoxes.some(
        ([bx0, by0, bx1, by1]) => x0 < bx1 && x1 > bx0 && y0 < by1 && y1 > by0
      );

    // Try RIGHT of marker first, then LEFT — strictly inside the map frame!
    const candidates: Array<{ alignRight: boolean; lx: number; boxLeft: number }> = [
      { alignRight: false, lx: px + offset, boxLeft: px + offset },
      { alignRight: true, lx: px - offset, boxLeft: px - offset - estW },
    ];

    let chosen: { alignRight: boolean; lx: number; boxLeft: number } | null = null;
    for (const c of candidates) {
      if (
        c.boxLeft >= vp.frameX + 1.2 &&
        c.boxLeft + estW <= vp.frameX + vp.frameW - 1.2 &&
        !overlapsAny(c.boxLeft - 0.5, boxTop - 0.4, c.boxLeft + estW + 0.5, boxTop + estH + 0.4)
      ) {
        chosen = c;
        break;
      }
    }
    if (!chosen) continue;

    placedBoxes.push([
      chosen.boxLeft - 0.6,
      boxTop - 0.5,
      chosen.boxLeft + estW + 0.6,
      boxTop + estH + 0.5,
    ]);

    // Draw marker
    if (pt.kind === 'peak') {
      const t = compact ? 0.65 : 0.85;
      doc.setFillColor(92, 64, 42);
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.18);
      doc.triangle(px, py - t, px - t, py + t * 0.8, px + t, py + t * 0.8, 'FD');
    } else {
      doc.setFillColor(
        pt.kind === 'capital' ? 23 : 56,
        pt.kind === 'capital' ? 35 : 74,
        pt.kind === 'capital' ? 27 : 63
      );
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.18);
      doc.circle(px, py, compact ? 0.55 : pt.kind === 'capital' ? 0.8 : 0.6, 'FD');
    }

    // Crisp white label backing + text (guaranteed inside neatline)
    doc.setFillColor(255, 255, 255);
    doc.rect(chosen.boxLeft - 0.45, boxTop - 0.3, estW + 0.9, estH + 0.6, 'F');
    doc.setFont('helvetica', pt.kind === 'peak' ? 'bolditalic' : 'bold');
    doc.setFontSize(fontSizePt);
    doc.setTextColor(
      pt.kind === 'peak' ? 78 : 28,
      pt.kind === 'peak' ? 54 : 44,
      pt.kind === 'peak' ? 36 : 34
    );
    doc.text(label, chosen.lx, py + estH * 0.25, {
      align: chosen.alignRight ? 'right' : 'left',
    });
  }
}

/**
 * Draws the MAIN THEMATIC MAP as crisp native vector PDF graphics (Mode A & Mode B).
 * Uses the exact projected CRS (UTM / LCC), 1:1 true metric aspect ratio, official INEGI
 * state & municipal borders (Mode B), reference localities & peaks, coordinate graticule,
 * clipped vegetation polygons, AOI boundary, north arrow, and metric scale bar.
 */
export function drawNativeVectorThematicMapInPdf(params: {
  doc: jsPDF;
  snapshot: AoiReportSnapshot;
  bundle: PreparedCartographyBundle;
  x: number;
  y: number;
  w: number;
  h: number;
}) {
  const { doc, snapshot, bundle, x, y, w, h } = params;

  const leftPad = 11.5;
  const topPad = 5.5;
  const rightPad = 2.5;
  const bottomPad = 6.0;
  const frameX = x + leftPad;
  const frameY = y + topPad;
  const frameW = Math.max(28, w - leftPad - rightPad);
  const frameH = Math.max(24, h - topPad - bottomPad);

  const vp = buildProjectedViewport({
    projection: bundle.thematicProjectionSpec,
    targetBbox: snapshot.bbox,
    frameX,
    frameY,
    frameW,
    frameH,
    physicalWidthMm: frameW,
    padRatio: 0.16,
  });

  // Outer clean white card
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(210, 220, 213);
  doc.setLineWidth(0.2);
  doc.rect(x, y, w, h, 'FD');

  // Map frame interior (pure white for Mode A, ultra-subtle off-white for Mode B)
  if (bundle.mapAssets.mapMode === 'white-background') {
    doc.setFillColor(255, 255, 255);
  } else {
    doc.setFillColor(251, 252, 251);
  }
  doc.rect(frameX, frameY, frameW, frameH, 'F');

  // Clip ALL interior map layers strictly to the rectangular neatline using native PDF clip
  pushPdfRectClip(doc, frameX, frameY, frameW, frameH);

  // 1. Subtle geographic graticule inside frame
  const [viewWest, viewSouth, viewEast, viewNorth] = vp.geoBounds;
  const lonStep = pickNiceCoordStep(viewEast - viewWest, 4);
  const latStep = pickNiceCoordStep(viewNorth - viewSouth, 4);
  const firstLon = Math.ceil(viewWest / lonStep) * lonStep;
  const firstLat = Math.ceil(viewSouth / latStep) * latStep;

  doc.setDrawColor(216, 224, 219);
  doc.setLineWidth(0.14);
  for (let lon = firstLon; lon <= viewEast + 1e-9; lon += lonStep) {
    const [gxTop] = vp.project(lon, viewNorth);
    const [gxBot] = vp.project(lon, viewSouth);
    if (gxTop >= frameX && gxTop <= frameX + frameW && gxBot >= frameX && gxBot <= frameX + frameW) {
      doc.line(gxTop, frameY, gxBot, frameY + frameH);
    }
  }
  for (let lat = firstLat; lat <= viewNorth + 1e-9; lat += latStep) {
    const [, gyLeft] = vp.project(viewWest, lat);
    const [, gyRight] = vp.project(viewEast, lat);
    if (gyLeft >= frameY && gyLeft <= frameY + frameH && gyRight >= frameY && gyRight <= frameY + frameH) {
      doc.line(frameX, gyLeft, frameX + frameW, gyRight);
    }
  }

  // 2. Thematic polygons strictly clipped to the exact AOI mask (preserving all interior holes!)
  pushPdfGeometryEvenOddClip(doc, snapshot.studyAreaFeature.geometry, vp);

  // Soft AOI NoData base fill so genuine uncovered gaps inside the AOI are clearly distinguishable
  doc.setFillColor(232, 236, 233);
  doc.rect(frameX, frameY, frameW, frameH, 'F');

  // Thematic vegetation & land-use polygons (exact official colors matching table & charts)
  for (const poly of snapshot.vectorPolygons) {
    const rgb = hexToRgb(poly.color);
    drawProjectedGeometryInPdf({
      doc,
      geom: poly.geometry,
      vp,
      fillRgb: rgb,
      strokeRgb: [58, 72, 63],
      lineWidthMm: 0.08,
    });
  }

  // Release nested AOI clip so administrative boundaries remain visible BOTH inside & outside the AOI
  doc.restoreGraphicsState();

  // 3. Official INEGI municipal boundaries (layer 3: above thematic polygons, continuous solid line, no fill)
  if (bundle.includeMunicipalBoundaries && bundle.municipalities.length > 0) {
    const munStyle = bundle.municipalBoundaryStyle;
    const useMunGState = munStyle.opacity < 0.999;
    if (useMunGState) {
      doc.saveGraphicsState();
      doc.setGState(doc.GState({ 'stroke-opacity': munStyle.opacity }));
    }
    doc.setLineDashPattern([], 0);
    for (const mun of bundle.municipalities) {
      if (
        mun.bbox[2] < viewWest ||
        mun.bbox[0] > viewEast ||
        mun.bbox[3] < viewSouth ||
        mun.bbox[1] > viewNorth
      ) {
        continue;
      }
      drawProjectedGeometryInPdf({
        doc,
        geom: mun.geometry,
        vp,
        fillRgb: null,
        strokeRgb: munStyle.rgb,
        lineWidthMm: munStyle.widthMm,
        dashed: false,
      });
    }
    if (useMunGState) {
      doc.restoreGraphicsState();
    }
  }

  // 4. Official INEGI state boundaries (layer 4: above municipal boundaries, continuous solid line, no fill)
  if (bundle.includeStateBoundaries && bundle.dissolvedStateBoundaries.length > 0) {
    const stStyle = bundle.stateBoundaryStyle;
    const useStateGState = stStyle.opacity < 0.999;
    if (useStateGState) {
      doc.saveGraphicsState();
      doc.setGState(doc.GState({ 'stroke-opacity': stStyle.opacity }));
    }
    doc.setLineDashPattern([], 0);
    for (const st of bundle.dissolvedStateBoundaries) {
      const b = st.bbox;
      if (
        b[2] < viewWest ||
        b[0] > viewEast ||
        b[3] < viewSouth ||
        b[1] > viewNorth
      ) {
        continue;
      }
      drawProjectedGeometryInPdf({
        doc,
        geom: st.geometry,
        vp,
        fillRgb: null,
        strokeRgb: stStyle.rgb,
        lineWidthMm: stStyle.widthMm,
        dashed: false,
      });
    }
    if (useStateGState) {
      doc.restoreGraphicsState();
    }
  }

  // 5. High-visibility AOI boundary outline (layer 5: continuous dark red #B52B27, 1.2 pt, top hierarchy)
  doc.setLineDashPattern([], 0);
  drawProjectedGeometryInPdf({
    doc,
    geom: snapshot.studyAreaFeature.geometry,
    vp,
    fillRgb: null,
    strokeRgb: [255, 255, 255],
    lineWidthMm: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.haloWidthMm,
    dashed: false,
  });
  drawProjectedGeometryInPdf({
    doc,
    geom: snapshot.studyAreaFeature.geometry,
    vp,
    fillRgb: null,
    strokeRgb: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.rgb,
    lineWidthMm: ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.widthMm,
    dashed: false,
  });

  // Release rectangular map frame clip before drawing neatline, ticks, north arrow, scale bar, and labels
  doc.restoreGraphicsState();

  // 6. Reference localities & physiographic peaks (Mode B), avoiding north arrow & scale bar
  if (bundle.includeGeographicLabels && bundle.thematicToponymy.length > 0) {
    const reservedBoxes: Array<[number, number, number, number]> = [
      // North arrow top-right
      [frameX + frameW - 11.5, frameY + 1.0, frameX + frameW - 0.5, frameY + 12.0],
      // Scale bar bottom-left
      [frameX + 1.0, frameY + frameH - 10.5, frameX + Math.min(48, frameW * 0.45), frameY + frameH - 0.5],
    ];
    drawReferenceToponymyInPdf({
      doc,
      vp,
      points: bundle.thematicToponymy,
      fontSizePt: 5.4,
      compact: false,
      blockedBoxes: reservedBoxes,
    });
  }

  // 7. Neatline border & WGS84 coordinate ticks
  doc.setDrawColor(23, 35, 27);
  doc.setLineWidth(0.32);
  doc.rect(frameX, frameY, frameW, frameH, 'S');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.4);
  doc.setTextColor(55, 72, 60);
  doc.setLineWidth(0.2);

  for (let lon = firstLon; lon <= viewEast + 1e-9; lon += lonStep) {
    const [tx] = vp.project(lon, (viewSouth + viewNorth) / 2);
    if (tx < frameX + 6 || tx > frameX + frameW - 6) continue;
    const lbl = formatCoordTick(lon, false, lonStep);
    doc.line(tx, frameY + frameH, tx, frameY + frameH + 1.2);
    doc.text(lbl, tx, frameY + frameH + 3.4, { align: 'center' });
    doc.line(tx, frameY, tx, frameY - 1.2);
    doc.text(lbl, tx, frameY - 1.8, { align: 'center' });
  }

  for (let lat = firstLat; lat <= viewNorth + 1e-9; lat += latStep) {
    const [, ty] = vp.project((viewWest + viewEast) / 2, lat);
    if (ty < frameY + 4 || ty > frameY + frameH - 4) continue;
    const lbl = formatCoordTick(lat, true, latStep);
    doc.line(frameX, ty, frameX - 1.2, ty);
    doc.text(lbl, frameX - 1.7, ty + 0.7, { align: 'right' });
  }

  // 8. North arrow & calculated metric scale bar
  drawNorthArrowInPdf(doc, frameX + frameW - 5.2, frameY + 2.2, 6.2);
  drawScaleBarInPdf({
    doc,
    vp,
    leftX: frameX + 2.2,
    bottomY: frameY + frameH - 2.2,
    compact: false,
  });
}

/**
 * Draws the redesigned OFFICIAL NATIONAL LOCATOR MAP («UBICACIÓN EN MÉXICO»)
 * as crisp native vector graphics in Equirectangular (WGS 84, lat_ts=23.5° N)
 * with a clean regular orthogonal graticule, all 32 INEGI Marco Geoestadístico
 * federal entities, distinct coastline vs internal borders, dynamic highlighted
 * AOI entities, ocean toponymy (OCÉANO PACÍFICO, GOLFO DE MÉXICO, MAR CARIBE),
 * dashed guide lines intersecting the dynamically computed AOI marker, and
 * official INEGI source credit.
 */
export function drawNativeVectorNationalLocatorInPdf(params: {
  doc: jsPDF;
  snapshot: AoiReportSnapshot;
  bundle: PreparedCartographyBundle;
  x: number;
  y: number;
  w: number;
  h: number;
}) {
  const { doc, snapshot, bundle, x, y, w, h } = params;

  // Outer clean academic card with thin slate-blue border
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(125, 147, 163);
  doc.setLineWidth(0.24);
  doc.rect(x, y, w, h, 'FD');

  const headerH = 5.4;
  const footerH = 3.8;
  const leftCoordPad = 6.6;
  const rightPad = 1.6;
  const bottomCoordPad = 3.3;

  // Bold uppercase academic title: UBICACIÓN EN MÉXICO
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.min(7.4, Math.max(6.2, w * 0.105)));
  doc.setTextColor(38, 56, 69); // Deep slate-blue
  doc.text('UBICACIÓN EN MÉXICO', x + w / 2, y + 3.9, { align: 'center' });

  const frameX = x + leftCoordPad;
  const frameY = y + headerH;
  const frameW = Math.max(20, w - leftCoordPad - rightPad);
  const frameH = Math.max(18, h - headerH - bottomCoordPad - footerH);

  const [cLat, cLng] = snapshot.centroidLatLng;
  const vp = buildProjectedViewport({
    projection: bundle.nationalProjectionSpec,
    targetBbox: bundle.isInMexico
      ? NATIONAL_MEXICO_BBOX
      : [cLng - 8, cLat - 5.5, cLng + 8, cLat + 5.5],
    frameX,
    frameY,
    frameW,
    frameH,
    physicalWidthMm: frameW,
    padRatio: 0.025,
  });

  // 1. Ocean backdrop (#E5EFF7)
  doc.setFillColor(229, 239, 247);
  doc.rect(frameX, frameY, frameW, frameH, 'F');

  // Clip map interior strictly to neatline via native PDF clip
  pushPdfRectClip(doc, frameX, frameY, frameW, frameH);

  // 2. Regular rectangular graticule (straight orthogonal parallels & meridians at 5° intervals)
  const [viewWest, viewSouth, viewEast, viewNorth] = vp.geoBounds;
  const lonTicks: number[] = [];
  const latTicks: number[] = [];
  for (let lon = -120; lon <= -80; lon += 5) {
    if (lon >= viewWest - 0.5 && lon <= viewEast + 0.5) {
      lonTicks.push(lon);
    }
  }
  for (let lat = 10; lat <= 35; lat += 5) {
    if (lat >= viewSouth - 0.5 && lat <= viewNorth + 0.5) {
      latTicks.push(lat);
    }
  }

  doc.setDrawColor(200, 217, 230);
  doc.setLineWidth(0.11);
  for (const lon of lonTicks) {
    const [gx] = vp.project(lon, 23.5);
    if (gx > frameX + 0.2 && gx < frameX + frameW - 0.2) {
      doc.line(gx, frameY, gx, frameY + frameH);
    }
  }
  for (const lat of latTicks) {
    const [, gy] = vp.project(-102, lat);
    if (gy > frameY + 0.2 && gy < frameY + frameH - 0.2) {
      doc.line(frameX, gy, frameX + frameW, gy);
    }
  }

  // 3. All 32 official INEGI Marco Geoestadístico (Dec 2025) states
  if (bundle.isInMexico) {
    // Non-intersected land states: fill #F4F6F7, thin internal border #A3AFB9
    for (const st of INEGI_MGEE_2025_STATES) {
      if (bundle.intersectedStateClaveSet.has(st.properties.cve_ent)) continue;
      drawProjectedGeometryInPdf({
        doc,
        geom: st.geometry,
        vp,
        fillRgb: [244, 246, 247],
        strokeRgb: [163, 175, 185],
        lineWidthMm: 0.12,
      });
    }

    // Intersected federal entities (dynamic for ANY AOI): fill #9DCAC6, border #306F69
    for (const st of bundle.intersectedStates) {
      drawProjectedGeometryInPdf({
        doc,
        geom: st.geometry,
        vp,
        fillRgb: [157, 202, 198],
        strokeRgb: [48, 111, 105],
        lineWidthMm: 0.24,
      });
    }

    // Crisp outer national coastline & international border (#506473)
    const outerContour = getNationalMexicoOuterContour();
    if (outerContour) {
      drawProjectedGeometryInPdf({
        doc,
        geom: outerContour,
        vp,
        fillRgb: null,
        strokeRgb: [80, 100, 115],
        lineWidthMm: 0.26,
      });
    }

    // Re-stroke intersected state borders crisply in dark teal (#306F69) on top
    for (const st of bundle.intersectedStates) {
      drawProjectedGeometryInPdf({
        doc,
        geom: st.geometry,
        vp,
        fillRgb: null,
        strokeRgb: [48, 111, 105],
        lineWidthMm: 0.26,
      });
    }

    // 4. Subtle slate-blue ocean toponymy (OCÉANO PACÍFICO, GOLFO DE MÉXICO, MAR CARIBE)
    const oceanFontPt = Math.min(4.6, Math.max(3.6, frameW * 0.068));
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(oceanFontPt);
    doc.setTextColor(92, 118, 138);

    const oceanLabels: Array<{ lines: string[]; lng: number; lat: number }> = [
      { lines: ['OCÉANO', 'PACÍFICO'], lng: -111.0, lat: 16.5 },
      { lines: ['GOLFO DE', 'MÉXICO'], lng: -93.6, lat: 24.4 },
      { lines: ['MAR', 'CARIBE'], lng: -85.8, lat: 18.2 },
    ];
    const lineGapMm = oceanFontPt * 0.46;
    for (const lbl of oceanLabels) {
      const [ox, oy] = vp.project(lbl.lng, lbl.lat);
      if (
        ox < frameX + 2.5 ||
        ox > frameX + frameW - 2.2 ||
        oy < frameY + 2.5 ||
        oy > frameY + frameH - 2.5
      ) {
        continue;
      }
      const startY = oy - ((lbl.lines.length - 1) * lineGapMm) / 2;
      for (let i = 0; i < lbl.lines.length; i++) {
        doc.text(lbl.lines[i], ox, startY + i * lineGapMm, { align: 'center' });
      }
    }
  }

  // 5. Dynamic AOI marker (strictly interior representative point + dashed crosshair + contour when visible)
  let markerLng = cLng;
  let markerLat = cLat;
  try {
    const interiorPt = turf.pointOnFeature(snapshot.studyAreaFeature);
    const coords = interiorPt.geometry.coordinates;
    if (
      Array.isArray(coords) &&
      Number.isFinite(coords[0]) &&
      Number.isFinite(coords[1])
    ) {
      markerLng = coords[0];
      markerLat = coords[1];
    }
  } catch {
    // Retain centroid fallback
  }

  const [mx, my] = vp.project(markerLng, markerLat);

  // Dashed horizontal & vertical guide lines intersecting at the AOI marker
  if (
    mx >= frameX &&
    mx <= frameX + frameW &&
    my >= frameY &&
    my <= frameY + frameH
  ) {
    doc.setDrawColor(80, 100, 115);
    doc.setLineWidth(0.18);
    doc.setLineDashPattern([1.0, 0.85], 0);
    doc.line(frameX, my, frameX + frameW, my);
    doc.line(mx, frameY, mx, frameY + frameH);
    doc.setLineDashPattern([], 0);
  }

  // Draw real AOI polygon outline when large enough to be distinguishable at national scale
  const [bw, bs, be, bn] = snapshot.bbox;
  const [p0x, p0y] = vp.project(bw, bn);
  const [p1x, p1y] = vp.project(be, bs);
  const aoiPxW = Math.abs(p1x - p0x);
  const aoiPxH = Math.abs(p1y - p0y);

  if (aoiPxW >= 2.2 || aoiPxH >= 2.2) {
    drawProjectedGeometryInPdf({
      doc,
      geom: snapshot.studyAreaFeature.geometry,
      vp,
      fillRgb: [224, 72, 68],
      strokeRgb: [155, 28, 28],
      lineWidthMm: 0.28,
    });
  }

  // Crisp circular AOI marker: dark teal outer border (#306F69), white halo, red center (#D62828)
  if (
    mx >= frameX - 1 &&
    mx <= frameX + frameW + 1 &&
    my >= frameY - 1 &&
    my <= frameY + frameH + 1
  ) {
    doc.setFillColor(48, 111, 105); // #306F69
    doc.circle(mx, my, 1.55, 'F');
    doc.setFillColor(255, 255, 255); // White halo
    doc.circle(mx, my, 1.15, 'F');
    doc.setFillColor(214, 40, 40); // Red center
    doc.circle(mx, my, 0.72, 'F');
  }

  // Release national map frame clip
  doc.restoreGraphicsState();

  // 6. Slate-blue neatline border (#506473)
  doc.setDrawColor(80, 100, 115);
  doc.setLineWidth(0.26);
  doc.rect(frameX, frameY, frameW, frameH, 'S');

  // 7. Coordinate degree labels along left & bottom borders
  const tickFontPt = Math.min(4.4, Math.max(3.8, frameW * 0.068));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(tickFontPt);
  doc.setTextColor(80, 100, 115);
  doc.setDrawColor(80, 100, 115);
  doc.setLineWidth(0.16);

  let lastLonLabelX = -Infinity;
  for (const lon of lonTicks) {
    const [tx] = vp.project(lon, 23.5);
    if (tx < frameX + 2.5 || tx > frameX + frameW - 2.5) continue;
    doc.line(tx, frameY + frameH, tx, frameY + frameH + 0.7);
    if (tx - lastLonLabelX >= 7.2) {
      doc.text(`${Math.abs(lon)}°O`, tx, frameY + frameH + 2.3, {
        align: 'center',
      });
      lastLonLabelX = tx;
    }
  }

  let lastLatLabelY = Infinity;
  for (const lat of latTicks) {
    const [, ty] = vp.project(-102, lat);
    if (ty < frameY + 2.0 || ty > frameY + frameH - 2.0) continue;
    doc.line(frameX, ty, frameX - 0.7, ty);
    if (lastLatLabelY - ty >= 4.2) {
      doc.text(`${Math.abs(lat)}°N`, frameX - 1.1, ty + 0.6, {
        align: 'right',
      });
      lastLatLabelY = ty;
    }
  }

  // 8. Official data source footer (strictly real INEGI Marco Geoestadístico source)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.6);
  doc.setTextColor(88, 106, 118);
  doc.text(
    'Fuente: INEGI, Marco Geoestadístico (dic. 2025)',
    x + w / 2,
    y + h - 1.2,
    { align: 'center' }
  );
}
