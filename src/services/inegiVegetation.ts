import { deserialize as deserializeFlatGeobuf } from 'flatgeobuf/geojson';
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import JSZip from 'jszip';
import proj4 from 'proj4';
import shp from 'shpjs';
import * as turf from '@turf/turf';
import {
  getInegiFeatureColor,
  INEGI_GENERALIZED_GROUP_MAP,
  INEGI_SERIES_MAP,
  inferInegiConditionAndPhase,
  MEXICAN_ENTITIES,
  resolveGeneralizedGroup,
} from '../config/inegiCatalog';
import { fetchWithTimeout, RASTER_HTTP_TIMEOUT_MS, validateHttpUrl } from '../utils/http';
import type {
  HomologationRule,
  InegiAnalysisStats,
  InegiCategorySummary,
  InegiExternalCatalogEntry,
  InegiSeriesId,
  InegiVectorDataset,
  InegiVectorFeature,
  MexicanEntityMeta,
} from '../types/mexicoVegetation';

const MAX_LOCAL_VECTOR_BYTES = 55 * 1024 * 1024; // 55 MB browser safety guard
const MAX_DISPLAY_FEATURES = 8000;

// Official INEGI Mexican projected CRS definitions
const PROJ_MEXICO_ITRF92_CCL =
  '+proj=lcc +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const PROJ_MEXICO_ALBERS =
  '+proj=aea +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs';

proj4.defs('EPSG:6372', PROJ_MEXICO_ITRF92_CCL);
proj4.defs('EPSG:6362', PROJ_MEXICO_ALBERS);

function pickStringAttr(
  props: Record<string, unknown>,
  candidates: string[]
): string {
  const entries = Object.entries(props);
  for (const key of candidates) {
    const direct = props[key];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return String(direct);
    }
    const lowerTarget = key.toLowerCase();
    const found = entries.find(([k]) => k.toLowerCase() === lowerTarget);
    if (found) {
      const val = found[1];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    }
  }
  return '';
}

function parseSeriesFromAttr(
  rawSeries: string,
  fallback: InegiSeriesId
): InegiSeriesId {
  const upper = rawSeries.toUpperCase();
  if (upper.includes('VII') || upper === '7' || upper === 'S7') return 'VII';
  if (upper.includes('VI') || upper === '6' || upper === 'S6') return 'VI';
  if (upper.includes('IV') || upper === '4' || upper === 'S4') return 'IV';
  if (upper.includes('V') || upper === '5' || upper === 'S5') return 'V';
  if (upper.includes('III') || upper === '3' || upper === 'S3') return 'III';
  if (upper.includes('II') || upper === '2' || upper === 'S2') return 'II';
  if (upper.includes('I') || upper === '1' || upper === 'S1') return 'I';
  return fallback;
}

function getFirstCoordinate(geom: Polygon | MultiPolygon): Position | null {
  if (geom.type === 'Polygon') {
    return geom.coordinates[0]?.[0] ?? null;
  }
  return geom.coordinates[0]?.[0]?.[0] ?? null;
}

function isOutsideWgs84(geom: Polygon | MultiPolygon): boolean {
  const pt = getFirstCoordinate(geom);
  if (!pt || pt.length < 2) return false;
  return Math.abs(pt[0]) > 180 || Math.abs(pt[1]) > 90;
}

function reprojectRing(
  ring: Position[],
  converter: (coord: [number, number]) => [number, number]
): Position[] {
  return ring.map((coord) => {
    const [x, y] = converter([coord[0], coord[1]]);
    return [x, y];
  });
}

function reprojectPolygonGeometry(
  geom: Polygon | MultiPolygon,
  sourceProj: string
): Polygon | MultiPolygon {
  const conv = proj4(sourceProj, 'EPSG:4326');
  const fn = (c: [number, number]) => conv.forward(c);

  if (geom.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: geom.coordinates.map((ring) => reprojectRing(ring, fn)),
    };
  }
  return {
    type: 'MultiPolygon',
    coordinates: geom.coordinates.map((poly) =>
      poly.map((ring) => reprojectRing(ring, fn))
    ),
  };
}

