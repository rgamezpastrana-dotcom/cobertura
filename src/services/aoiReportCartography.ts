import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import proj4 from 'proj4';
import {
  INEGI_MGEE_2025_METADATA,
  INEGI_MGEE_2025_STATES,
  MEXICO_GEOGRAPHIC_REFERENCES,
  type InegiStateGeometryFeature,
  type MexicoGeographicReferencePoint,
} from '../data/inegiMexicoStates';
import { safeGeometricUnion } from './topologyQualityControl';

export const MEXICO_LCC_EPSG = 'EPSG:6372';
export const MEXICO_LCC_PROJ4 =
  '+proj=lcc +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';
export const MEXICO_LCC_LABEL =
  'EPSG:6372 (ITRF2008 / Cónica Conforme de Lambert para México)';

export const MEXICO_NATIONAL_EQC_PROJ4 =
  '+proj=eqc +lat_ts=23.5 +lon_0=-102 +datum=WGS84 +units=m +no_defs';
export const MEXICO_NATIONAL_EQC_CODE = 'Equirectangular (WGS 84)';
export const MEXICO_NATIONAL_EQC_LABEL =
  'Equirectangular (WGS 84, paralelo estándar 23.5° N)';
export const MEXICO_NATIONAL_EQC_SHORT_LABEL =
  'Equirectangular (WGS 84, 23.5° N)';

export const WGS84_GEOGRAPHIC_LABEL =
  'EPSG:4326 (WGS 84, coordenadas geográficas)';
export const WEB_MERCATOR_LABEL =
  'EPSG:3857 (WGS 84 / Pseudo-Mercator)';

export const INEGI_MGEE_API_URL =
  'https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgee/';
export const INEGI_MGEM_API_BASE =
  'https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgem/';

const MUNICIPAL_FETCH_TIMEOUT_MS = 25000;
const STATE_FETCH_TIMEOUT_MS = 18000;

/** Typographic point to millimeter conversion factor (1 pt = 25.4 / 72 mm). */
export const PT_TO_MM = 25.4 / 72;

export interface BoundaryLineSymbologySpec {
  hex: string;
  rgb: [number, number, number];
  rgbaCanvas: string;
  widthPt: number;
  widthMm: number;
  opacity: number;
  dashed: false;
  fill: null;
}

/**
 * Unified default cartographic symbology for administrative boundaries and AOI contour
 * shared across the PDF scientific report and standalone PNG / PDF exports.
 *
 * Visual hierarchy (bottom to top over thematic polygons):
 *  1. Municipal boundaries: continuous #8C969C, 0.6 pt, 100% opacity, no fill
 *  2. State boundaries: continuous #475A60, 1.2 pt, 100% opacity, no fill (coincident with municipal)
 *  3. AOI outline: continuous dark red #B52B27, 1.2 pt, 100% opacity (with crisp white halo)
 */
export const ADMINISTRATIVE_BOUNDARY_SYMBOLOGY: {
  municipal: BoundaryLineSymbologySpec;
  state: BoundaryLineSymbologySpec;
  aoi: BoundaryLineSymbologySpec & { haloWidthPt: number; haloWidthMm: number };
} = {
  municipal: {
    hex: '#8C969C',
    rgb: [140, 150, 156],
    rgbaCanvas: 'rgba(140, 150, 156, 1)',
    widthPt: 0.6,
    widthMm: 0.6 * PT_TO_MM,
    opacity: 1.0,
    dashed: false,
    fill: null,
  },
  state: {
    hex: '#475A60',
    rgb: [71, 90, 96],
    rgbaCanvas: 'rgba(71, 90, 96, 1)',
    widthPt: 1.2,
    widthMm: 1.2 * PT_TO_MM,
    opacity: 1.0,
    dashed: false,
    fill: null,
  },
  aoi: {
    hex: '#B52B27',
    rgb: [181, 43, 39],
    rgbaCanvas: 'rgba(181, 43, 39, 1)',
    widthPt: 1.2,
    widthMm: 1.2 * PT_TO_MM,
    haloWidthPt: 2.0,
    haloWidthMm: 2.0 * PT_TO_MM,
    opacity: 1.0,
    dashed: false,
    fill: null,
  },
};

export interface ResolvedBoundaryLineStyle {
  hex: string;
  rgb: [number, number, number];
  rgbaCanvas: string;
  widthPt: number;
  widthMm: number;
  opacity: number;
}

