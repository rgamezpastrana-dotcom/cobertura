import { arcgisToGeoJSON } from '@terraformer/arcgis';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import proj4 from 'proj4';
import * as turf from '@turf/turf';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  fetchWithTimeout,
  RASTER_HTTP_TIMEOUT_MS,
  validateHttpUrl,
} from '../utils/http';
import type {
  InegiArcGisQueryMeta,
  InegiRestErrorCategory,
} from '../types/mexicoVegetation';

const MAX_ARCGIS_FEATURES_SAFETY_CAP = 6000;
const MAX_POLYGON_VERTICES_FOR_SERVER_INTERSECT = 80;
const FETCH_OID_CHUNK_SIZE = 60;
const LEGACY_FETCH_OID_CHUNK_SIZE = 45;
const JSONP_OID_CHUNK_SIZE = 35;
const MIN_ADAPTIVE_OID_CHUNK = 5;
const JSONP_MAX_GEOMETRY_JSON_LEN = 1400;

// Official INEGI Mexican projected & geographic CRS definitions
const PROJ_MEXICO_ITRF92_CCL =
  '+proj=lcc +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const PROJ_MEXICO_ALBERS =
  '+proj=aea +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';
const PROJ_WEB_MERCATOR =
  '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs';

proj4.defs('EPSG:6372', PROJ_MEXICO_ITRF92_CCL);
proj4.defs('EPSG:6362', PROJ_MEXICO_ALBERS);
proj4.defs('EPSG:3857', PROJ_WEB_MERCATOR);
proj4.defs('EPSG:102100', PROJ_WEB_MERCATOR);

const GEOGRAPHIC_EQUIVALENT_WKIDS = new Set([
  4326, // WGS 84
  4269, // NAD83
  4483, // Mexico ITRF92 geographic
  6365, // Mexico ITRF2008 geographic
  104119, // Esri ITRF92 geographic (used natively by SEMARNAT INFOTECA)
  4152, // NAD83 HARN
]);

export function getRestErrorCategoryLabel(
  category: InegiRestErrorCategory
): string {
  switch (category) {
    case 'service-unavailable':
      return 'Servicio no disponible';
    case 'cors-restriction':
      return 'Restricción CORS';
    case 'query-error':
      return 'Error de consulta';
    case 'unsupported-format':
      return 'Formato no compatible';
    case 'incomplete-retrieval':
      return 'Recuperación incompleta';
    case 'no-polygons':
      return 'Ausencia de polígonos';
    case 'source-not-configured':
      return 'Fuente no configurada';
  }
}

export class InegiArcGisRestError extends Error {
  readonly category: InegiRestErrorCategory;
  readonly categoryLabel: string;
  readonly serviceUrl?: string;
  readonly httpStatus?: number;

  constructor(
    category: InegiRestErrorCategory,
    message: string,
    options?: { serviceUrl?: string; httpStatus?: number }
  ) {
    super(message);
    this.name = 'InegiArcGisRestError';
    this.category = category;
    this.categoryLabel = getRestErrorCategoryLabel(category);
    this.serviceUrl = options?.serviceUrl;
    this.httpStatus = options?.httpStatus;
  }
}

export interface ArcGisSpatialReference {
  wkid?: number;
  latestWkid?: number;
  wkt?: string;
}

export interface ArcGisLayerMetadata {
  url: string;
  name: string;
  geometryType: string;
  capabilities: string;
  objectIdField: string;
  maxRecordCount: number;
  supportsGeoJson: boolean;
  supportsPagination: boolean;
  hasGeometryField: boolean;
  extentSpatialReference?: ArcGisSpatialReference;
  fields: Array<{ name: string; type: string; alias?: string }>;
  transportUsed: 'fetch' | 'jsonp';
}

interface EsriPolygonGeometry {
  rings?: number[][][];
  spatialReference?: ArcGisSpatialReference;
}

interface EsriJsonFeature {
  attributes?: Record<string, unknown>;
  geometry?: EsriPolygonGeometry | null;
}

interface EsriJsonQueryResponse {
  error?: { code?: number; message?: string; details?: string[] };
  features?: EsriJsonFeature[];
  exceededTransferLimit?: boolean;
  objectIdFieldName?: string;
  spatialReference?: ArcGisSpatialReference;
}

interface GeoJsonQueryResponse {
  type?: string;
  error?: { code?: number; message?: string; details?: string[] };
  features?: Feature[];
  exceededTransferLimit?: boolean;
  properties?: { exceededTransferLimit?: boolean };
}

interface IdsOnlyResponse {
  error?: { code?: number; message?: string; details?: string[] };
  objectIdFieldName?: string;
  objectIds?: number[] | null;
}

const metadataCache = new Map<string, ArcGisLayerMetadata>();
let jsonpCounter = 0;

function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function isLikelyCorsOrNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError') return false;
  const msg = err.message.toLowerCase();
  return (
    err instanceof TypeError ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('cors') ||
    msg.includes('network request failed') ||
    msg.includes('fetch failed')
  );
}

function classifyArcGisErrorPayload(
  errObj: { code?: number; message?: string; details?: string[] },
  serviceUrl: string
): InegiArcGisRestError {
  const code = Number(errObj.code ?? 0);
  const message = [errObj.message, ...(errObj.details ?? [])]
    .filter(Boolean)
    .join(' — ');
  const lower = message.toLowerCase();

  if (
    code >= 500 ||
    lower.includes('could not find a service') ||
    lower.includes('service may be stopped') ||
    lower.includes('not running') ||
    lower.includes('unavailable') ||
    lower.includes('cluster')
  ) {
    return new InegiArcGisRestError(
      'service-unavailable',
      `Servicio ArcGIS REST no disponible (${code || 'HTTP 500'}): ${
        message || 'el servicio remoto está detenido o inaccesible.'
      }`,
      { serviceUrl, httpStatus: code || 500 }
    );
  }

  return new InegiArcGisRestError(
    'query-error',
    `Error en consulta ArcGIS REST (${code || '400'}): ${
      message || 'parámetros rechazados por el servidor.'
    }`,
    { serviceUrl, httpStatus: code || 400 }
  );
}