function detectProjectedCrsForMexico(
  geom: Polygon | MultiPolygon,
  prjText?: string
): { projDef: string; label: string } | null {
  if (prjText) {
    if (/Lambert_Conformal_Conic/i.test(prjText) && /-102/.test(prjText)) {
      return {
        projDef: PROJ_MEXICO_ITRF92_CCL,
        label: 'ITRF92 / Cónica Conforme de Lambert (EPSG:6372 → WGS84)',
      };
    }
    if (/Albers/i.test(prjText) && /-102/.test(prjText)) {
      return {
        projDef: PROJ_MEXICO_ALBERS,
        label: 'México Albers Equal Area (EPSG:6362 → WGS84)',
      };
    }
    try {
      // Let proj4 parse WKT directly if supported
      proj4(prjText, 'EPSG:4326').forward([0, 0]);
      return { projDef: prjText, label: 'Proyección leída desde .prj → WGS84' };
    } catch {
      // Fall through to coordinate heuristic
    }
  }

  const pt = getFirstCoordinate(geom);
  if (!pt) return null;
  const [x, y] = pt;
  // INEGI Mexico CCL typical range: X ~ 1,000,000–4,200,000 m, Y ~ 200,000–2,400,000 m
  if (x > 900_000 && x < 4_500_000 && y > 100_000 && y < 2_600_000) {
    return {
      projDef: PROJ_MEXICO_ITRF92_CCL,
      label: 'México ITRF92 / CCL detectado automáticamente (EPSG:6372 → WGS84)',
    };
  }
  return null;
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number]
): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

/**
 * Identifies which Mexican federal entities intersect the active Study Area
 * so the user only downloads/connects the relevant state partition(s).
 */
export function identifyIntersectingMexicanEntities(
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null
): MexicanEntityMeta[] {
  if (!studyAreaFeature) return [];
  const rawBbox = turf.bbox(studyAreaFeature);
  const aoiBbox: [number, number, number, number] = [
    rawBbox[0],
    rawBbox[1],
    rawBbox[2],
    rawBbox[3],
  ];
  return MEXICAN_ENTITIES.filter((ent) => bboxesOverlap(ent.bbox, aoiBbox));
}

function normalizeRawFeatures(params: {
  rawFeatures: Feature[];
  seriesId: InegiSeriesId;
  sourceLabel: string;
  prjText?: string;
}): {
  features: InegiVectorFeature[];
  crsDetected: string;
  wasReprojected: boolean;
} {
  const { rawFeatures, seriesId, sourceLabel, prjText } = params;
  const defaultSeriesMeta = INEGI_SERIES_MAP[seriesId];
  let crsDetected = prjText
    ? 'Reproyectado a WGS84 desde .prj'
    : 'EPSG:4326 (WGS84)';
  let wasReprojected = Boolean(
    prjText && /PROJCS/i.test(prjText)
  );

  let detectedFallbackProj: { projDef: string; label: string } | null = null;
  const normalized: InegiVectorFeature[] = [];

  for (let i = 0; i < rawFeatures.length; i++) {
    const feat = rawFeatures[i];
    if (!feat?.geometry) continue;
    if (
      feat.geometry.type !== 'Polygon' &&
      feat.geometry.type !== 'MultiPolygon'
    ) {
      continue;
    }

    let geom = feat.geometry as Polygon | MultiPolygon;

    if (isOutsideWgs84(geom)) {
      if (!detectedFallbackProj) {
        detectedFallbackProj = detectProjectedCrsForMexico(geom, prjText);
      }
      if (!detectedFallbackProj) {
        throw new Error(
          'Las coordenadas del archivo están proyectadas fuera del rango WGS84 (-180..180, -90..90) y no se pudo identificar su proyección. Incluya un archivo .prj válido o reproyecte a EPSG:4326 / EPSG:6372 (México ITRF92 CCL).'
        );
      }
      geom = reprojectPolygonGeometry(geom, detectedFallbackProj.projDef);
      crsDetected = detectedFallbackProj.label;
      wasReprojected = true;
    }

    const props = (feat.properties ?? {}) as Record<string, unknown>;

    const originalName =
      pickStringAttr(props, [
        'DESCRIPCIO',
        'DESCRIPCION',
        'TIP_VEG',
        'TIPO_VEG',
        'TIPO_USO',
        'NOM_VEG',
        'USO_SUELO',
        'COBERTURA',
        'DESCRIP',
        'CLASE',
        'VEGETACION',
        'NOMBRE',
        'NAME',
      ]) || 'Categoría sin descripción';

    const originalCode =
      pickStringAttr(props, [
        'CVE_UNION',
        'CLAVE',
        'CVE_VEG',
        'CLAVE_FOT',
        'CODIGO',
        'COD_VEG',
        'CVE_USO',
        'CVE',
      ]) || 'S/C';

    const explicitCondition = pickStringAttr(props, [
      'CONDICION',
      'COND_VEG',
      'COND',
      'ESTADO',
    ]);
    const explicitPhase = pickStringAttr(props, [
      'FASE',
      'FASE_VS',
      'FASE_SUC',
      'FASE_VEG',
    ]);
    const rawSeriesAttr = pickStringAttr(props, [
      'SERIE',
      'SERIE_USV',
      'SERIE_INEG',
    ]);
    const rawYearAttr = pickStringAttr(props, ['ANIO', 'AÑO', 'YEAR', 'FECHA']);

    const resolvedSeries = rawSeriesAttr
      ? parseSeriesFromAttr(rawSeriesAttr, seriesId)
      : seriesId;

    const referenceYear =
      rawYearAttr || INEGI_SERIES_MAP[resolvedSeries].referenceYear;

    const { condition, successionPhase } = inferInegiConditionAndPhase(
      originalName,
      originalCode,
      explicitCondition,
      explicitPhase
    );

    const candidate: Feature<Polygon | MultiPolygon> = {
      type: 'Feature',
      geometry: geom,
      properties: {},
    };

    let areaM2 = 0;
    try {
      areaM2 = turf.area(candidate);
    } catch {
      continue;
    }
    if (!Number.isFinite(areaM2) || areaM2 <= 0) continue;

    normalized.push({
      type: 'Feature',
      geometry: geom,
      properties: {
        __id: `inegi-${i}-${originalCode}`,
        originalName,
        originalCode,
        condition,
        successionPhase,
        seriesId: resolvedSeries,
        referenceYear: referenceYear || defaultSeriesMeta.referenceYear,
        sourceLabel,
        areaHectares: areaM2 / 10_000,
        areaSqKm: areaM2 / 1_000_000,
        rawAttributes: { ...props },
      },
    });
  }

  if (normalized.length === 0) {
    throw new Error(
      'No se encontraron polígonos válidos de vegetación o uso del suelo dentro del archivo.'
    );
  }

  return { features: normalized, crsDetected, wasReprojected };
}