export function resolveBoundaryLineStyle(params: {
  colorHex?: string;
  widthPt?: number;
  opacity?: number;
  fallback: BoundaryLineSymbologySpec;
}): ResolvedBoundaryLineStyle {
  const { colorHex, widthPt, opacity, fallback } = params;
  const cleanHex =
    typeof colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(colorHex.trim())
      ? colorHex.trim().toUpperCase()
      : fallback.hex;
  const r = Number.parseInt(cleanHex.slice(1, 3), 16);
  const g = Number.parseInt(cleanHex.slice(3, 5), 16);
  const b = Number.parseInt(cleanHex.slice(5, 7), 16);
  const safeWidthPt =
    typeof widthPt === 'number' && Number.isFinite(widthPt)
      ? Math.max(0.15, Math.min(4.0, widthPt))
      : fallback.widthPt;
  const safeOpacity =
    typeof opacity === 'number' && Number.isFinite(opacity)
      ? Math.max(0.1, Math.min(1.0, opacity))
      : fallback.opacity;

  return {
    hex: cleanHex,
    rgb: [r, g, b],
    rgbaCanvas: `rgba(${r}, ${g}, ${b}, ${Number(safeOpacity.toFixed(3))})`,
    widthPt: safeWidthPt,
    widthMm: safeWidthPt * PT_TO_MM,
    opacity: safeOpacity,
  };
}

export interface InegiMunicipalityFeature {
  cvegeo: string;
  cve_ent: string;
  cve_mun: string;
  nomgeo: string;
  pobTotal: number;
  centroid: [number, number]; // [lng, lat]
  bbox: [number, number, number, number];
  geometry: Polygon | MultiPolygon;
}

export interface DissolvedStateBoundary {
  cve_ent: string;
  nomgeo: string;
  municipalityCount: number;
  bbox: [number, number, number, number];
  geometry: Polygon | MultiPolygon;
  coincidentWithMunicipalities: boolean;
}

export interface CartographicProjectionSpec {
  code: string; // e.g. 'EPSG:6372', 'EPSG:32614', 'EPSG:3857', 'Equirectangular (WGS 84)'
  label: string; // Full scientific human-readable label
  shortLabel: string; // Compact label for map metadata box
  isMetric: boolean;
  forward: (lng: number, lat: number) => [number, number];
  inverse: (x: number, y: number) => [number, number];
}

export interface ProjectedViewport {
  projection: CartographicProjectionSpec;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  groundWidthMeters: number;
  scaleBarMeters: number;
  scaleBarLabel: string;
  representativeScaleLabel: string;
  geoBounds: [number, number, number, number]; // [west, south, east, north]
  project: (lng: number, lat: number) => [number, number];
  projectProjected: (mx: number, my: number) => [number, number];
}

// Register official Mexico LCC & National Equirectangular projections once
const lccConverter = proj4('EPSG:4326', MEXICO_LCC_PROJ4);
const eqcConverter = proj4('EPSG:4326', MEXICO_NATIONAL_EQC_PROJ4);

export function createMexicoLccProjection(): CartographicProjectionSpec {
  return {
    code: MEXICO_LCC_EPSG,
    label: MEXICO_LCC_LABEL,
    shortLabel: 'EPSG:6372 (LCC México)',
    isMetric: true,
    forward: (lng, lat) => {
      const clampedLat = Math.max(-80, Math.min(84, lat));
      const res = lccConverter.forward([lng, clampedLat]);
      return [res[0], res[1]];
    },
    inverse: (x, y) => {
      const res = lccConverter.inverse([x, y]);
      return [res[0], res[1]];
    },
  };
}

/**
 * Equirectangular (Plate Carrée) projection centered on Mexico with standard parallel
 * at 23.5° N (WGS 84). Produces an exact regular rectangular graticule (straight
 * orthogonal parallels & meridians) while preserving true East-West / North-South
 * proportions across Mexico without latitudinal stretching.
 */
export function createMexicoNationalEquirectangularProjection(): CartographicProjectionSpec {
  return {
    code: MEXICO_NATIONAL_EQC_CODE,
    label: MEXICO_NATIONAL_EQC_LABEL,
    shortLabel: MEXICO_NATIONAL_EQC_SHORT_LABEL,
    isMetric: true,
    forward: (lng, lat) => {
      const clampedLat = Math.max(-85, Math.min(85, lat));
      const res = eqcConverter.forward([lng, clampedLat]);
      return [res[0], res[1]];
    },
    inverse: (x, y) => {
      const res = eqcConverter.inverse([x, y]);
      return [res[0], res[1]];
    },
  };
}

export function createUtmProjection(
  centroidLng: number,
  centroidLat: number
): CartographicProjectionSpec {
  const zone = Math.max(1, Math.min(60, Math.floor((centroidLng + 180) / 6) + 1));
  const isNorth = centroidLat >= 0;
  const epsgCode = isNorth ? `EPSG:${32600 + zone}` : `EPSG:${32700 + zone}`;
  const hemi = isNorth ? 'N' : 'S';
  const utmDef = `+proj=utm +zone=${zone} ${isNorth ? '' : '+south '}+datum=WGS84 +units=m +no_defs`;
  const converter = proj4('EPSG:4326', utmDef);

  return {
    code: epsgCode,
    label: `${epsgCode} (WGS 84 / UTM zona ${zone}${hemi})`,
    shortLabel: `${epsgCode} (UTM ${zone}${hemi})`,
    isMetric: true,
    forward: (lng, lat) => {
      const res = converter.forward([lng, Math.max(-80, Math.min(84, lat))]);
      return [res[0], res[1]];
    },
    inverse: (x, y) => {
      const res = converter.inverse([x, y]);
      return [res[0], res[1]];
    },
  };
}