function classifyHttpStatusError(
  status: number,
  context: string,
  serviceUrl: string
): InegiArcGisRestError {
  if (status >= 500 || status === 404 || status === 503 || status === 502) {
    return new InegiArcGisRestError(
      'service-unavailable',
      `El servicio vectorial respondió HTTP ${status} (${context}).`,
      { serviceUrl, httpStatus: status }
    );
  }
  return new InegiArcGisRestError(
    'query-error',
    `Error de consulta HTTP ${status} (${context}).`,
    { serviceUrl, httpStatus: status }
  );
}

/**
 * Native ArcGIS REST JSONP (`f=json&callback=...`) client-side transport for legacy
 * HTTPS ArcGIS Server 10.x endpoints that omit Access-Control-Allow-Origin headers
 * (e.g. gisviewer.semarnat.gob.mx). Runs strictly in browser without any proxy server.
 */
function fetchArcGisJsonp<T>(
  endpointUrl: string,
  params: Record<string, string>,
  signal?: AbortSignal,
  timeoutMs = RASTER_HTTP_TIMEOUT_MS
): Promise<T> {
  if (!isBrowserRuntime()) {
    return Promise.reject(
      new InegiArcGisRestError(
        'cors-restriction',
        'El transporte JSONP solo está disponible en entorno de navegador.',
        { serviceUrl: endpointUrl }
      )
    );
  }

  if (signal?.aborted) {
    const abortErr = new Error('Consulta cancelada por el usuario.');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }

  const safeBase = validateHttpUrl(endpointUrl);

  return new Promise<T>((resolve, reject) => {
    jsonpCounter += 1;
    const cbName = `__geocover_arcgis_jsonp_${Date.now()}_${jsonpCounter}`;
    const win = window as unknown as Record<string, unknown>;
    let settled = false;
    let scriptEl: HTMLScriptElement | null = null;
    let timerId: number | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      try {
        delete win[cbName];
      } catch {
        win[cbName] = undefined;
      }
      if (scriptEl && scriptEl.parentNode) {
        scriptEl.parentNode.removeChild(scriptEl);
      }
      scriptEl = null;
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const abortErr = new Error('Consulta espacial cancelada por el usuario.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    win[cbName] = (payload: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    timerId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new InegiArcGisRestError(
          'service-unavailable',
          `Tiempo de espera agotado (${Math.round(
            timeoutMs / 1000
          )} s) al consultar el servicio ArcGIS REST vía JSONP.`,
          { serviceUrl: endpointUrl }
        )
      );
    }, timeoutMs);

    const search = new URLSearchParams({
      ...params,
      f: 'json',
      callback: cbName,
    });

    scriptEl = document.createElement('script');
    scriptEl.async = true;
    scriptEl.src = `${safeBase}?${search.toString()}`;
    scriptEl.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new InegiArcGisRestError(
          'cors-restriction',
          'El servidor ArcGIS REST no permite solicitudes CORS directas y el navegador bloqueó la lectura JSONP (política CORB/ORB, TLS o conectividad remota).',
          { serviceUrl: endpointUrl }
        )
      );
    };

    document.head.appendChild(scriptEl);
  });
}

function computeRingClockwiseSignedArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum / 2;
}

function closeRing(coords: number[][]): Position[] | null {
  const valid: Position[] = [];
  for (const pt of coords) {
    if (
      Array.isArray(pt) &&
      pt.length >= 2 &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1])
    ) {
      valid.push([pt[0], pt[1]]);
    }
  }
  if (valid.length < 3) return null;
  const first = valid[0];
  const last = valid[valid.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    valid.push([first[0], first[1]]);
  }
  if (valid.length < 4) return null;
  return valid;
}

function ensureWinding(ring: Position[], clockwise: boolean): Position[] {
  const signed = computeRingClockwiseSignedArea(ring);
  const isClockwise = signed > 0;
  if (isClockwise === clockwise) return ring;
  return [...ring].reverse();
}

function computeRingBBox(ring: Position[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i][0];
    const y = ring[i][1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function getRingInteriorSample(ring: Position[]): Position {
  // Prefer a strictly interior point so holes touching an outer ring at a vertex
  // are never misclassified by boundary ray-casting.
  try {
    const pt = turf.pointOnFeature({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {},
    });
    const c = pt.geometry.coordinates;
    if (Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
      return [c[0], c[1]];
    }
  } catch {
    // Fall through to ring centroid / vertex fallback
  }
  const n = Math.max(1, ring.length - 1);
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
  }
  return [sx / n, sy / n];
}

function isPointInsideShellRing(pt: Position, outerRing: Position[]): boolean {
  try {
    return turf.booleanPointInPolygon(
      turf.point(pt),
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [outerRing] },
        properties: {},
      },
      { ignoreBoundary: false }
    );
  } catch {
    const x = pt[0];
    const y = pt[1];
    let inside = false;
    for (let i = 0, j = outerRing.length - 1; i < outerRing.length; j = i++) {
      const xi = outerRing[i][0];
      const yi = outerRing[i][1];
      const xj = outerRing[j][0];
      const yj = outerRing[j][1];
      const intersect =
        yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }
}