/**
 * Clips INEGI polygons precisely to the active Study Area using Turf.js
 * and recalculates geodetic areas (ha and km²) on every resulting polygon.
 */
export function clipInegiFeaturesToStudyArea(
  features: InegiVectorFeature[],
  studyAreaFeature: Feature<Polygon | MultiPolygon>
): InegiVectorFeature[] {
  const aoiRawBbox = turf.bbox(studyAreaFeature);
  const aoiBbox: [number, number, number, number] = [
    aoiRawBbox[0],
    aoiRawBbox[1],
    aoiRawBbox[2],
    aoiRawBbox[3],
  ];

  const clipped: InegiVectorFeature[] = [];

  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    let fRawBbox: number[];
    try {
      fRawBbox = turf.bbox(feat);
    } catch {
      continue;
    }
    const fBbox: [number, number, number, number] = [
      fRawBbox[0],
      fRawBbox[1],
      fRawBbox[2],
      fRawBbox[3],
    ];
    if (!bboxesOverlap(fBbox, aoiBbox)) continue;

    try {
      const intersection = turf.intersect(
        turf.featureCollection([feat, studyAreaFeature])
      );
      if (!intersection || !intersection.geometry) continue;
      if (
        intersection.geometry.type !== 'Polygon' &&
        intersection.geometry.type !== 'MultiPolygon'
      ) {
        continue;
      }

      const areaM2 = turf.area(intersection);
      if (!Number.isFinite(areaM2) || areaM2 < 1) continue;

      clipped.push({
        type: 'Feature',
        geometry: intersection.geometry,
        properties: {
          ...feat.properties,
          __id: `${feat.properties.__id}-clip-${clipped.length}`,
          areaHectares: areaM2 / 10_000,
          areaSqKm: areaM2 / 1_000_000,
        },
      });
    } catch {
      // Fallback: if polygon is fully contained inside AOI and topology fails intersect
      try {
        const centroid = turf.pointOnFeature(feat);
        if (turf.booleanPointInPolygon(centroid, studyAreaFeature)) {
          clipped.push(feat);
        }
      } catch {
        continue;
      }
    }
  }

  return clipped;
}

/**
 * Direct local import of INEGI USyV GeoJSON (.geojson/.json), Shapefile ZIP (.zip),
 * or FlatGeobuf (.fgb), with optional automatic clipping to the active Study Area.
 */