const mercConverter = proj4('EPSG:4326', 'EPSG:3857');

export function createWebMercatorProjection(): CartographicProjectionSpec {
  return {
    code: 'EPSG:3857',
    label: WEB_MERCATOR_LABEL,
    shortLabel: 'EPSG:3857 (Pseudo-Mercator)',
    isMetric: true,
    forward: (lng, lat) => {
      const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
      const res = mercConverter.forward([lng, clampedLat]);
      return [res[0], res[1]];
    },
    inverse: (x, y) => {
      const res = mercConverter.inverse([x, y]);
      return [res[0], res[1]];
    },
  };
}

/**
 * Selects the cartographically appropriate projected CRS for a regional or local map
 * based on its centroid and longitudinal span (UTM for local/regional extents <= 10° wide;
 * official Mexico LCC EPSG:6372 for broad multi-zone Mexican extents).
 */
export function selectAppropriateProjectedCrs(
  bbox: [number, number, number, number],
  centroidLng: number,
  centroidLat: number
): CartographicProjectionSpec {
  const spanLng = Math.abs(bbox[2] - bbox[0]);
  const isInMexico =
    centroidLng >= -119.5 &&
    centroidLng <= -85.0 &&
    centroidLat >= 13.0 &&
    centroidLat <= 34.0;

  if (isInMexico && spanLng > 8.5) {
    return createMexicoLccProjection();
  }
  return createUtmProjection(centroidLng, centroidLat);
}

export function pickNiceScaleMeters(maxMeters: number): number {
  const candidates = [
    25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000,
    50000, 100000, 150000, 200000, 250000, 500000, 750000, 1000000,
  ];
  let best = candidates[0];
  for (const c of candidates) {
    if (c <= maxMeters) best = c;
  }
  return best;
}