export function fallbackEsriRingsToGeoJson(
  sanitizedRings: Position[][]
): Polygon | MultiPolygon | null {
  const shells: Array<{
    outer: Position[];
    holes: Position[][];
    absArea: number;
    bbox: [number, number, number, number];
  }> = [];
  const holes: Array<{
    ring: Position[];
    absArea: number;
    bbox: [number, number, number, number];
  }> = [];

  for (const closed of sanitizedRings) {
    const signed = computeRingClockwiseSignedArea(closed);
    if (signed === 0) continue;

    // Esri JSON convention: Clockwise (signed > 0) = exterior shell;
    // Counter-Clockwise (signed < 0) = interior hole.
    if (signed > 0) {
      const outer = ensureWinding(closed, false); // RFC 7946 outer = CCW
      shells.push({
        outer,
        holes: [],
        absArea: Math.abs(signed),
        bbox: computeRingBBox(outer),
      });
    } else {
      const hole = ensureWinding(closed, true); // RFC 7946 hole = CW
      holes.push({
        ring: hole,
        absArea: Math.abs(signed),
        bbox: computeRingBBox(hole),
      });
    }
  }

  // Some legacy Esri services return all rings with inverted winding (CCW outer).
  // Promote uncontained rings into outer shells and nest contained rings as holes.
  if (shells.length === 0 && holes.length > 0) {
    const sorted = [...holes].sort((a, b) => b.absArea - a.absArea);
    for (const item of sorted) {
      const samplePt = getRingInteriorSample(item.ring);
      let parentIdx = -1;
      let parentArea = Infinity;
      for (let i = 0; i < shells.length; i++) {
        const cand = shells[i];
        if (cand.absArea >= parentArea || cand.absArea <= item.absArea) continue;
        const [minX, minY, maxX, maxY] = cand.bbox;
        if (
          samplePt[0] < minX ||
          samplePt[0] > maxX ||
          samplePt[1] < minY ||
          samplePt[1] > maxY
        ) {
          continue;
        }
        if (isPointInsideShellRing(samplePt, cand.outer)) {
          parentIdx = i;
          parentArea = cand.absArea;
        }
      }
      if (parentIdx >= 0) {
        shells[parentIdx].holes.push(ensureWinding(item.ring, true));
      } else {
        const outer = ensureWinding(item.ring, false);
        shells.push({
          outer,
          holes: [],
          absArea: item.absArea,
          bbox: computeRingBBox(outer),
        });
      }
    }
  } else if (holes.length > 0) {
    for (const holeItem of holes) {
      let parentIdx = -1;
      let parentArea = Infinity;
      const samplePt = getRingInteriorSample(holeItem.ring);
      const sx = samplePt[0];
      const sy = samplePt[1];

      for (let i = 0; i < shells.length; i++) {
        const candidateShell = shells[i];
        if (candidateShell.absArea >= parentArea) continue;
        if (candidateShell.absArea <= holeItem.absArea * 0.999) continue;
        const [minX, minY, maxX, maxY] = candidateShell.bbox;
        if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
        if (isPointInsideShellRing(samplePt, candidateShell.outer)) {
          parentIdx = i;
          parentArea = candidateShell.absArea;
        }
      }

      if (parentIdx >= 0) {
        shells[parentIdx].holes.push(holeItem.ring);
      } else {
        // An uncontained CCW ring in legacy Esri data is a disjoint shell with inverted
        // winding rather than a hole of an unrelated polygon — promote it cleanly instead
        // of corrupting an unrelated shell!
        const promotedOuter = ensureWinding(holeItem.ring, false);
        shells.push({
          outer: promotedOuter,
          holes: [],
          absArea: holeItem.absArea,
          bbox: computeRingBBox(promotedOuter),
        });
      }
    }
  }

  if (shells.length === 0) return null;
  if (shells.length === 1) {
    return {
      type: 'Polygon',
      coordinates: [shells[0].outer, ...shells[0].holes],
    };
  }
  return {
    type: 'MultiPolygon',
    coordinates: shells.map((s) => [s.outer, ...s.holes]),
  };
}

/**
 * Converts an Esri JSON polygon geometry (`rings`) into a valid RFC 7946 GeoJSON
 * `Polygon` or `MultiPolygon` using `@terraformer/arcgis` (`arcgisToGeoJSON`),
 * preserving multipolygons and interior rings (holes), with a bbox-accelerated
 * winding-aware path for giant multi-ring national background polygons (>150 rings).
 */
export function esriPolygonToGeoJson(
  esriGeom?: EsriPolygonGeometry | null
): Polygon | MultiPolygon | null {
  if (!esriGeom || !Array.isArray(esriGeom.rings) || esriGeom.rings.length === 0) {
    return null;
  }

  const sanitizedRings: Position[][] = [];
  for (const rawRing of esriGeom.rings) {
    const closed = closeRing(rawRing);
    if (!closed) continue;
    const area = Math.abs(computeRingClockwiseSignedArea(closed));
    if (area === 0) continue;
    sanitizedRings.push(closed);
  }
  if (sanitizedRings.length === 0) return null;

  // For mega-polygons with hundreds/thousands of interior holes (e.g. Serie III/IV
  // matrix polygons), bbox-indexed interior-point nesting runs in milliseconds.
  if (sanitizedRings.length > 150) {
    return fallbackEsriRingsToGeoJson(sanitizedRings);
  }

  try {
    const converted = arcgisToGeoJSON<Polygon | MultiPolygon>({
      rings: sanitizedRings as unknown as number[][][],
    });
    if (
      converted &&
      (converted.type === 'Polygon' || converted.type === 'MultiPolygon') &&
      Array.isArray(converted.coordinates) &&
      converted.coordinates.length > 0
    ) {
      // Enforce RFC 7946 winding (CCW exterior, CW interior holes) while preserving all rings
      const rewound = turf.rewind(
        { type: 'Feature', geometry: converted, properties: {} },
        { reverse: false, mutate: false }
      ) as Feature<Polygon | MultiPolygon>;
      return rewound.geometry;
    }
  } catch {
    // Fall through to deterministic winding-aware converter
  }

  return fallbackEsriRingsToGeoJson(sanitizedRings);
}

function convertEsriFeaturesToGeoJson(
  esriFeatures: EsriJsonFeature[]
): { features: Feature[]; rawCount: number; missingGeomCount: number } {
  const result: Feature[] = [];
  let missingGeomCount = 0;

  for (const ef of esriFeatures) {
    const geom = esriPolygonToGeoJson(ef.geometry);
    if (!geom) {
      missingGeomCount += 1;
      continue;
    }
    result.push({
      type: 'Feature',
      geometry: geom,
      properties: ef.attributes ? { ...ef.attributes } : {},
    });
  }

  return {
    features: result,
    rawCount: esriFeatures.length,
    missingGeomCount,
  };
}

function inspectCoordinateRanges(features: Feature[]): {
  maxAbsX: number;
  maxAbsY: number;
  sample: [number, number] | null;
} {
  let maxAbsX = 0;
  let maxAbsY = 0;
  let sample: [number, number] | null = null;

  const visitRing = (ring: Position[]) => {
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = pt[0];
      const y = pt[1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (!sample) sample = [x, y];
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      if (ax > maxAbsX) maxAbsX = ax;
      if (ay > maxAbsY) maxAbsY = ay;
    }
  };

  for (const feat of features) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates) visitRing(ring);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        for (const ring of poly) visitRing(ring);
      }
    }
  }

  return { maxAbsX, maxAbsY, sample };
}