export async function importInegiVectorFile(params: {
  file: File;
  seriesId: InegiSeriesId;
  clipToStudyArea: boolean;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string | null;
}): Promise<InegiVectorDataset> {
  const { file, seriesId, clipToStudyArea, studyAreaFeature, studyAreaName } =
    params;

  if (!file || file.size === 0) {
    throw new Error('El archivo seleccionado está vacío.');
  }
  if (file.size > MAX_LOCAL_VECTOR_BYTES) {
    throw new Error(
      `El archivo supera el límite de 55 MB en navegador (${(
        file.size /
        (1024 * 1024)
      ).toFixed(1)} MB). Recorte previamente por entidad federativa o carta 1:250 000 para evitar cargar todo el continuo nacional.`
    );
  }

  const lower = file.name.toLowerCase();
  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  let rawFeatures: Feature[] = [];
  let prjText: string | undefined;
  let accessMethod: InegiVectorDataset['accessMethod'] = 'local-geojson';

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
      rawFeatures = parsed.features as Feature[];
    } else if (parsed.type === 'Feature') {
      rawFeatures = [parsed as unknown as Feature];
    } else {
      throw new Error('El archivo JSON no es un FeatureCollection GeoJSON válido.');
    }
    accessMethod = 'local-geojson';
  } else if (lower.endsWith('.zip')) {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.keys(zip.files).filter(
      (k) => !zip.files[k].dir && !k.startsWith('__MACOSX/')
    );
    const hasShp = entries.some((k) => k.toLowerCase().endsWith('.shp'));
    if (!hasShp) {
      throw new Error(
        'El archivo ZIP no contiene un Shapefile (.shp). Asegúrese de incluir .shp, .shx, .dbf y .prj.'
      );
    }
    const prjEntry = entries.find((k) => k.toLowerCase().endsWith('.prj'));
    if (prjEntry) {
      prjText = await zip.files[prjEntry].async('string');
    }

    const parsed = await shp(buffer);
    const collections: FeatureCollection[] = Array.isArray(parsed)
      ? parsed
      : [parsed];
    rawFeatures = collections.flatMap((c) => c.features ?? []);
    accessMethod = 'local-shapefile';
  } else if (lower.endsWith('.fgb')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const iter = deserializeFlatGeobuf(bytes);
    for await (const feat of iter) {
      rawFeatures.push(feat as unknown as Feature);
    }
    accessMethod = 'external-fgb';
  } else {
    throw new Error(
      'Formato no compatible. Seleccione un archivo GeoJSON (.geojson / .json), Shapefile ZIP (.zip) o FlatGeobuf (.fgb).'
    );
  }

  const sourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${file.name}`;
  const { features: normalized, crsDetected, wasReprojected } =
    normalizeRawFeatures({
      rawFeatures,
      seriesId,
      sourceLabel,
      prjText,
    });

  let finalFeatures = normalized;
  let didClip = false;

  if (clipToStudyArea && studyAreaFeature) {
    finalFeatures = clipInegiFeaturesToStudyArea(normalized, studyAreaFeature);
    didClip = true;
    if (finalFeatures.length === 0) {
      throw new Error(
        'Ningún polígono del archivo importado intersecta el área de estudio activa. Desactive el recorte automático o verifique que el archivo corresponda a la región del área de estudio.'
      );
    }
  } else if (finalFeatures.length > MAX_DISPLAY_FEATURES) {
    throw new Error(
      `El archivo contiene ${finalFeatures.length.toLocaleString(
        'es-MX'
      )} polígonos sin recorte. Defina un área de estudio para recortar automáticamente los polígonos o cargue un archivo por entidad federativa/región.`
    );
  }

  return {
    id: `ds-${Date.now()}`,
    label: file.name.replace(/\.(geojson|json|zip|fgb)$/i, ''),
    seriesId,
    referenceYear: seriesMeta.referenceYear,
    scopeLabel: didClip && studyAreaName
      ? `Recortado a: ${studyAreaName}`
      : 'Archivo local completo',
    accessMethod,
    sourceUrlOrFile: file.name,
    crsDetected,
    wasReprojected,
    totalSourceFeatures: normalized.length,
    features: finalFeatures,
    clippedToStudyArea: didClip,
    studyAreaName: didClip ? studyAreaName : null,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Loads pre-processed external INEGI vector files hosted in GeoJSON or FlatGeobuf (.fgb).
 * For FlatGeobuf, uses HTTP Range requests with spatial BBOX filtering when an AOI exists
 * so only polygons intersecting the Study Area are transferred over the network.
 */
export async function fetchExternalInegiVector(params: {
  url: string;
  format: 'fgb' | 'geojson';
  seriesId: InegiSeriesId;
  scopeLabel: string;
  clipToStudyArea: boolean;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string | null;
  signal?: AbortSignal;
}): Promise<InegiVectorDataset> {
  const {
    url,
    format,
    seriesId,
    scopeLabel,
    clipToStudyArea,
    studyAreaFeature,
    studyAreaName,
    signal,
  } = params;

  const trimmedUrl = url.trim();
  if (!/^https?:\/\//i.test(trimmedUrl)) {
    throw new Error('La URL del archivo externo debe iniciar con https:// o http://.');
  }

  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  const rawFeatures: Feature[] = [];

  if (format === 'fgb') {
    const options: {
      rect?: { minX: number; minY: number; maxX: number; maxY: number };
      signal?: AbortSignal;
    } = { signal };

    if (studyAreaFeature) {
      const [minX, minY, maxX, maxY] = turf.bbox(studyAreaFeature);
      options.rect = { minX, minY, maxX, maxY };
    }

    try {
      const iter = deserializeFlatGeobuf(trimmedUrl, options);
      for await (const feat of iter) {
        rawFeatures.push(feat as unknown as Feature);
        if (!studyAreaFeature && rawFeatures.length > MAX_DISPLAY_FEATURES) {
          break;
        }
      }
    } catch (err) {
      throw new Error(
        `No se pudo leer el archivo FlatGeobuf remoto (${
          err instanceof Error ? err.message : 'error de red o CORS'
        }). Verifique que el servidor admita cabeceras CORS y peticiones HTTP Range.`
      );
    }
  } else {
    const res = await fetchWithTimeout(
      validateHttpUrl(trimmedUrl),
      { signal },
      {
        timeoutMs: RASTER_HTTP_TIMEOUT_MS,
        contextLabel: 'el archivo GeoJSON externo de INEGI USyV',
      }
    );
    if (!res.ok) {
      throw new Error(
        `El servidor respondió HTTP ${res.status} al solicitar el archivo GeoJSON externo.`
      );
    }
    const parsed = (await res.json()) as Record<string, unknown>;
    if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
      rawFeatures.push(...(parsed.features as Feature[]));
    } else if (parsed.type === 'Feature') {
      rawFeatures.push(parsed as unknown as Feature);
    } else {
      throw new Error('La respuesta remota no es un GeoJSON FeatureCollection válido.');
    }
  }

  if (rawFeatures.length === 0) {
    throw new Error(
      'La fuente remota no devolvió polígonos dentro de la región consultada.'
    );
  }

  const sourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${scopeLabel}`;
  const { features: normalized, crsDetected, wasReprojected } =
    normalizeRawFeatures({
      rawFeatures,
      seriesId,
      sourceLabel,
    });

  let finalFeatures = normalized;
  let didClip = false;

  if (clipToStudyArea && studyAreaFeature) {
    finalFeatures = clipInegiFeaturesToStudyArea(normalized, studyAreaFeature);
    didClip = true;
    if (finalFeatures.length === 0) {
      throw new Error(
        'Ningún polígono de la fuente externa intersecta el área de estudio activa.'
      );
    }
  }

  return {
    id: `ext-${Date.now()}`,
    label: `${seriesMeta.label} — ${scopeLabel}`,
    seriesId,
    referenceYear: seriesMeta.referenceYear,
    scopeLabel,
    accessMethod: format === 'fgb' ? 'external-fgb' : 'external-geojson',
    sourceUrlOrFile: trimmedUrl,
    crsDetected,
    wasReprojected,
    totalSourceFeatures: normalized.length,
    features: finalFeatures,
    clippedToStudyArea: didClip,
    studyAreaName: didClip ? studyAreaName : null,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Loads an external catalog JSON manifest listing partitioned INEGI layers by series/entity.
 */
export async function fetchExternalCatalogManifest(
  manifestUrl: string,
  signal?: AbortSignal
): Promise<InegiExternalCatalogEntry[]> {
  const res = await fetchWithTimeout(
    validateHttpUrl(manifestUrl),
    { signal },
    {
      timeoutMs: 18_000,
      contextLabel: 'el manifiesto de catálogo externo de INEGI USyV',
    }
  );
  if (!res.ok) {
    throw new Error(
      `No se pudo cargar el manifiesto del catálogo (HTTP ${res.status}).`
    );
  }
  const json = (await res.json()) as unknown;
  const items = Array.isArray(json)
    ? json
    : typeof json === 'object' &&
        json !== null &&
        Array.isArray((json as { layers?: unknown[] }).layers)
      ? (json as { layers: unknown[] }).layers
      : null;

  if (!items) {
    throw new Error(
      'El archivo de catálogo debe ser un arreglo JSON o un objeto con la propiedad "layers".'
    );
  }

  const valid: InegiExternalCatalogEntry[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const seriesId = parseSeriesFromAttr(String(obj.seriesId ?? obj.series ?? 'VII'), 'VII');
    const format =
      obj.format === 'fgb' || url.toLowerCase().endsWith('.fgb')
        ? 'fgb'
        : 'geojson';
    if (url && label) {
      valid.push({
        seriesId,
        entityClave:
          typeof obj.entityClave === 'string' ? obj.entityClave : undefined,
        regionName:
          typeof obj.regionName === 'string' ? obj.regionName : undefined,
        label,
        format,
        url,
      });
    }
  }

  if (valid.length === 0) {
    throw new Error('El manifiesto no contiene entradas de capas válidas.');
  }
  return valid;
}

/**
 * Computes categorical surface composition (original INEGI types or generalized homologated groups).
 */
export function computeInegiStatistics(params: {
  dataset: InegiVectorDataset;
  mode: 'original' | 'generalized';
  homologationRules: HomologationRule[];
  studyAreaTotalHectares: number | null;
}): InegiAnalysisStats {
  const { dataset, mode, homologationRules, studyAreaTotalHectares } = params;

  const map = new Map<string, InegiCategorySummary>();
  let totalAreaHectares = 0;
  let totalAreaSqKm = 0;

  for (const feat of dataset.features) {
    const p = feat.properties;
    totalAreaHectares += p.areaHectares;
    totalAreaSqKm += p.areaSqKm;

    if (mode === 'original') {
      const key = `${p.originalCode}::${p.originalName}`;
      const existing = map.get(key);
      if (existing) {
        existing.polygonCount += 1;
        existing.areaHectares += p.areaHectares;
        existing.areaSqKm += p.areaSqKm;
      } else {
        map.set(key, {
          key,
          code: p.originalCode,
          name: p.originalName,
          condition: p.condition,
          successionPhase: p.successionPhase,
          color: getInegiFeatureColor(
            p.originalName,
            p.originalCode,
            p.condition,
            p.successionPhase,
            homologationRules
          ),
          polygonCount: 1,
          areaHectares: p.areaHectares,
          areaSqKm: p.areaSqKm,
          percentage: 0,
        });
      }
    } else {
      const groupId = resolveGeneralizedGroup(
        p.originalName,
        p.originalCode,
        homologationRules
      );
      const groupDef = INEGI_GENERALIZED_GROUP_MAP[groupId];
      const existing = map.get(groupId);
      if (existing) {
        existing.polygonCount += 1;
        existing.areaHectares += p.areaHectares;
        existing.areaSqKm += p.areaSqKm;
      } else {
        map.set(groupId, {
          key: groupId,
          code: groupId,
          name: groupDef.nameEs,
          condition: 'No especificada',
          successionPhase: 'No aplica',
          color: groupDef.color,
          polygonCount: 1,
          areaHectares: p.areaHectares,
          areaSqKm: p.areaSqKm,
          percentage: 0,
        });
      }
    }
  }

  const categories = Array.from(map.values())
    .map((item) => ({
      ...item,
      percentage:
        totalAreaHectares > 0
          ? (item.areaHectares / totalAreaHectares) * 100
          : 0,
    }))
    .sort((a, b) => b.areaHectares - a.areaHectares);

  const coverageOfStudyAreaPct =
    dataset.clippedToStudyArea &&
    studyAreaTotalHectares &&
    studyAreaTotalHectares > 0
      ? Math.min(100, (totalAreaHectares / studyAreaTotalHectares) * 100)
      : null;

  return {
    mode,
    datasetLabel: dataset.label,
    seriesId: dataset.seriesId,
    referenceYear: dataset.referenceYear,
    clippedToStudyArea: dataset.clippedToStudyArea,
    studyAreaName: dataset.studyAreaName,
    totalPolygons: dataset.features.length,
    totalAreaHectares,
    totalAreaSqKm,
    studyAreaTotalHectares,
    coverageOfStudyAreaPct,
    categories,
    computedAt: new Date().toISOString(),
  };
}