export function formatScaleDistance(meters: number): string {
  if (meters >= 1000) {
    const km = meters / 1000;
    return Number.isInteger(km)
      ? `${km.toLocaleString('es-MX')} km`
      : `${km.toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function formatRepresentativeScale(
  groundWidthMeters: number,
  physicalWidthMm: number
): string {
  if (
    !Number.isFinite(groundWidthMeters) ||
    !Number.isFinite(physicalWidthMm) ||
    physicalWidthMm <= 0 ||
    groundWidthMeters <= 0
  ) {
    return 'No disponible';
  }
  const rawDenom = (groundWidthMeters * 1000) / physicalWidthMm;
  // Round to a clean cartographic denominator (nearest 1,000 / 5,000 / 10,000 / 50,000)
  let step = 100;
  if (rawDenom >= 1_000_000) step = 50_000;
  else if (rawDenom >= 200_000) step = 10_000;
  else if (rawDenom >= 50_000) step = 5_000;
  else if (rawDenom >= 10_000) step = 1_000;
  else if (rawDenom >= 2_000) step = 500;
  const rounded = Math.max(100, Math.round(rawDenom / step) * step);
  return `1:${rounded.toLocaleString('en-US')}`;
}

/**
 * Computes a mathematically distortion-free (1:1 aspect ratio in projected meters)
 * viewport mapping for any set of geographic coordinates or bounding box.
 */
export function buildProjectedViewport(params: {
  projection: CartographicProjectionSpec;
  targetBbox: [number, number, number, number]; // [west, south, east, north]
  samplePoints?: Position[];
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  physicalWidthMm: number;
  padRatio?: number;
}): ProjectedViewport {
  const {
    projection,
    targetBbox,
    samplePoints,
    frameX,
    frameY,
    frameW,
    frameH,
    physicalWidthMm,
    padRatio = 0.12,
  } = params;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const includeLngLat = (lng: number, lat: number) => {
    const [px, py] = projection.forward(lng, lat);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  };

  if (samplePoints && samplePoints.length > 0) {
    for (const pt of samplePoints) {
      includeLngLat(pt[0], pt[1]);
    }
  } else {
    // Sample edges of bbox densely to capture curved parallels in LCC projections
    const [w, s, e, n] = targetBbox;
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      includeLngLat(w + (e - w) * t, s);
      includeLngLat(w + (e - w) * t, n);
      includeLngLat(w, s + (n - s) * t);
      includeLngLat(e, s + (n - s) * t);
    }
  }

  const rawSpanX = Math.max(100, maxX - minX);
  const rawSpanY = Math.max(100, maxY - minY);
  minX -= rawSpanX * padRatio;
  maxX += rawSpanX * padRatio;
  minY -= rawSpanY * padRatio;
  maxY += rawSpanY * padRatio;

  // Enforce exact 1:1 projected aspect ratio (zero geometric stretching)
  const targetRatio = frameW / Math.max(1, frameH);
  const curSpanX = maxX - minX;
  const curSpanY = maxY - minY;
  const curRatio = curSpanX / Math.max(1, curSpanY);

  if (curRatio < targetRatio) {
    const desiredX = curSpanY * targetRatio;
    const extra = (desiredX - curSpanX) / 2;
    minX -= extra;
    maxX += extra;
  } else {
    const desiredY = curSpanX / targetRatio;
    const extra = (desiredY - curSpanY) / 2;
    minY -= extra;
    maxY += extra;
  }

  // Compute true ground width in meters along center latitude (accounts for Web Mercator cos(lat) factor!)
  const midY = (minY + maxY) / 2;
  const leftGeo = projection.inverse(minX, midY);
  const rightGeo = projection.inverse(maxX, midY);
  const groundWidthMeters = Math.max(
    10,
    turf.distance(leftGeo, rightGeo, { units: 'kilometers' }) * 1000
  );

  const scaleBarMeters = pickNiceScaleMeters(groundWidthMeters * 0.28);
  const scaleBarLabel = formatScaleDistance(scaleBarMeters);
  const representativeScaleLabel = formatRepresentativeScale(
    groundWidthMeters,
    physicalWidthMm
  );

  // Inverse-project frame corners/edges to determine visible WGS84 lon/lat extent for graticule
  let geoWest = Infinity;
  let geoEast = -Infinity;
  let geoSouth = Infinity;
  let geoNorth = -Infinity;
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const samples: Array<[number, number]> = [
      projection.inverse(minX + (maxX - minX) * t, minY),
      projection.inverse(minX + (maxX - minX) * t, maxY),
      projection.inverse(minX, minY + (maxY - minY) * t),
      projection.inverse(maxX, minY + (maxY - minY) * t),
    ];
    for (const [glng, glat] of samples) {
      if (!Number.isFinite(glng) || !Number.isFinite(glat)) continue;
      if (glng < geoWest) geoWest = glng;
      if (glng > geoEast) geoEast = glng;
      if (glat < geoSouth) geoSouth = glat;
      if (glat > geoNorth) geoNorth = glat;
    }
  }

  const projectProjected = (mx: number, my: number): [number, number] => [
    frameX + ((mx - minX) / (maxX - minX)) * frameW,
    frameY + ((maxY - my) / (maxY - minY)) * frameH,
  ];

  const project = (lng: number, lat: number): [number, number] => {
    const [mx, my] = projection.forward(lng, lat);
    return projectProjected(mx, my);
  };

  return {
    projection,
    minX,
    maxX,
    minY,
    maxY,
    frameX,
    frameY,
    frameW,
    frameH,
    groundWidthMeters,
    scaleBarMeters,
    scaleBarLabel,
    representativeScaleLabel,
    geoBounds: [geoWest, geoSouth, geoEast, geoNorth],
    project,
    projectProjected,
  };
}

/**
 * Identifies Mexican federal entities genuinely intersecting the AOI using the official
 * INEGI Marco Geoestadístico (Dec 2025) state MultiPolygon geometries.
 * Works dynamically for ANY AOI in Mexico (never hardcoded to any states).
 */
export function findOfficialIntersectingStates(
  studyAreaFeature: Feature<Polygon | MultiPolygon>
): InegiStateGeometryFeature[] {
  const aoiBbox = turf.bbox(studyAreaFeature);
  const candidates = INEGI_MGEE_2025_STATES.filter((st) => {
    const b = st.properties.bbox;
    return (
      b[0] <= aoiBbox[2] &&
      b[2] >= aoiBbox[0] &&
      b[1] <= aoiBbox[3] &&
      b[3] >= aoiBbox[1]
    );
  });

  const exact: InegiStateGeometryFeature[] = [];
  for (const st of candidates) {
    try {
      if (turf.booleanIntersects(studyAreaFeature, st)) {
        exact.push(st);
      }
    } catch {
      // Fallback to bbox overlap if topology error occurs
      exact.push(st);
    }
  }
  return exact;
}

/**
 * Finds all official INEGI 2025 federal entities whose bounding box intersects
 * a given geographic viewport, so municipal geometries can be fetched for every
 * state visible inside the main thematic map frame.
 */
export function findOfficialStatesInBbox(
  bbox: [number, number, number, number]
): InegiStateGeometryFeature[] {
  return INEGI_MGEE_2025_STATES.filter((st) => {
    const b = st.properties.bbox;
    return (
      b[0] <= bbox[2] &&
      b[2] >= bbox[0] &&
      b[1] <= bbox[3] &&
      b[3] >= bbox[1]
    );
  });
}

/**
 * Derives exact state boundaries for the main thematic map by dissolving official
 * INEGI Marco Geoestadístico municipal geometries grouped by `cve_ent`.
 *
 * Guarantees:
 *  - State and municipal boundaries come from the EXACT same INEGI edition & CRS.
 *  - Shared borders retain full municipal vertex detail with zero independent simplification.
 *  - Preserves multipolygons and interior rings without bridging disjoint parts.
 *  - Verifies geometric coincidence via dissolved-vs-constituent area agreement.
 *
 * When `viewportBounds` is supplied, dissolves all municipalities of each entity
 * that intersect an expanded neighborhood around the viewport so internal shared
 * borders inside the visible map frame dissolve cleanly without artificial edges.
 */
export function dissolveMunicipalitiesIntoStateBoundaries(
  municipalities: InegiMunicipalityFeature[],
  viewportBounds?: [number, number, number, number]
): DissolvedStateBoundary[] {
  if (!municipalities || municipalities.length === 0) return [];

  // Group municipalities by federal entity clave (`cve_ent`)
  const byEntity = new Map<string, InegiMunicipalityFeature[]>();
  for (const mun of municipalities) {
    const clave = String(mun.cve_ent || '').padStart(2, '0');
    if (!clave || clave === '00') continue;
    let list = byEntity.get(clave);
    if (!list) {
      list = [];
      byEntity.set(clave, list);
    }
    list.push(mun);
  }

  // Filter to municipalities intersecting the viewport plus a tight buffer so
  // dissolution preserves every visible shared edge without sweeping distant counties.
  let expandedBounds: [number, number, number, number] | null = null;
  if (viewportBounds) {
    const spanX = Math.max(0.05, viewportBounds[2] - viewportBounds[0]);
    const spanY = Math.max(0.05, viewportBounds[3] - viewportBounds[1]);
    const padX = Math.max(0.06, spanX * 0.25);
    const padY = Math.max(0.06, spanY * 0.25);
    expandedBounds = [
      viewportBounds[0] - padX,
      viewportBounds[1] - padY,
      viewportBounds[2] + padX,
      viewportBounds[3] + padY,
    ];
  }

  const dissolved: DissolvedStateBoundary[] = [];

  for (const [cve_ent, entityMuns] of byEntity.entries()) {
    const candidates = expandedBounds
      ? entityMuns.filter(
          (m) =>
            m.bbox[2] >= expandedBounds![0] &&
            m.bbox[0] <= expandedBounds![2] &&
            m.bbox[3] >= expandedBounds![1] &&
            m.bbox[1] <= expandedBounds![3]
        )
      : entityMuns;

    if (candidates.length === 0) continue;

    const features: Array<Feature<Polygon | MultiPolygon>> = candidates.map(
      (m) => ({
        type: 'Feature',
        properties: { cvegeo: m.cvegeo, cve_ent },
        geometry: m.geometry,
      })
    );

    const sumConstituentAreaM2 = features.reduce((acc, f) => {
      try {
        return acc + turf.area(f);
      } catch {
        return acc;
      }
    }, 0);

    const unioned = safeGeometricUnion(features);
    if (
      !unioned ||
      !unioned.geometry ||
      (unioned.geometry.type !== 'Polygon' &&
        unioned.geometry.type !== 'MultiPolygon')
    ) {
      continue;
    }

    let dissolvedAreaM2 = 0;
    try {
      dissolvedAreaM2 = turf.area(unioned);
    } catch {
      continue;
    }
    if (!Number.isFinite(dissolvedAreaM2) || dissolvedAreaM2 <= 0) continue;

    // Verify geometric coincidence: dissolved area must agree tightly with constituent municipalities
    const relDiff =
      sumConstituentAreaM2 > 0
        ? Math.abs(dissolvedAreaM2 - sumConstituentAreaM2) /
          sumConstituentAreaM2
        : 0;
    if (relDiff > 0.03) {
      // Topology discrepancy too large to guarantee exact coincidence -> skip rather than draw bad borders
      continue;
    }

    const b = turf.bbox(unioned);
    const officialState = INEGI_MGEE_2025_STATES.find(
      (s) => s.properties.cve_ent === cve_ent
    );

    dissolved.push({
      cve_ent,
      nomgeo: officialState?.properties.nomgeo ?? `Entidad ${cve_ent}`,
      municipalityCount: candidates.length,
      bbox: [b[0], b[1], b[2], b[3]],
      geometry: unioned.geometry,
      coincidentWithMunicipalities: true,
    });
  }

  return dissolved;
}

// Cached national outer contour of Mexico (union of all 32 INEGI MGEE 2025 entities)
// so coastline & international borders render crisply above thin internal state dividers.
let cachedNationalMexicoOuterContour: Polygon | MultiPolygon | null | undefined =
  undefined;

export function getNationalMexicoOuterContour(): Polygon | MultiPolygon | null {
  if (cachedNationalMexicoOuterContour !== undefined) {
    return cachedNationalMexicoOuterContour;
  }
  try {
    const stateFeatures: Array<Feature<Polygon | MultiPolygon>> =
      INEGI_MGEE_2025_STATES.map((st) => ({
        type: 'Feature',
        properties: { cve_ent: st.properties.cve_ent },
        geometry: st.geometry,
      }));
    const merged = safeGeometricUnion(stateFeatures);
    const geom = merged?.geometry ?? null;
    if (!geom) {
      cachedNationalMexicoOuterContour = null;
    } else if (geom.type === 'Polygon') {
      // Retain only outer national coastline ring (drop microscopic inter-state sliver holes)
      cachedNationalMexicoOuterContour = {
        type: 'Polygon',
        coordinates: [geom.coordinates[0]],
      };
    } else {
      // MultiPolygon: retain outer ring of mainland + every island, dropping sliver holes
      cachedNationalMexicoOuterContour = {
        type: 'MultiPolygon',
        coordinates: geom.coordinates
          .filter((poly) => poly.length > 0 && poly[0].length >= 4)
          .map((poly) => [poly[0]]),
      };
    }
  } catch {
    cachedNationalMexicoOuterContour = null;
  }
  return cachedNationalMexicoOuterContour;
}

// Session caches for live official INEGI Marco Geoestadístico (dic. 2025) boundaries per entity clave
const municipalCache = new Map<string, InegiMunicipalityFeature[]>();
const officialStateCache = new Map<string, DissolvedStateBoundary>();

function computeFastGeometryBbox(
  geom: Polygon | MultiPolygon
): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const rings of polys) {
    for (const ring of rings) {
      for (const pt of ring) {
        if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
        if (pt[0] < minX) minX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] > maxY) maxY = pt[1];
      }
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : [0, 0, 0, 0];
}

async function fetchJsonWithTimeoutAndRetry(params: {
  url: string;
  timeoutMs: number;
  retries?: number;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; data?: unknown; errorReason?: string }> {
  const { url, timeoutMs, retries = 1, signal } = params;
  let lastError = 'Sin respuesta del servicio';

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      return { ok: false, errorReason: 'Consulta cancelada por el usuario' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await fetch(url, {
        mode: 'cors',
        signal: controller.signal,
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status} (${res.statusText || 'error del servidor'})`;
        continue;
      }
      const data = await res.json();
      return { ok: true, data };
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, errorReason: 'Consulta cancelada por el usuario' };
      }
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s)`
          : err instanceof Error
            ? err.message
            : 'Error de red o CORS';
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return { ok: false, errorReason: lastError };
}

/**
 * Fetches official INEGI Marco Geoestadístico (dic. 2025) municipal boundaries
 * in parallel for the requested state claves via:
 *   https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgem/{cve_ent}
 * Preserves exact original geometries and returns explicit failure diagnostics
 * if any entity cannot be retrieved.
 */
export async function fetchInegiMunicipalitiesForEntities(params: {
  entityClaves: string[];
  disableExternalFetch?: boolean;
  signal?: AbortSignal;
}): Promise<{
  municipalities: InegiMunicipalityFeature[];
  loadedFromNetwork: boolean;
  failedClaves: string[];
  errorDetails: string[];
}> {
  const { entityClaves, disableExternalFetch = false, signal } = params;
  const uniqueClaves = Array.from(
    new Set(entityClaves.map((c) => c.padStart(2, '0')))
  ).slice(0, 6);

  if (uniqueClaves.length === 0) {
    return {
      municipalities: [],
      loadedFromNetwork: false,
      failedClaves: [],
      errorDetails: [],
    };
  }

  const all: InegiMunicipalityFeature[] = [];
  const failedClaves: string[] = [];
  const errorDetails: string[] = [];
  let anyFetched = false;

  const tasks = uniqueClaves.map(async (clave) => {
    const cached = municipalCache.get(clave);
    if (cached) {
      return { clave, items: cached, fromNetwork: false, error: null as string | null };
    }
    if (disableExternalFetch || typeof fetch !== 'function') {
      return {
        clave,
        items: [] as InegiMunicipalityFeature[],
        fromNetwork: false,
        error: 'Consulta externa deshabilitada',
      };
    }

    const res = await fetchJsonWithTimeoutAndRetry({
      url: `${INEGI_MGEM_API_BASE}${clave}`,
      timeoutMs: MUNICIPAL_FETCH_TIMEOUT_MS,
      retries: 1,
      signal,
    });

    if (!res.ok) {
      return {
        clave,
        items: [] as InegiMunicipalityFeature[],
        fromNetwork: false,
        error: res.errorReason ?? 'Error al consultar límites municipales',
      };
    }

    const json = res.data as {
      features?: Array<{
        properties?: Record<string, unknown>;
        geometry?: Polygon | MultiPolygon;
      }>;
    };
    if (!Array.isArray(json?.features)) {
      return {
        clave,
        items: [] as InegiMunicipalityFeature[],
        fromNetwork: false,
        error: 'Respuesta GeoJSON municipal sin colección de geometrías',
      };
    }

    const parsed: InegiMunicipalityFeature[] = [];
    for (const f of json.features) {
      if (
        !f.geometry ||
        (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')
      ) {
        continue;
      }
      const props = f.properties ?? {};
      const exactGeom: Polygon | MultiPolygon = f.geometry;
      const b = computeFastGeometryBbox(exactGeom);
      if (b[2] <= b[0] || b[3] <= b[1]) continue;

      parsed.push({
        cvegeo: String(props.cvegeo ?? ''),
        cve_ent: String(props.cve_ent ?? clave).padStart(2, '0'),
        cve_mun: String(props.cve_mun ?? ''),
        nomgeo: String(props.nomgeo ?? ''),
        pobTotal: Number(props.pob_total ?? 0) || 0,
        centroid: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
        bbox: b,
        geometry: exactGeom,
      });
    }

    if (parsed.length > 0) {
      municipalCache.set(clave, parsed);
      return { clave, items: parsed, fromNetwork: true, error: null as string | null };
    }
    return {
      clave,
      items: [] as InegiMunicipalityFeature[],
      fromNetwork: false,
      error: 'El servicio municipal no devolvió polígonos válidos',
    };
  });

  const results = await Promise.all(tasks);
  for (const r of results) {
    if (r.items.length > 0) {
      all.push(...r.items);
      if (r.fromNetwork) anyFetched = true;
    } else if (r.error) {
      failedClaves.push(r.clave);
      errorDetails.push(`Entidad ${r.clave}: ${r.error}`);
    }
  }

  return {
    municipalities: all,
    loadedFromNetwork: anyFetched,
    failedClaves,
    errorDetails,
  };
}

/**
 * Fetches official full-resolution INEGI Marco Geoestadístico (dic. 2025) state
 * boundaries in parallel via:
 *   https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgee/{cve_ent}
 * This service is published from the EXACT same INEGI Marco Geoestadístico edition
 * as `mgem/{cve_ent}` and shares 100% identical border vertices without independent
 * simplification or client-side polygon-union CPU bottlenecks.
 */
export async function fetchInegiOfficialStatesForEntities(params: {
  entityClaves: string[];
  disableExternalFetch?: boolean;
  signal?: AbortSignal;
}): Promise<{
  states: DissolvedStateBoundary[];
  loadedFromNetwork: boolean;
  failedClaves: string[];
  errorDetails: string[];
}> {
  const { entityClaves, disableExternalFetch = false, signal } = params;
  const uniqueClaves = Array.from(
    new Set(entityClaves.map((c) => c.padStart(2, '0')))
  ).slice(0, 6);

  if (uniqueClaves.length === 0) {
    return {
      states: [],
      loadedFromNetwork: false,
      failedClaves: [],
      errorDetails: [],
    };
  }

  const states: DissolvedStateBoundary[] = [];
  const failedClaves: string[] = [];
  const errorDetails: string[] = [];
  let anyFetched = false;

  const tasks = uniqueClaves.map(async (clave) => {
    const cached = officialStateCache.get(clave);
    if (cached) {
      return { clave, state: cached, fromNetwork: false, error: null as string | null };
    }
    if (disableExternalFetch || typeof fetch !== 'function') {
      return {
        clave,
        state: null as DissolvedStateBoundary | null,
        fromNetwork: false,
        error: 'Consulta externa deshabilitada',
      };
    }

    const res = await fetchJsonWithTimeoutAndRetry({
      url: `${INEGI_MGEE_API_URL}${clave}`,
      timeoutMs: STATE_FETCH_TIMEOUT_MS,
      retries: 1,
      signal,
    });

    if (!res.ok) {
      return {
        clave,
        state: null as DissolvedStateBoundary | null,
        fromNetwork: false,
        error: res.errorReason ?? 'Error al consultar límite estatal',
      };
    }

    const json = res.data as {
      features?: Array<{
        properties?: Record<string, unknown>;
        geometry?: Polygon | MultiPolygon;
      }>;
    };
    const feat = Array.isArray(json?.features) ? json.features[0] : null;
    if (
      !feat?.geometry ||
      (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon')
    ) {
      return {
        clave,
        state: null as DissolvedStateBoundary | null,
        fromNetwork: false,
        error: 'Respuesta GeoJSON estatal sin geometría válida',
      };
    }

    const exactGeom = feat.geometry;
    const b = computeFastGeometryBbox(exactGeom);
    if (b[2] <= b[0] || b[3] <= b[1]) {
      return {
        clave,
        state: null as DissolvedStateBoundary | null,
        fromNetwork: false,
        error: 'Geometría estatal con extensión inválida',
      };
    }

    const officialMeta = INEGI_MGEE_2025_STATES.find(
      (s) => s.properties.cve_ent === clave
    );
    const props = feat.properties ?? {};
    const parsed: DissolvedStateBoundary = {
      cve_ent: String(props.cve_ent ?? clave).padStart(2, '0'),
      nomgeo: String(
        props.nomgeo ?? officialMeta?.properties.nomgeo ?? `Entidad ${clave}`
      ),
      municipalityCount: 0,
      bbox: b,
      geometry: exactGeom,
      coincidentWithMunicipalities: true,
    };

    officialStateCache.set(clave, parsed);
    return { clave, state: parsed, fromNetwork: true, error: null as string | null };
  });

  const results = await Promise.all(tasks);
  for (const r of results) {
    if (r.state) {
      states.push(r.state);
      if (r.fromNetwork) anyFetched = true;
    } else if (r.error) {
      failedClaves.push(r.clave);
      errorDetails.push(`Entidad ${r.clave}: ${r.error}`);
    }
  }

  return {
    states,
    loadedFromNetwork: anyFetched,
    failedClaves,
    errorDetails,
  };
}

/**
 * Selects non-overlapping reference localities and physiographic landmarks
 * inside a given geographic bounding box, optionally supplemented by major
 * municipal seats from live INEGI `mgem` responses.
 */
export function selectReferenceToponymyForExtent(params: {
  geoBounds: [number, number, number, number];
  municipalities?: InegiMunicipalityFeature[];
  preferredEntityClaves?: Set<string>;
  maxItems?: number;
}): MexicoGeographicReferencePoint[] {
  const {
    geoBounds,
    municipalities = [],
    preferredEntityClaves,
    maxItems = 10,
  } = params;
  const [west, south, east, north] = geoBounds;
  const padX = (east - west) * 0.04;
  const padY = (north - south) * 0.04;

  const inBounds = MEXICO_GEOGRAPHIC_REFERENCES.filter(
    (pt) =>
      pt.lng >= west + padX &&
      pt.lng <= east - padX &&
      pt.lat >= south + padY &&
      pt.lat <= north - padY
  );

  // Supplement with top populated municipal seats from live INEGI mgem if sparse
  const merged: MexicoGeographicReferencePoint[] = [...inBounds];
  const existingNames = new Set(
    merged.map((m) => m.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
  );

  if (municipalities.length > 0 && merged.length < maxItems) {
    const munInBounds = municipalities
      .filter(
        (m) =>
          m.nomgeo &&
          m.centroid[0] >= west + padX &&
          m.centroid[0] <= east - padX &&
          m.centroid[1] >= south + padY &&
          m.centroid[1] <= north - padY
      )
      .sort((a, b) => b.pobTotal - a.pobTotal);

    for (const m of munInBounds) {
      const norm = m.nomgeo
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (existingNames.has(norm)) continue;
      existingNames.add(norm);
      merged.push({
        name: m.nomgeo,
        kind: 'city',
        lng: m.centroid[0],
        lat: m.centroid[1],
        entityClave: m.cve_ent,
        priority: m.pobTotal >= 50_000 ? 2 : 3,
      });
      if (merged.length >= maxItems * 2) break;
    }
  }

  // Sort by entity relevance first (when preferredEntityClaves provided), then priority & peaks
  merged.sort((a, b) => {
    if (preferredEntityClaves && preferredEntityClaves.size > 0) {
      const aPref = a.entityClave && preferredEntityClaves.has(a.entityClave) ? 0 : 1;
      const bPref = b.entityClave && preferredEntityClaves.has(b.entityClave) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
    }
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.kind === 'peak' && b.kind !== 'peak') return -1;
    if (b.kind === 'peak' && a.kind !== 'peak') return 1;
    return 0;
  });

  const minDistLng = (east - west) * 0.14;
  const minDistLat = (north - south) * 0.11;
  const selected: MexicoGeographicReferencePoint[] = [];

  for (const cand of merged) {
    if (selected.length >= maxItems) break;
    const tooClose = selected.some(
      (s) =>
        Math.abs(s.lng - cand.lng) < minDistLng &&
        Math.abs(s.lat - cand.lat) < minDistLat
    );
    if (!tooClose) {
      selected.push(cand);
    }
  }

  return selected;
}

export function isPointInMexicoExtent(lng: number, lat: number): boolean {
  return lng >= -119.5 && lng <= -85.0 && lat >= 13.0 && lat <= 34.0;
}

/** Framing extent for UBICACIÓN EN MÉXICO — shows all 32 states + Pacific, Gulf & Caribbean ocean context */
export const NATIONAL_MEXICO_BBOX: [number, number, number, number] = [
  -118.6, 14.0, -83.8, 32.9,
];

export function getMarcoGeoestadisticoSummary(): string {
  return `${INEGI_MGEE_2025_METADATA.source} (${INEGI_MGEE_2025_METADATA.crs})`;
}