function reprojectFeatureToWgs84(
  feat: Feature,
  projDef: string
): Feature {
  const geom = feat.geometry;
  if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
    return feat;
  }

  const conv = proj4(projDef, 'EPSG:4326');
  const mapRing = (ring: Position[]): Position[] =>
    ring.map((coord) => {
      const [lon, lat] = conv.forward([coord[0], coord[1]]);
      return [lon, lat];
    });

  if (geom.type === 'Polygon') {
    return {
      ...feat,
      geometry: {
        type: 'Polygon',
        coordinates: geom.coordinates.map(mapRing),
      },
    };
  }

  return {
    ...feat,
    geometry: {
      type: 'MultiPolygon',
      coordinates: geom.coordinates.map((poly) => poly.map(mapRing)),
    },
  };
}

function resolveProj4ForSpatialReference(
  sr: ArcGisSpatialReference | undefined,
  sample: [number, number] | null
): { projDef: string; label: string } | null {
  const wkid = sr?.latestWkid ?? sr?.wkid;

  if (wkid === 3857 || wkid === 102100 || wkid === 102113) {
    return {
      projDef: PROJ_WEB_MERCATOR,
      label: `EPSG:3857 / Web Mercator (WKID ${wkid}) → reproyectado a EPSG:4326`,
    };
  }
  if (wkid === 6372) {
    return {
      projDef: PROJ_MEXICO_ITRF92_CCL,
      label: 'EPSG:6372 (ITRF92 / CCL México) → reproyectado a EPSG:4326',
    };
  }
  if (wkid === 6362) {
    return {
      projDef: PROJ_MEXICO_ALBERS,
      label: 'EPSG:6362 (México Albers Equal Area) → reproyectado a EPSG:4326',
    };
  }

  if (sr?.wkt && sr.wkt.trim()) {
    const wkt = sr.wkt.trim();
    if (/Lambert_Conformal_Conic/i.test(wkt) && /-102/.test(wkt)) {
      return {
        projDef: PROJ_MEXICO_ITRF92_CCL,
        label: 'ITRF92 / CCL (WKT del servidor) → reproyectado a EPSG:4326',
      };
    }
    if (/Albers/i.test(wkt) && /-102/.test(wkt)) {
      return {
        projDef: PROJ_MEXICO_ALBERS,
        label: 'México Albers (WKT del servidor) → reproyectado a EPSG:4326',
      };
    }
    try {
      proj4(wkt, 'EPSG:4326').forward(sample ?? [0, 0]);
      return {
        projDef: wkt,
        label: 'CRS proyectado (WKT del servidor) → reproyectado a EPSG:4326',
      };
    } catch {
      // Unrecognized WKT
    }
  }

  if (sample) {
    const [x, y] = sample;
    if (x > 900_000 && x < 4_500_000 && y > 100_000 && y < 2_600_000) {
      return {
        projDef: PROJ_MEXICO_ITRF92_CCL,
        label:
          'Coordenadas proyectadas México ITRF92/CCL (EPSG:6372) → reproyectado en cliente a EPSG:4326',
      };
    }
  }

  return null;
}

/**
 * Inspects returned `spatialReference` and actual geometry coordinate bounds.
 * - Never labels projected coordinates as EPSG:4326.
 * - Reprojects known projected CRS to WGS84 (EPSG:4326) via `proj4`.
 * - Throws a typed `unsupported-format` error if coordinates are projected in an
 *   unidentified CRS that cannot be reliably transformed.
 */
export function inspectAndNormalizeSpatialReference(params: {
  features: Feature[];
  responseSpatialReference?: ArcGisSpatialReference;
  serviceUrl?: string;
}): {
  features: Feature[];
  returnedSpatialReference: string;
  clientReprojected: boolean;
} {
  const { features, responseSpatialReference, serviceUrl } = params;
  if (features.length === 0) {
    return {
      features,
      returnedSpatialReference: 'EPSG:4326 (WGS 84)',
      clientReprojected: false,
    };
  }

  const { maxAbsX, maxAbsY, sample } = inspectCoordinateRanges(features);
  const coordsAreProjected = maxAbsX > 180 || maxAbsY > 90;
  const wkid = responseSpatialReference?.latestWkid ?? responseSpatialReference?.wkid;
  const srIsProjected =
    (typeof wkid === 'number' && !GEOGRAPHIC_EQUIVALENT_WKIDS.has(wkid)) ||
    Boolean(
      responseSpatialReference?.wkt &&
        /PROJCS/i.test(responseSpatialReference.wkt)
    );

  if (!coordsAreProjected && !srIsProjected) {
    const label =
      wkid === 104119
        ? 'WKID 104119 (ITRF92 geográfico · equivalente WGS84)'
        : wkid && wkid !== 4326
          ? `EPSG:${wkid} (geográfico)`
          : 'EPSG:4326 (WGS 84)';
    return {
      features,
      returnedSpatialReference: label,
      clientReprojected: false,
    };
  }

  const resolved = resolveProj4ForSpatialReference(responseSpatialReference, sample);
  if (!resolved) {
    throw new InegiArcGisRestError(
      'unsupported-format',
      `El servicio devolvió coordenadas proyectadas fuera del rango geográfico WGS84 (máx. |X|=${maxAbsX.toFixed(
        1
      )}, |Y|=${maxAbsY.toFixed(1)}, WKID=${wkid ?? 'desconocido'}) sin una definición de proyección compatible para reproyectar a EPSG:4326.`,
      { serviceUrl }
    );
  }

  const reprojected = features.map((f) =>
    reprojectFeatureToWgs84(f, resolved.projDef)
  );
  const check = inspectCoordinateRanges(reprojected);
  if (check.maxAbsX > 180 || check.maxAbsY > 90) {
    throw new InegiArcGisRestError(
      'unsupported-format',
      `La reproyección desde ${resolved.label} produjo coordenadas fuera del rango WGS84 válido.`,
      { serviceUrl }
    );
  }

  return {
    features: reprojected,
    returnedSpatialReference: resolved.label,
    clientReprojected: true,
  };
}

function parseLayerMetadataPayload(
  cleanUrl: string,
  json: Record<string, unknown>,
  transportUsed: 'fetch' | 'jsonp'
): ArcGisLayerMetadata {
  if (json.error && typeof json.error === 'object') {
    throw classifyArcGisErrorPayload(
      json.error as { code?: number; message?: string; details?: string[] },
      cleanUrl
    );
  }

  const geometryType = String(json.geometryType ?? '');
  if (geometryType && geometryType !== 'esriGeometryPolygon') {
    throw new InegiArcGisRestError(
      'unsupported-format',
      `La capa vectorial no es poligonal (${geometryType}).`,
      { serviceUrl: cleanUrl }
    );
  }

  const capabilities = String(json.capabilities ?? '');
  if (capabilities && !/query/i.test(capabilities)) {
    throw new InegiArcGisRestError(
      'query-error',
      `La capa ArcGIS REST no admite consultas espaciales (capabilities: ${capabilities}).`,
      { serviceUrl: cleanUrl }
    );
  }

  const rawFields = Array.isArray(json.fields)
    ? (json.fields as Array<{ name?: string; type?: string; alias?: string }>)
    : [];

  const fields = rawFields
    .filter((f) => typeof f.name === 'string')
    .map((f) => ({
      name: String(f.name),
      type: String(f.type ?? ''),
      alias: typeof f.alias === 'string' ? f.alias : undefined,
    }));

  const hasGeometryField =
    fields.length === 0 ||
    fields.some((f) => f.type === 'esriFieldTypeGeometry');

  const oidFieldFromProp =
    typeof json.objectIdField === 'string' && json.objectIdField.trim()
      ? json.objectIdField.trim()
      : '';
  const oidFieldFromFields =
    fields.find((f) => f.type === 'esriFieldTypeOID')?.name ?? '';
  const objectIdField = oidFieldFromProp || oidFieldFromFields || 'OBJECTID';

  const supportedQueryFormats = String(json.supportedQueryFormats ?? '');
  const supportsGeoJson = /\bgeojson\b/i.test(supportedQueryFormats);

  const adv = (json.advancedQueryCapabilities ?? {}) as Record<string, unknown>;
  const supportsPagination = Boolean(adv.supportsPagination);

  const rawMax = Number(json.maxRecordCount ?? json.standardMaxRecordCount ?? 1000);
  const maxRecordCount =
    Number.isFinite(rawMax) && rawMax > 0
      ? Math.min(2000, Math.max(100, Math.floor(rawMax)))
      : 1000;

  const extentObj = json.extent as
    | { spatialReference?: ArcGisSpatialReference }
    | undefined;

  return {
    url: cleanUrl,
    name: String(json.name ?? 'Capa vectorial INEGI'),
    geometryType: geometryType || 'esriGeometryPolygon',
    capabilities: capabilities || 'Query',
    objectIdField,
    maxRecordCount,
    supportsGeoJson,
    supportsPagination,
    hasGeometryField,
    extentSpatialReference: extentObj?.spatialReference,
    fields,
    transportUsed,
  };
}

export async function inspectArcGisLayerMetadata(
  serviceUrl: string,
  signal?: AbortSignal,
  corsMode: 'cors' | 'jsonp-fallback' = 'cors'
): Promise<ArcGisLayerMetadata> {
  const cleanUrl = serviceUrl.replace(/\/+$/, '');
  const cached = metadataCache.get(cleanUrl);
  if (cached) return cached;

  let json: Record<string, unknown>;
  let transportUsed: 'fetch' | 'jsonp' = 'fetch';

  try {
    const res = await fetchWithTimeout(
      validateHttpUrl(`${cleanUrl}?f=json`),
      { signal },
      {
        timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
        contextLabel: 'metadatos del servicio ArcGIS REST INEGI/SEMARNAT',
      }
    );

    if (!res.ok) {
      throw classifyHttpStatusError(res.status, 'metadatos de capa', cleanUrl);
    }

    json = (await res.json()) as Record<string, unknown>;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    if (err instanceof InegiArcGisRestError) throw err;

    if (isLikelyCorsOrNetworkError(err)) {
      if (corsMode === 'jsonp-fallback' && isBrowserRuntime()) {
        transportUsed = 'jsonp';
        json = await fetchArcGisJsonp<Record<string, unknown>>(
          cleanUrl,
          {},
          signal,
          DEFAULT_HTTP_TIMEOUT_MS
        );
      } else if (isBrowserRuntime()) {
        throw new InegiArcGisRestError(
          'cors-restriction',
          `El servidor (${cleanUrl}) bloqueó la solicitud desde el navegador por política CORS o no respondió a la conexión directa.`,
          { serviceUrl: cleanUrl }
        );
      } else {
        throw new InegiArcGisRestError(
          'service-unavailable',
          err instanceof Error
            ? err.message
            : 'No fue posible conectar con el servicio ArcGIS REST.',
          { serviceUrl: cleanUrl }
        );
      }
    } else {
      throw new InegiArcGisRestError(
        'service-unavailable',
        err instanceof Error
          ? err.message
          : 'No fue posible conectar con el servicio ArcGIS REST.',
        { serviceUrl: cleanUrl }
      );
    }
  }

  const meta = parseLayerMetadataPayload(cleanUrl, json, transportUsed);
  metadataCache.set(cleanUrl, meta);
  return meta;
}

function buildSpatialFilterParams(
  studyAreaFeature: Feature<Polygon | MultiPolygon>,
  forceEnvelope = false
): {
  geometry: string;
  geometryType: 'esriGeometryPolygon' | 'esriGeometryEnvelope';
} {
  const [xmin, ymin, xmax, ymax] = turf.bbox(studyAreaFeature);
  const envelopePayload = {
    geometry: JSON.stringify({
      xmin,
      ymin,
      xmax,
      ymax,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryEnvelope' as const,
  };

  if (forceEnvelope || studyAreaFeature.geometry.type !== 'Polygon') {
    return envelopePayload;
  }

  const rings = studyAreaFeature.geometry.coordinates;
  const totalVertices = rings.reduce((acc, r) => acc + r.length, 0);
  if (totalVertices > MAX_POLYGON_VERTICES_FOR_SERVER_INTERSECT) {
    return envelopePayload;
  }

  const esriRings = rings.map((ring, idx) =>
    ensureWinding(ring, idx === 0).map((pt) => [
      Number(pt[0].toFixed(6)),
      Number(pt[1].toFixed(6)),
    ])
  );

  return {
    geometry: JSON.stringify({
      rings: esriRings,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPolygon',
  };
}

async function postArcGisQuery(
  queryUrl: string,
  params: Record<string, string>,
  signal?: AbortSignal
): Promise<Response> {
  const body = new URLSearchParams(params);
  try {
    return await fetchWithTimeout(
      validateHttpUrl(queryUrl),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: body.toString(),
        signal,
      },
      {
        timeoutMs: RASTER_HTTP_TIMEOUT_MS,
        contextLabel: 'consulta espacial ArcGIS REST (INEGI/SEMARNAT)',
      }
    );
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    if (isBrowserRuntime() && isLikelyCorsOrNetworkError(err)) {
      throw new InegiArcGisRestError(
        'cors-restriction',
        'Restricción CORS o de red al ejecutar la consulta espacial ArcGIS REST.',
        { serviceUrl: queryUrl }
      );
    }
    throw new InegiArcGisRestError(
      'service-unavailable',
      err instanceof Error ? err.message : 'El servicio ArcGIS REST no respondió.',
      { serviceUrl: queryUrl }
    );
  }
}

interface PageFetchResult {
  features: Feature[];
  rawCount: number;
  missingGeomCount: number;
  exceededTransferLimit: boolean;
  responseFormat: 'geojson' | 'esri-json';
  spatialReference?: ArcGisSpatialReference;
}

async function fetchSinglePage(params: {
  queryUrl: string;
  baseParams: Record<string, string>;
  useGeoJson: boolean;
  transport: 'fetch' | 'jsonp';
  signal?: AbortSignal;
}): Promise<PageFetchResult> {
  const { queryUrl, baseParams, useGeoJson, transport, signal } = params;

  if (transport === 'jsonp') {
    const json = await fetchArcGisJsonp<EsriJsonQueryResponse>(
      queryUrl,
      baseParams,
      signal,
      RASTER_HTTP_TIMEOUT_MS
    );
    if (json.error) {
      throw classifyArcGisErrorPayload(json.error, queryUrl);
    }
    const converted = convertEsriFeaturesToGeoJson(json.features ?? []);
    return {
      features: converted.features,
      rawCount: converted.rawCount,
      missingGeomCount: converted.missingGeomCount,
      exceededTransferLimit: Boolean(json.exceededTransferLimit),
      responseFormat: 'esri-json',
      spatialReference: json.spatialReference,
    };
  }

  if (useGeoJson) {
    const res = await postArcGisQuery(
      queryUrl,
      { ...baseParams, f: 'geojson' },
      signal
    );
    if (res.ok) {
      try {
        const json = (await res.json()) as GeoJsonQueryResponse;
        if (!json.error && Array.isArray(json.features)) {
          const exceeded = Boolean(
            json.exceededTransferLimit || json.properties?.exceededTransferLimit
          );
          const validFeatures = json.features.filter(
            (f) =>
              f?.geometry &&
              (f.geometry.type === 'Polygon' ||
                f.geometry.type === 'MultiPolygon')
          );
          return {
            features: validFeatures,
            rawCount: json.features.length,
            missingGeomCount: json.features.length - validFeatures.length,
            exceededTransferLimit: exceeded,
            responseFormat: 'geojson',
            spatialReference: { wkid: 4326 },
          };
        }
      } catch {
        // Non-JSON / incompatible GeoJSON payload -> fall through to Esri JSON
      }
    }
  }

  const res = await postArcGisQuery(
    queryUrl,
    { ...baseParams, f: 'json' },
    signal
  );
  if (!res.ok) {
    throw classifyHttpStatusError(res.status, 'consulta espacial', queryUrl);
  }
  const json = (await res.json()) as EsriJsonQueryResponse;
  if (json.error) {
    throw classifyArcGisErrorPayload(json.error, queryUrl);
  }

  const converted = convertEsriFeaturesToGeoJson(json.features ?? []);
  return {
    features: converted.features,
    rawCount: converted.rawCount,
    missingGeomCount: converted.missingGeomCount,
    exceededTransferLimit: Boolean(json.exceededTransferLimit),
    responseFormat: 'esri-json',
    spatialReference: json.spatialReference,
  };
}

async function fetchIntersectingObjectIds(params: {
  queryUrl: string;
  spatialFilter: {
    geometry: string;
    geometryType: 'esriGeometryPolygon' | 'esriGeometryEnvelope';
  };
  transport: 'fetch' | 'jsonp';
  signal?: AbortSignal;
}): Promise<{
  supported: boolean;
  objectIds: number[];
  objectIdFieldName?: string;
}> {
  const { queryUrl, spatialFilter, transport, signal } = params;
  const reqParams: Record<string, string> = {
    geometry: spatialFilter.geometry,
    geometryType: spatialFilter.geometryType,
    spatialRel: 'esriSpatialRelIntersects',
    inSR: '4326',
    returnIdsOnly: 'true',
    f: 'json',
  };

  let json: IdsOnlyResponse;
  if (transport === 'jsonp') {
    json = await fetchArcGisJsonp<IdsOnlyResponse>(
      queryUrl,
      reqParams,
      signal,
      RASTER_HTTP_TIMEOUT_MS
    );
  } else {
    const res = await postArcGisQuery(queryUrl, reqParams, signal);
    if (!res.ok) {
      return { supported: false, objectIds: [] };
    }
    json = (await res.json()) as IdsOnlyResponse;
  }

  if (json.error) {
    return { supported: false, objectIds: [] };
  }

  if (json.objectIds === null) {
    return {
      supported: true,
      objectIds: [],
      objectIdFieldName: json.objectIdFieldName,
    };
  }

  if (!Array.isArray(json.objectIds)) {
    return { supported: false, objectIds: [] };
  }

  const uniqueIds = Array.from(
    new Set(
      json.objectIds.filter(
        (id): id is number => typeof id === 'number' && Number.isFinite(id)
      )
    )
  ).sort((a, b) => a - b);

  return {
    supported: true,
    objectIds: uniqueIds,
    objectIdFieldName: json.objectIdFieldName,
  };
}

function deduplicateByOid(
  features: Feature[],
  oidField: string
): Feature[] {
  const seen = new Set<string>();
  const unique: Feature[] = [];
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const rawOid =
      props[oidField] ??
      props.OBJECTID ??
      props.OBJECTID_1 ??
      props.FID ??
      props.fid0;
    if (rawOid !== undefined && rawOid !== null && String(rawOid).trim() !== '') {
      const key = String(rawOid);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    unique.push(f);
  }
  return unique;
}

export async function queryArcGisLayerByAoi(params: {
  serviceUrl: string;
  provider: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  corsMode?: 'cors' | 'jsonp-fallback';
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<{
  features: Feature[];
  meta: InegiArcGisQueryMeta;
}> {
  const {
    serviceUrl,
    provider,
    studyAreaFeature,
    corsMode = 'cors',
    signal,
    onProgress,
  } = params;

  onProgress?.('Inspeccionando metadatos del servicio vectorial...');
  const layerMeta = await inspectArcGisLayerMetadata(serviceUrl, signal, corsMode);
  const queryUrl = `${layerMeta.url}/query`;
  const transport = layerMeta.transportUsed;

  if (!layerMeta.hasGeometryField) {
    throw new InegiArcGisRestError(
      'unsupported-format',
      `La capa «${layerMeta.name}» no expone campo de geometría poligonal en el servicio REST (Shape oculto en el servidor).`,
      { serviceUrl: layerMeta.url }
    );
  }

  let spatialFilter = buildSpatialFilterParams(studyAreaFeature, false);
  if (
    transport === 'jsonp' &&
    spatialFilter.geometry.length > JSONP_MAX_GEOMETRY_JSON_LEN
  ) {
    spatialFilter = buildSpatialFilterParams(studyAreaFeature, true);
  }

  const allFeatures: Feature[] = [];
  let pagesFetched = 0;
  let usedObjectIdPaging = false;
  let exceededLimitHandled = false;
  let truncatedAtSafetyCap = false;
  let expectedRecordCount: number | null = null;
  let lastFormat: 'geojson' | 'esri-json' =
    transport === 'fetch' && layerMeta.supportsGeoJson
      ? 'geojson'
      : 'esri-json';
  let detectedResponseSr: ArcGisSpatialReference | undefined = undefined;
  let effectiveOidField = layerMeta.objectIdField;

  onProgress?.(`Identificando polígonos que intersectan el AOI en ${layerMeta.name}...`);

  let idsProbe = await fetchIntersectingObjectIds({
    queryUrl,
    spatialFilter,
    transport,
    signal,
  });

  if (!idsProbe.supported && spatialFilter.geometryType === 'esriGeometryPolygon') {
    spatialFilter = buildSpatialFilterParams(studyAreaFeature, true);
    idsProbe = await fetchIntersectingObjectIds({
      queryUrl,
      spatialFilter,
      transport,
      signal,
    });
  }

  if (idsProbe.supported) {
    usedObjectIdPaging = true;
    if (idsProbe.objectIdFieldName) {
      effectiveOidField = idsProbe.objectIdFieldName;
    }

    const totalIds = idsProbe.objectIds.length;
    expectedRecordCount = Math.min(totalIds, MAX_ARCGIS_FEATURES_SAFETY_CAP);

    if (totalIds === 0) {
      return {
        features: [],
        meta: {
          serviceUrl: layerMeta.url,
          serviceName: layerMeta.name,
          provider,
          responseFormat: lastFormat,
          geometryQueryType: spatialFilter.geometryType,
          pagesFetched: 1,
          usedObjectIdPaging: true,
          exceededLimitHandled: false,
          truncatedAtSafetyCap: false,
          fieldsReturned: layerMeta.fields.map((f) => f.name),
          returnedSpatialReference: 'EPSG:4326 (WGS 84)',
          clientReprojected: false,
          transportMode:
            transport === 'jsonp'
              ? 'jsonp-esri-json'
              : lastFormat === 'geojson'
                ? 'fetch-geojson'
                : 'fetch-esri-json',
          expectedRecordCount: 0,
          retrievedRecordCount: 0,
        },
      };
    }

    const cappedIds = idsProbe.objectIds.slice(0, MAX_ARCGIS_FEATURES_SAFETY_CAP);
    if (totalIds > MAX_ARCGIS_FEATURES_SAFETY_CAP) {
      truncatedAtSafetyCap = true;
    }

    const initialChunkSize =
      transport === 'jsonp'
        ? JSONP_OID_CHUNK_SIZE
        : corsMode === 'jsonp-fallback'
          ? Math.min(layerMeta.maxRecordCount, LEGACY_FETCH_OID_CHUNK_SIZE)
          : Math.min(layerMeta.maxRecordCount, FETCH_OID_CHUNK_SIZE);

    const fetchAdaptiveBatch = async (ids: number[]): Promise<Feature[]> => {
      let page: PageFetchResult;
      try {
        page = await fetchSinglePage({
          queryUrl,
          baseParams: {
            objectIds: ids.join(','),
            outSR: '4326',
            outFields: '*',
            returnGeometry: 'true',
          },
          useGeoJson: transport === 'fetch' && lastFormat === 'geojson',
          transport,
          signal,
        });
      } catch (batchErr) {
        if ((batchErr as Error).name === 'AbortError') throw batchErr;
        if (
          ids.length > MIN_ADAPTIVE_OID_CHUNK &&
          batchErr instanceof InegiArcGisRestError &&
          (batchErr.category === 'service-unavailable' ||
            batchErr.category === 'query-error')
        ) {
          exceededLimitHandled = true;
          const mid = Math.ceil(ids.length / 2);
          const left = await fetchAdaptiveBatch(ids.slice(0, mid));
          const right = await fetchAdaptiveBatch(ids.slice(mid));
          return [...left, ...right];
        }
        throw batchErr;
      }

      pagesFetched += 1;
      lastFormat = page.responseFormat;
      if (page.spatialReference && !detectedResponseSr) {
        detectedResponseSr = page.spatialReference;
      }

      if (page.rawCount > 0 && page.features.length === 0) {
        throw new InegiArcGisRestError(
          'unsupported-format',
          `El servidor devolvió ${page.rawCount} registros sin geometría poligonal en «${layerMeta.name}» (campo Shape no expuesto).`,
          { serviceUrl: layerMeta.url }
        );
      }

      const wasTruncated =
        page.exceededTransferLimit || page.rawCount < ids.length;

      if (wasTruncated && ids.length > MIN_ADAPTIVE_OID_CHUNK) {
        exceededLimitHandled = true;
        const mid = Math.ceil(ids.length / 2);
        const left = await fetchAdaptiveBatch(ids.slice(0, mid));
        const right = await fetchAdaptiveBatch(ids.slice(mid));
        return [...left, ...right];
      }

      return page.features;
    };

    const totalChunks = Math.ceil(cappedIds.length / initialChunkSize);
    for (let c = 0; c < totalChunks; c++) {
      const chunk = cappedIds.slice(
        c * initialChunkSize,
        (c + 1) * initialChunkSize
      );
      onProgress?.(
        `Descargando bloque ${c + 1}/${totalChunks} (${allFeatures.length}/${cappedIds.length} polígonos) en ${layerMeta.name}...`
      );
      const batchFeatures = await fetchAdaptiveBatch(chunk);
      allFeatures.push(...batchFeatures);
    }
  } else {
    const makeBaseParams = (): Record<string, string> => ({
      geometry: spatialFilter.geometry,
      geometryType: spatialFilter.geometryType,
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
      outSR: '4326',
      outFields: '*',
      returnGeometry: 'true',
    });

    const pageSize = Math.min(layerMeta.maxRecordCount, 1000);
    let firstPage: PageFetchResult;

    try {
      const pageParams = layerMeta.supportsPagination
        ? {
            ...makeBaseParams(),
            resultOffset: '0',
            resultRecordCount: String(pageSize),
            orderByFields: `${effectiveOidField} ASC`,
          }
        : makeBaseParams();

      firstPage = await fetchSinglePage({
        queryUrl,
        baseParams: pageParams,
        useGeoJson: transport === 'fetch' && layerMeta.supportsGeoJson,
        transport,
        signal,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      if (spatialFilter.geometryType === 'esriGeometryPolygon') {
        spatialFilter = buildSpatialFilterParams(studyAreaFeature, true);
        const retryParams = layerMeta.supportsPagination
          ? {
              ...makeBaseParams(),
              resultOffset: '0',
              resultRecordCount: String(pageSize),
              orderByFields: `${effectiveOidField} ASC`,
            }
          : makeBaseParams();
        firstPage = await fetchSinglePage({
          queryUrl,
          baseParams: retryParams,
          useGeoJson: transport === 'fetch' && layerMeta.supportsGeoJson,
          transport,
          signal,
        });
      } else {
        throw err;
      }
    }

    pagesFetched += 1;
    lastFormat = firstPage.responseFormat;
    if (firstPage.spatialReference) {
      detectedResponseSr = firstPage.spatialReference;
    }

    if (firstPage.rawCount > 0 && firstPage.features.length === 0) {
      throw new InegiArcGisRestError(
        'unsupported-format',
        `El servicio devolvió ${firstPage.rawCount} registros sin geometría poligonal en «${layerMeta.name}».`,
        { serviceUrl: layerMeta.url }
      );
    }

    allFeatures.push(...firstPage.features);

    if (firstPage.exceededTransferLimit) {
      exceededLimitHandled = true;
      if (layerMeta.supportsPagination) {
        let offset = firstPage.features.length;
        let hasMore = firstPage.features.length > 0;

        while (hasMore && allFeatures.length < MAX_ARCGIS_FEATURES_SAFETY_CAP) {
          onProgress?.(
            `Recuperando página ${pagesFetched + 1} (${allFeatures.length} polígonos acumulados)...`
          );
          const nextPage = await fetchSinglePage({
            queryUrl,
            baseParams: {
              ...makeBaseParams(),
              resultOffset: String(offset),
              resultRecordCount: String(pageSize),
              orderByFields: `${effectiveOidField} ASC`,
            },
            useGeoJson: transport === 'fetch' && lastFormat === 'geojson',
            transport,
            signal,
          });
          pagesFetched += 1;
          lastFormat = nextPage.responseFormat;
          if (nextPage.features.length === 0) break;
          allFeatures.push(...nextPage.features);
          offset += nextPage.features.length;
          hasMore = nextPage.exceededTransferLimit;
        }

        if (hasMore && allFeatures.length >= MAX_ARCGIS_FEATURES_SAFETY_CAP) {
          truncatedAtSafetyCap = true;
        }
      } else {
        throw new InegiArcGisRestError(
          'incomplete-retrieval',
          `El servidor truncó la respuesta (exceededTransferLimit) y no admite paginación ni recuperación por ObjectIDs en «${layerMeta.name}».`,
          { serviceUrl: layerMeta.url }
        );
      }
    }
  }

  const deduped = deduplicateByOid(allFeatures, effectiveOidField);

  if (
    expectedRecordCount !== null &&
    expectedRecordCount > 0 &&
    deduped.length < expectedRecordCount
  ) {
    const missing = expectedRecordCount - deduped.length;
    const missingPct = (missing / expectedRecordCount) * 100;
    if (missing >= 2 && missingPct > 2) {
      throw new InegiArcGisRestError(
        'incomplete-retrieval',
        `Recuperación incompleta en «${layerMeta.name}»: el servidor reportó ${expectedRecordCount} polígonos que intersectan el AOI, pero solo se recuperaron ${deduped.length} (${missing} faltantes tras dividir bloques).`,
        { serviceUrl: layerMeta.url }
      );
    }
  }

  const crsChecked = inspectAndNormalizeSpatialReference({
    features: deduped,
    responseSpatialReference: detectedResponseSr,
    serviceUrl: layerMeta.url,
  });

  const fieldsReturned =
    crsChecked.features.length > 0 && crsChecked.features[0].properties
      ? Object.keys(crsChecked.features[0].properties as Record<string, unknown>)
      : layerMeta.fields.map((f) => f.name);

  const transportMode: InegiArcGisQueryMeta['transportMode'] =
    transport === 'jsonp'
      ? 'jsonp-esri-json'
      : lastFormat === 'geojson'
        ? 'fetch-geojson'
        : 'fetch-esri-json';

  return {
    features: crsChecked.features,
    meta: {
      serviceUrl: layerMeta.url,
      serviceName: layerMeta.name,
      provider,
      responseFormat: lastFormat,
      geometryQueryType: spatialFilter.geometryType,
      pagesFetched,
      usedObjectIdPaging,
      exceededLimitHandled,
      truncatedAtSafetyCap,
      fieldsReturned,
      returnedSpatialReference: crsChecked.returnedSpatialReference,
      clientReprojected: crsChecked.clientReprojected,
      transportMode,
      expectedRecordCount,
      retrievedRecordCount: crsChecked.features.length,
    },
  };
}
