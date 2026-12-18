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
  INEGI_ARCGIS_VECTOR_SOURCES,
  INEGI_GENERALIZED_GROUP_MAP,
  INEGI_SERIES_MAP,
  inferInegiConditionAndPhase,
  MEXICAN_ENTITIES,
  resolveGeneralizedGroup,
} from '../config/inegiCatalog';
import {
  getRestErrorCategoryLabel,
  InegiArcGisRestError,
  queryArcGisLayerByAoi,
} from './inegiArcgisRest';
import {
  buildExternalCacheKey,
  getCachedExternalFeatures,
  setCachedExternalFeatures,
} from './inegiExternalCache';
import {
  inferFormatFromUrl,
  validateExternalVectorUrl,
} from './inegiExternalProbe';
import {
  evaluateThematicCodeAvailability,
  pickOfficialThematicCodeFromProps,
} from '../utils/thematicCode';
import {
  adaptInegiFeatureAttributes,
  integrateVegetationAndAgroLayers,
} from './inegiSeriesAdapters';
import {
  clipPolygonStrictlyToAoi,
  computeAoiTopologyQualityReport,
  createEmptyValidationAudit,
  deduplicateVectorPolygons,
  type ValidationPipelineAudit,
  validateAndRepairPolygonGeometry,
} from './topologyQualityControl';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  fetchWithTimeout,
  RASTER_HTTP_TIMEOUT_MS,
  validateHttpUrl,
} from '../utils/http';
import type {
  HomologationRule,
  InegiAnalysisStats,
  InegiCategorySummary,
  InegiExternalCatalogEntry,
  InegiExternalVectorFormat,
  InegiSeriesAdapterKey,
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
  adapterKey?: InegiSeriesAdapterKey;
  metadataReferenceYear?: string;
  idPrefix?: string;
  allowEmpty?: boolean;
}): {
  features: InegiVectorFeature[];
  placeholderIds: Set<string>;
  skippedCount: number;
  crsDetected: string;
  wasReprojected: boolean;
  audit: ValidationPipelineAudit;
} {
  const {
    rawFeatures,
    seriesId,
    sourceLabel,
    prjText,
    adapterKey,
    metadataReferenceYear,
    idPrefix = 'inegi',
    allowEmpty = false,
  } = params;
  const defaultSeriesMeta = INEGI_SERIES_MAP[seriesId];
  let crsDetected = prjText
    ? 'Reproyectado a WGS84 desde .prj'
    : 'EPSG:4326 (WGS84)';
  let wasReprojected = Boolean(prjText && /PROJCS/i.test(prjText));

  let detectedFallbackProj: { projDef: string; label: string } | null = null;
  const normalized: InegiVectorFeature[] = [];
  const placeholderIds = new Set<string>();
  const audit = createEmptyValidationAudit();
  let skippedCount = 0;

  for (let i = 0; i < rawFeatures.length; i++) {
    const feat = rawFeatures[i];
    if (!feat?.geometry) {
      audit.invalidGeometryCount += 1;
      audit.discardedInvalidCount += 1;
      continue;
    }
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

    let originalName: string;
    let originalCode: string;
    let condition: InegiVectorFeature['properties']['condition'];
    let successionPhase: InegiVectorFeature['properties']['successionPhase'];
    let resolvedSeries: InegiSeriesId = seriesId;
    let referenceYear: string;
    let isAgroPlaceholder = false;

    if (adapterKey) {
      const adapted = adaptInegiFeatureAttributes({
        adapterKey,
        props,
        seriesId,
        metadataReferenceYear,
      });
      if (adapted.skipFeature) {
        skippedCount += 1;
        continue;
      }
      originalName = adapted.originalName;
      originalCode = adapted.originalCode;
      condition = adapted.condition;
      successionPhase = adapted.successionPhase;
      referenceYear = adapted.referenceYear || defaultSeriesMeta.referenceYear;
      isAgroPlaceholder = Boolean(adapted.isAgroPlaceholder);
    } else {
      originalName =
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

      originalCode = pickOfficialThematicCodeFromProps(props) || 'S/C';

      const explicitCondition = pickStringAttr(props, [
        'DES_VEG',
        'DESVEG',
        'CONDICION',
        'COND_VEG',
        'COND',
        'ESTADO',
      ]);
      const explicitPhase = pickStringAttr(props, [
        'FASE_VS',
        'FASE',
        'FASE_SUC',
        'FASE_VEG',
      ]);
      const rawSeriesAttr = pickStringAttr(props, [
        'SERIE',
        'SERIE_USV',
        'SERIE_INEG',
      ]);
      const rawYearAttr = pickStringAttr(props, ['ANIO', 'AÑO', 'YEAR', 'FECHA']);

      resolvedSeries = rawSeriesAttr
        ? parseSeriesFromAttr(rawSeriesAttr, seriesId)
        : seriesId;

      referenceYear =
        rawYearAttr ||
        metadataReferenceYear ||
        INEGI_SERIES_MAP[resolvedSeries].referenceYear;

      const inferred = inferInegiConditionAndPhase(
        originalName,
        originalCode,
        explicitCondition,
        explicitPhase
      );
      condition = inferred.condition;
      successionPhase = inferred.successionPhase;
    }

    const featureId = `${idPrefix}-${i}-${originalCode}`;

    // Topological validation & non-buffer repair BEFORE area calculation or clipping
    const validation = validateAndRepairPolygonGeometry(geom);
    if (!validation.isValidOriginal) {
      audit.invalidGeometryCount += 1;
      if (
        validation.originalGeometry &&
        Array.isArray(validation.originalGeometry.coordinates) &&
        validation.originalGeometry.coordinates.length > 0
      ) {
        audit.invalidOriginalGeometries.push({
          type: 'Feature',
          geometry: validation.originalGeometry,
          properties: {
            featureId,
            categoryName: originalName,
            issues: validation.issues.join(', '),
            actionTaken: validation.actionTaken,
          },
        });
      }
    }

    if (!validation.geometry) {
      audit.discardedInvalidCount += 1;
      audit.repairLog.push({
        featureIndex: i,
        featureId,
        categoryName: originalName,
        issues: validation.issues,
        repaired: false,
        actionTaken: validation.actionTaken,
      });
      continue;
    }

    if (validation.wasRepaired) {
      audit.repairedGeometryCount += 1;
      audit.repairLog.push({
        featureIndex: i,
        featureId,
        categoryName: originalName,
        issues: validation.issues,
        repaired: true,
        actionTaken: validation.actionTaken,
      });
    }

    const validatedGeom = validation.geometry;

    const candidate: Feature<Polygon | MultiPolygon> = {
      type: 'Feature',
      geometry: validatedGeom,
      properties: {},
    };

    let areaM2 = 0;
    try {
      areaM2 = turf.area(candidate);
    } catch {
      audit.discardedInvalidCount += 1;
      continue;
    }
    if (!Number.isFinite(areaM2) || areaM2 <= 0) {
      audit.discardedInvalidCount += 1;
      continue;
    }

    if (isAgroPlaceholder) {
      placeholderIds.add(featureId);
    }

    normalized.push({
      type: 'Feature',
      geometry: validatedGeom,
      properties: {
        __id: featureId,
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

  if (normalized.length === 0 && !allowEmpty) {
    throw new Error(
      'No se encontraron polígonos válidos de vegetación o uso del suelo dentro del archivo.'
    );
  }

  return {
    features: normalized,
    placeholderIds,
    skippedCount,
    crsDetected,
    wasReprojected,
    audit,
  };
}

/**
 * Clips INEGI polygons strictly to the active Study Area using validated polygon
 * geometry and component-level recovery (NEVER leaking unclipped polygons outside
 * the AOI), recalculating WGS84 geodetic areas (ha and km²) on every result.
 */
export function clipInegiFeaturesToStudyAreaWithAudit(
  features: InegiVectorFeature[],
  studyAreaFeature: Feature<Polygon | MultiPolygon>
): {
  clippedFeatures: InegiVectorFeature[];
  outsideAoiCount: number;
  componentRecoveryCount: number;
  repairRecords: ValidationPipelineAudit['repairLog'];
} {
  const aoiValidated = validateAndRepairPolygonGeometry(studyAreaFeature.geometry);
  const safeAoi: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    geometry: aoiValidated.geometry ?? studyAreaFeature.geometry,
    properties: { ...(studyAreaFeature.properties ?? {}) },
  };

  const clipped: InegiVectorFeature[] = [];
  let outsideAoiCount = 0;
  let componentRecoveryCount = 0;
  const repairRecords: ValidationPipelineAudit['repairLog'] = [];

  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    const clipRes = clipPolygonStrictlyToAoi(feat.geometry, safeAoi);
    if (!clipRes.geometry || clipRes.areaM2 < 1) {
      outsideAoiCount += 1;
      continue;
    }

    if (clipRes.usedComponentRecovery) {
      componentRecoveryCount += 1;
      repairRecords.push({
        featureIndex: i,
        featureId: feat.properties.__id,
        categoryName: feat.properties.originalName,
        issues: ['clip-component-recovery'],
        repaired: true,
        actionTaken:
          'Recorte por componentes simples aplicado estrictamente dentro del AOI sin fugas externas.',
      });
    }

    clipped.push({
      type: 'Feature',
      geometry: clipRes.geometry,
      properties: {
        ...feat.properties,
        __id: `${feat.properties.__id}-clip-${clipped.length}`,
        areaHectares: clipRes.areaM2 / 10_000,
        areaSqKm: clipRes.areaM2 / 1_000_000,
      },
    });
  }

  return {
    clippedFeatures: clipped,
    outsideAoiCount,
    componentRecoveryCount,
    repairRecords,
  };
}

export function clipInegiFeaturesToStudyArea(
  features: InegiVectorFeature[],
  studyAreaFeature: Feature<Polygon | MultiPolygon>
): InegiVectorFeature[] {
  return clipInegiFeaturesToStudyAreaWithAudit(features, studyAreaFeature)
    .clippedFeatures;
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
  const {
    features: normalized,
    crsDetected,
    wasReprojected,
    audit,
  } = normalizeRawFeatures({
    rawFeatures,
    seriesId,
    sourceLabel,
    prjText,
  });

  let finalFeatures = normalized;
  let didClip = false;

  if (clipToStudyArea && studyAreaFeature) {
    const clipAudit = clipInegiFeaturesToStudyAreaWithAudit(
      normalized,
      studyAreaFeature
    );
    finalFeatures = clipAudit.clippedFeatures;
    audit.outsideAoiCount += clipAudit.outsideAoiCount;
    audit.repairedGeometryCount += clipAudit.componentRecoveryCount;
    audit.repairLog.push(...clipAudit.repairRecords);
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

  const deduped = deduplicateVectorPolygons(finalFeatures);
  finalFeatures = deduped.uniqueFeatures;
  audit.duplicatePolygonCount += deduped.duplicateCount;
  audit.repairLog.push(...deduped.repairRecords);

  const topologyQc = studyAreaFeature
    ? computeAoiTopologyQualityReport({
        aoiFeature: studyAreaFeature,
        processedFeatures: finalFeatures,
        originalFeatures: normalized,
        clippedToStudyArea: didClip,
        audit,
      })
    : undefined;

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
    originalFeaturesBeforeClip: didClip ? normalized : undefined,
    topologyQc,
  };
}

const MIN_ENTITY_MERGE_AREA_M2 = 500; // 0.05 ha sliver filter across state boundaries

function getFeatureBBox4(
  feat: Feature<Polygon | MultiPolygon>
): [number, number, number, number] | null {
  try {
    const b = turf.bbox(feat);
    return [b[0], b[1], b[2], b[3]];
  } catch {
    return null;
  }
}

function isNearDuplicatePolygon(
  a: InegiVectorFeature,
  aBox: [number, number, number, number],
  b: InegiVectorFeature,
  bBox: [number, number, number, number]
): boolean {
  const tol = 1e-4;
  if (
    Math.abs(aBox[0] - bBox[0]) > tol ||
    Math.abs(aBox[1] - bBox[1]) > tol ||
    Math.abs(aBox[2] - bBox[2]) > tol ||
    Math.abs(aBox[3] - bBox[3]) > tol
  ) {
    return false;
  }
  const areaDiffRatio =
    Math.abs(a.properties.areaHectares - b.properties.areaHectares) /
    Math.max(0.01, a.properties.areaHectares, b.properties.areaHectares);
  return areaDiffRatio < 0.015;
}

/**
 * Combines polygons retrieved from multiple Mexican federal entities (e.g., Puebla + Veracruz)
 * without duplicating polygons or double-counting overlapping border geometries.
 */
export function deduplicateAndResolveMultiEntityFeatures(
  entityFeatureGroups: Array<{
    entityLabel: string;
    features: InegiVectorFeature[];
  }>
): {
  features: InegiVectorFeature[];
  duplicatesRemoved: number;
  overlapAreaResolvedHa: number;
  overlapResolutionNote: string;
} {
  const accepted: Array<{
    feat: InegiVectorFeature;
    bbox: [number, number, number, number];
  }> = [];
  let duplicatesRemoved = 0;
  let overlapAreaResolvedHa = 0;

  for (let g = 0; g < entityFeatureGroups.length; g++) {
    const group = entityFeatureGroups[g];
    if (g === 0) {
      for (const feat of group.features) {
        const box = getFeatureBBox4(feat);
        if (box) accepted.push({ feat, bbox: box });
      }
      continue;
    }

    const newlyAccepted: Array<{
      feat: InegiVectorFeature;
      bbox: [number, number, number, number];
    }> = [];

    for (const candidate of group.features) {
      const cBox = getFeatureBBox4(candidate);
      if (!cBox) continue;

      const overlappingExisting: InegiVectorFeature[] = [];
      let isDuplicate = false;

      for (let i = 0; i < accepted.length; i++) {
        const ex = accepted[i];
        if (!bboxesOverlap(cBox, ex.bbox)) continue;
        if (isNearDuplicatePolygon(candidate, cBox, ex.feat, ex.bbox)) {
          isDuplicate = true;
          break;
        }
        overlappingExisting.push(ex.feat);
      }

      if (isDuplicate) {
        duplicatesRemoved += 1;
        overlapAreaResolvedHa += candidate.properties.areaHectares;
        continue;
      }

      if (overlappingExisting.length === 0) {
        newlyAccepted.push({ feat: candidate, bbox: cBox });
        continue;
      }

      // Single-pass multi-polygon subtraction to prevent border double counting
      const initialHa = candidate.properties.areaHectares;
      try {
        const diff = turf.difference(
          turf.featureCollection<Polygon | MultiPolygon>([
            candidate,
            ...overlappingExisting,
          ])
        );
        if (
          !diff ||
          !diff.geometry ||
          (diff.geometry.type !== 'Polygon' &&
            diff.geometry.type !== 'MultiPolygon')
        ) {
          overlapAreaResolvedHa += initialHa;
          duplicatesRemoved += 1;
          continue;
        }
        const areaM2 = turf.area(diff);
        if (!Number.isFinite(areaM2) || areaM2 < MIN_ENTITY_MERGE_AREA_M2) {
          overlapAreaResolvedHa += initialHa;
          continue;
        }
        const finalHa = areaM2 / 10_000;
        const removedHa = Math.max(0, initialHa - finalHa);
        overlapAreaResolvedHa += removedHa;

        const trimmedFeat: InegiVectorFeature = {
          type: 'Feature',
          geometry: diff.geometry,
          properties: {
            ...candidate.properties,
            areaHectares: finalHa,
            areaSqKm: areaM2 / 1_000_000,
          },
        };
        const trimmedBox = getFeatureBBox4(trimmedFeat);
        if (trimmedBox) {
          newlyAccepted.push({ feat: trimmedFeat, bbox: trimmedBox });
        }
      } catch {
        // Keep candidate if degenerate topology prevents boolean difference
        newlyAccepted.push({ feat: candidate, bbox: cBox });
      }
    }

    accepted.push(...newlyAccepted);
  }

  const entityNames = entityFeatureGroups.map((g) => g.entityLabel).join(' + ');
  const overlapResolutionNote =
    entityFeatureGroups.length <= 1
      ? 'Fuente de entidad única.'
      : `Integración multientidad (${entityNames}): ${duplicatesRemoved} polígono(s) duplicado(s) descartado(s) y ${overlapAreaResolvedHa.toFixed(
          2
        )} ha de superposición limítrofe resueltas sin doble conteo.`;

  return {
    features: accepted.map((item) => item.feat),
    duplicatesRemoved,
    overlapAreaResolvedHa,
    overlapResolutionNote,
  };
}

interface SingleExternalRawResult {
  rawFeatures: Feature[];
  prjText?: string;
  crsHint: string | null;
  usedRangeQuery: boolean;
  spatialIndexDetected: boolean | null;
  fromCache: boolean;
}

async function fetchExternalHeadValidators(
  url: string,
  signal?: AbortSignal
): Promise<{
  etag: string | null;
  lastModified: string | null;
  acceptsRanges: boolean;
}> {
  try {
    const res = await fetchWithTimeout(
      url,
      { method: 'HEAD', mode: 'cors', signal },
      {
        timeoutMs: Math.min(DEFAULT_HTTP_TIMEOUT_MS, 10_000),
        contextLabel: 'validación de caché de fuente externa',
      }
    );
    if (!res.ok) {
      return { etag: null, lastModified: null, acceptsRanges: false };
    }
    return {
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
      acceptsRanges: (res.headers.get('accept-ranges') ?? '')
        .toLowerCase()
        .includes('bytes'),
    };
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return { etag: null, lastModified: null, acceptsRanges: false };
  }
}

async function fetchSingleExternalRawSource(params: {
  url: string;
  format: InegiExternalVectorFormat;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  labelForProgress: string;
  bypassCache?: boolean;
}): Promise<SingleExternalRawResult> {
  const {
    url,
    format,
    studyAreaFeature,
    signal,
    onProgress,
    labelForProgress,
    bypassCache = false,
  } = params;

  const urlCheck = validateExternalVectorUrl(url);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    throw new Error(urlCheck.error ?? 'URL externa inválida.');
  }
  const safeUrl = urlCheck.normalizedUrl;

  const aoiBbox: [number, number, number, number] | null = studyAreaFeature
    ? (() => {
        const b = turf.bbox(studyAreaFeature);
        return [b[0], b[1], b[2], b[3]];
      })()
    : null;

  const { key: cacheKey, bboxKey } = buildExternalCacheKey({
    url: safeUrl,
    format,
    bbox: aoiBbox,
  });

  // 1. Validate ETag/Last-Modified via lightweight HEAD & check IndexedDB cache
  const headInfo = await fetchExternalHeadValidators(safeUrl, signal);
  if (!bypassCache) {
    const cached = await getCachedExternalFeatures(cacheKey, {
      etag: headInfo.etag,
      lastModified: headInfo.lastModified,
    });
    if (cached) {
      onProgress?.(
        `Recuperando ${cached.features.length} polígonos de ${labelForProgress} desde caché local IndexedDB...`
      );
      return {
        rawFeatures: cached.features,
        prjText: cached.prjText,
        crsHint: cached.crsDetected,
        usedRangeQuery: cached.usedRangeQuery,
        spatialIndexDetected: cached.spatialIndexDetected,
        fromCache: true,
      };
    }
  }

  const rawFeatures: Feature[] = [];
  let prjText: string | undefined;
  let crsHint: string | null = null;
  let usedRangeQuery = false;
  let spatialIndexDetected: boolean | null = null;
  let responseEtag = headInfo.etag;
  let responseLastModified = headInfo.lastModified;

  if (format === 'fgb') {
    onProgress?.(
      aoiBbox
        ? `Consultando FlatGeobuf (${labelForProgress}) por extensión del AOI vía HTTP Range...`
        : `Leyendo archivo FlatGeobuf remoto (${labelForProgress})...`
    );

    const options: {
      rect?: { minX: number; minY: number; maxX: number; maxY: number };
      signal?: AbortSignal;
      headerMetaFn?: (meta: {
        indexNodeSize: number;
        crs?: {
          org?: string | null;
          code?: number;
          name?: string | null;
          wkt?: string | null;
        } | null;
      }) => void;
    } = {
      signal,
      headerMetaFn: (meta) => {
        spatialIndexDetected = meta.indexNodeSize > 0;
        if (meta.crs) {
          if (meta.crs.org && meta.crs.code) {
            crsHint = `${meta.crs.org}:${meta.crs.code}`;
          } else if (meta.crs.code) {
            crsHint = `EPSG:${meta.crs.code}`;
          } else if (meta.crs.name) {
            crsHint = meta.crs.name;
          }
          if (meta.crs.wkt && !prjText) {
            prjText = meta.crs.wkt;
          }
        }
      },
    };

    if (aoiBbox) {
      options.rect = {
        minX: aoiBbox[0],
        minY: aoiBbox[1],
        maxX: aoiBbox[2],
        maxY: aoiBbox[3],
      };
      usedRangeQuery = headInfo.acceptsRanges || true;
    }

    try {
      const iter = deserializeFlatGeobuf(safeUrl, options);
      for await (const feat of iter) {
        rawFeatures.push(feat as unknown as Feature);
        if (rawFeatures.length % 150 === 0) {
          onProgress?.(
            `Recibiendo polígonos candidatos de ${labelForProgress} (${rawFeatures.length})...`
          );
        }
        if (!studyAreaFeature && rawFeatures.length > MAX_DISPLAY_FEATURES) {
          break;
        }
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (aoiBbox && /no index found/i.test(errMsg)) {
        // Remote .fgb lacks an R-Tree spatial index: stream sequentially and pre-filter by AOI bbox
        usedRangeQuery = false;
        spatialIndexDetected = false;
        onProgress?.(
          `El archivo FlatGeobuf (${labelForProgress}) no contiene índice R-Tree; leyendo secuencialmente y filtrando por AOI...`
        );
        const streamRes = await fetchWithTimeout(
          validateHttpUrl(safeUrl),
          { mode: 'cors', signal },
          {
            timeoutMs: RASTER_HTTP_TIMEOUT_MS,
            contextLabel: `lectura secuencial FlatGeobuf (${labelForProgress})`,
          }
        );
        if (!streamRes.ok) {
          throw new Error(
            `El servidor respondió HTTP ${streamRes.status} al leer el archivo FlatGeobuf (${labelForProgress}).`
          );
        }
        responseEtag = responseEtag ?? streamRes.headers.get('etag');
        responseLastModified =
          responseLastModified ?? streamRes.headers.get('last-modified');

        const streamInput =
          streamRes.body ?? new Uint8Array(await streamRes.arrayBuffer());
        const fallbackIter = deserializeFlatGeobuf(streamInput, {
          signal,
          headerMetaFn: options.headerMetaFn,
        });
        for await (const feat of fallbackIter) {
          const candidate = feat as unknown as Feature;
          try {
            const fBox = turf.bbox(candidate);
            if (
              fBox[0] <= aoiBbox[2] &&
              fBox[2] >= aoiBbox[0] &&
              fBox[1] <= aoiBbox[3] &&
              fBox[3] >= aoiBbox[1]
            ) {
              rawFeatures.push(candidate);
            }
          } catch {
            // Skip malformed geometry
          }
        }
      } else {
        throw new Error(
          `No se pudo leer el archivo FlatGeobuf remoto (${
            err instanceof Error ? err.message : 'error de red o CORS'
          }). Verifique que el servidor admita cabeceras CORS y peticiones HTTP Range (206 Partial Content).`
        );
      }
    }
  } else if (format === 'geojson') {
    onProgress?.(`Descargando archivo GeoJSON remoto (${labelForProgress})...`);
    const res = await fetchWithTimeout(
      validateHttpUrl(safeUrl),
      { mode: 'cors', signal },
      {
        timeoutMs: RASTER_HTTP_TIMEOUT_MS,
        contextLabel: `el archivo GeoJSON externo (${labelForProgress})`,
      }
    );
    if (!res.ok) {
      throw new Error(
        `El servidor respondió HTTP ${res.status} al solicitar el archivo GeoJSON externo (${labelForProgress}).`
      );
    }
    responseEtag = responseEtag ?? res.headers.get('etag');
    responseLastModified = responseLastModified ?? res.headers.get('last-modified');

    const text = await res.text();
    if (/^\s*<!doctype|^\s*<html/i.test(text)) {
      throw new Error(
        `La dirección remota (${labelForProgress}) devolvió una página HTML en lugar de un archivo GeoJSON válido.`
      );
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        `El archivo recibido (${labelForProgress}) no contiene JSON válido.`
      );
    }

    if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
      rawFeatures.push(...(parsed.features as Feature[]));
    } else if (parsed.type === 'Feature') {
      rawFeatures.push(parsed as unknown as Feature);
    } else {
      throw new Error(
        'La respuesta remota no es un GeoJSON FeatureCollection válido.'
      );
    }
  } else if (format === 'zip') {
    onProgress?.(
      `Descargando Shapefile ZIP remoto (${labelForProgress})...`
    );
    const res = await fetchWithTimeout(
      validateHttpUrl(safeUrl),
      { mode: 'cors', signal },
      {
        timeoutMs: RASTER_HTTP_TIMEOUT_MS,
        contextLabel: `el archivo Shapefile ZIP externo (${labelForProgress})`,
      }
    );
    if (!res.ok) {
      throw new Error(
        `El servidor respondió HTTP ${res.status} al solicitar el archivo Shapefile ZIP (${labelForProgress}).`
      );
    }
    responseEtag = responseEtag ?? res.headers.get('etag');
    responseLastModified = responseLastModified ?? res.headers.get('last-modified');

    const contentLength = Number(res.headers.get('content-length') ?? NaN);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_LOCAL_VECTOR_BYTES
    ) {
      throw new Error(
        `El archivo Shapefile ZIP (${(contentLength / (1024 * 1024)).toFixed(
          1
        )} MB) excede el límite seguro en navegador (55 MB). Prefiera formato FlatGeobuf (.fgb) con HTTP Range.`
      );
    }

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_LOCAL_VECTOR_BYTES) {
      throw new Error(
        `El archivo Shapefile ZIP (${(buffer.byteLength / (1024 * 1024)).toFixed(
          1
        )} MB) excede el límite seguro de 55 MB en navegador.`
      );
    }

    onProgress?.(`Descomprimiendo Shapefile ZIP (${labelForProgress})...`);
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.keys(zip.files).filter(
      (k) => !zip.files[k].dir && !k.startsWith('__MACOSX/')
    );
    const hasShp = entries.some((k) => k.toLowerCase().endsWith('.shp'));
    if (!hasShp) {
      throw new Error(
        `El archivo ZIP remoto (${labelForProgress}) no contiene un Shapefile (.shp).`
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
    rawFeatures.push(...collections.flatMap((c) => c.features ?? []));
  } else {
    throw new Error(
      'Formato externo no compatible. Seleccione FlatGeobuf (.fgb), GeoJSON (.geojson) o Shapefile ZIP (.zip).'
    );
  }

  // Persist retrieved candidate polygons into IndexedDB local cache for future reuse
  if (rawFeatures.length > 0) {
    await setCachedExternalFeatures({
      key: cacheKey,
      url: safeUrl,
      format,
      bboxKey,
      etag: responseEtag,
      lastModified: responseLastModified,
      crsDetected: crsHint,
      prjText,
      spatialIndexDetected,
      usedRangeQuery,
      features: rawFeatures,
    });
  }

  return {
    rawFeatures,
    prjText,
    crsHint,
    usedRangeQuery,
    spatialIndexDetected,
    fromCache: false,
  };
}

/**
 * Loads pre-processed external INEGI vector files hosted via HTTPS in FlatGeobuf (.fgb),
 * GeoJSON (.geojson), or compressed Shapefile (.zip).
 * - Uses FlatGeobuf HTTP Range spatial BBOX queries whenever an AOI is active.
 * - Uses IndexedDB local caching with ETag/Last-Modified validation.
 * - Clips resulting candidate polygons strictly to the AOI and calculates WGS84 geodetic areas.
 */
export async function fetchExternalInegiVector(params: {
  url: string;
  format: InegiExternalVectorFormat;
  seriesId: InegiSeriesId;
  scopeLabel: string;
  clipToStudyArea: boolean;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string | null;
  catalogEntry?: InegiExternalCatalogEntry | null;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  bypassCache?: boolean;
}): Promise<InegiVectorDataset> {
  const {
    url,
    format,
    seriesId,
    scopeLabel,
    clipToStudyArea,
    studyAreaFeature,
    studyAreaName,
    catalogEntry,
    signal,
    onProgress,
    bypassCache,
  } = params;

  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  const rawResult = await fetchSingleExternalRawSource({
    url,
    format,
    studyAreaFeature,
    signal,
    onProgress,
    labelForProgress: scopeLabel,
    bypassCache,
  });

  if (rawResult.rawFeatures.length === 0) {
    throw new Error(
      'La fuente remota no devolvió polígonos dentro de la extensión consultada.'
    );
  }

  const effectiveRefYear =
    catalogEntry?.referenceDate || seriesMeta.referenceYear;
  const sourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${scopeLabel}`;

  onProgress?.(
    `Normalizando ${rawResult.rawFeatures.length} polígonos de ${scopeLabel}...`
  );

  const {
    features: normalized,
    crsDetected,
    wasReprojected,
    audit,
  } = normalizeRawFeatures({
    rawFeatures: rawResult.rawFeatures,
    seriesId,
    sourceLabel,
    prjText: rawResult.prjText,
    metadataReferenceYear: effectiveRefYear,
    idPrefix: `ext-${seriesId}`,
  });

  let finalFeatures = normalized;
  let didClip = false;

  if (clipToStudyArea && studyAreaFeature) {
    onProgress?.(
      `Recortando ${normalized.length} polígonos al AOI y calculando áreas geodésicas...`
    );
    const clipAudit = clipInegiFeaturesToStudyAreaWithAudit(
      normalized,
      studyAreaFeature
    );
    finalFeatures = clipAudit.clippedFeatures;
    audit.outsideAoiCount += clipAudit.outsideAoiCount;
    audit.repairedGeometryCount += clipAudit.componentRecoveryCount;
    audit.repairLog.push(...clipAudit.repairRecords);
    didClip = true;
    if (finalFeatures.length === 0) {
      throw new Error(
        'Ningún polígono de la fuente externa intersecta el área de estudio activa.'
      );
    }
  } else if (finalFeatures.length > MAX_DISPLAY_FEATURES) {
    throw new Error(
      `La capa remota contiene ${finalFeatures.length.toLocaleString(
        'es-MX'
      )} polígonos sin recorte. Defina un área de estudio para recortar automáticamente los polígonos.`
    );
  }

  const deduped = deduplicateVectorPolygons(finalFeatures);
  finalFeatures = deduped.uniqueFeatures;
  audit.duplicatePolygonCount += deduped.duplicateCount;
  audit.repairLog.push(...deduped.repairRecords);

  const topologyQc = studyAreaFeature
    ? computeAoiTopologyQualityReport({
        aoiFeature: studyAreaFeature,
        processedFeatures: finalFeatures,
        originalFeatures: normalized,
        clippedToStudyArea: didClip,
        audit,
      })
    : undefined;

  const accessMethod: InegiVectorDataset['accessMethod'] =
    format === 'fgb'
      ? 'external-fgb'
      : format === 'zip'
        ? 'external-shapefile'
        : 'external-geojson';

  const resolvedCrs =
    !wasReprojected && (rawResult.crsHint || catalogEntry?.crs)
      ? rawResult.crsHint || catalogEntry?.crs || crsDetected
      : crsDetected;

  return {
    id: `ext-${seriesId}-${Date.now()}`,
    label: `${seriesMeta.label} — ${scopeLabel}`,
    seriesId,
    referenceYear: effectiveRefYear,
    scopeLabel:
      didClip && studyAreaName ? `Recortado a: ${studyAreaName}` : scopeLabel,
    accessMethod,
    sourceUrlOrFile: url.trim(),
    crsDetected: resolvedCrs,
    wasReprojected,
    totalSourceFeatures: normalized.length,
    features: finalFeatures,
    clippedToStudyArea: didClip,
    studyAreaName: didClip ? studyAreaName : null,
    loadedAt: new Date().toISOString(),
    originalFeaturesBeforeClip: didClip ? normalized : undefined,
    topologyQc,
    externalMeta: {
      urls: [url.trim()],
      entityClaves: catalogEntry?.entityClave ? [catalogEntry.entityClave] : [],
      entityNames: catalogEntry?.entityName ? [catalogEntry.entityName] : [scopeLabel],
      format,
      usedRangeQuery: rawResult.usedRangeQuery,
      spatialIndexDetected: rawResult.spatialIndexDetected,
      fromCache: rawResult.fromCache,
      cachedCount: rawResult.fromCache ? 1 : 0,
      networkCount: rawResult.fromCache ? 0 : 1,
      duplicatesRemoved: deduped.duplicateCount,
      overlapAreaResolvedHa: 0,
      referenceDate: effectiveRefYear,
      originalSource:
        catalogEntry?.originalSource ??
        `INEGI — Carta de Uso del Suelo y Vegetación ${seriesMeta.label}`,
      scale: catalogEntry?.scale ?? '1:250 000',
      usageTerms: catalogEntry?.usageTerms,
    },
  };
}

/**
 * Retrieves, clips, and merges external vector files for MULTIPLE Mexican federal entities
 * (e.g., Puebla + Veracruz intersecting Pico de Orizaba–Cofre de Perote) with strict
 * deduplication and border overlap resolution (zero double counting).
 */
export async function fetchMultiEntityExternalInegiVectors(params: {
  entries: InegiExternalCatalogEntry[];
  seriesId: InegiSeriesId;
  clipToStudyArea: boolean;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string | null;
  missingEntityNames?: string[];
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  bypassCache?: boolean;
}): Promise<InegiVectorDataset> {
  const {
    entries,
    seriesId,
    clipToStudyArea,
    studyAreaFeature,
    studyAreaName,
    missingEntityNames = [],
    signal,
    onProgress,
    bypassCache = false,
  } = params;

  const seriesEntries = entries.filter((e) => e.seriesId === seriesId);
  if (seriesEntries.length === 0) {
    throw new Error(
      `No existen entradas configuradas en el catálogo externo para la Serie ${seriesId}.`
    );
  }

  if (seriesEntries.length === 1 && missingEntityNames.length === 0) {
    const single = seriesEntries[0];
    return fetchExternalInegiVector({
      url: single.url,
      format: single.format,
      seriesId,
      scopeLabel: single.entityName || single.label,
      clipToStudyArea,
      studyAreaFeature,
      studyAreaName,
      catalogEntry: single,
      signal,
      onProgress,
      bypassCache,
    });
  }

  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  const entityGroups: Array<{
    entityLabel: string;
    features: InegiVectorFeature[];
  }> = [];

  let totalSourceFeatures = 0;
  let cachedCount = 0;
  let networkCount = 0;
  let usedRangeAny = false;
  let spatialIndexDetected: boolean | null = null;
  let anyReprojected = false;
  let detectedCrs = 'EPSG:4326 (WGS 84)';

  const urls: string[] = [];
  const entityClaves: string[] = [];
  const entityNames: string[] = [];

  for (let i = 0; i < seriesEntries.length; i++) {
    const entry = seriesEntries[i];
    const entityLabel = entry.entityName || entry.label;
    onProgress?.(
      `Cargando entidad ${i + 1}/${seriesEntries.length}: ${entityLabel} (${entry.format.toUpperCase()})...`
    );

    const rawRes = await fetchSingleExternalRawSource({
      url: entry.url,
      format: entry.format,
      studyAreaFeature,
      signal,
      onProgress,
      labelForProgress: entityLabel,
      bypassCache,
    });

    if (rawRes.fromCache) cachedCount += 1;
    else networkCount += 1;
    if (rawRes.usedRangeQuery) usedRangeAny = true;
    if (rawRes.spatialIndexDetected !== null) {
      spatialIndexDetected =
        spatialIndexDetected === null
          ? rawRes.spatialIndexDetected
          : spatialIndexDetected && rawRes.spatialIndexDetected;
    }

    urls.push(entry.url.trim());
    if (entry.entityClave) entityClaves.push(entry.entityClave);
    entityNames.push(entityLabel);

    if (rawRes.rawFeatures.length === 0) continue;

    const sourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${entityLabel}`;
    const norm = normalizeRawFeatures({
      rawFeatures: rawRes.rawFeatures,
      seriesId,
      sourceLabel,
      prjText: rawRes.prjText,
      metadataReferenceYear: entry.referenceDate || seriesMeta.referenceYear,
      idPrefix: `ext-${seriesId}-${entry.entityClave ?? i}`,
      allowEmpty: true,
    });
    totalSourceFeatures += norm.features.length;
    if (norm.wasReprojected) anyReprojected = true;
    if (norm.wasReprojected) {
      detectedCrs = norm.crsDetected;
    } else if (rawRes.crsHint || entry.crs) {
      detectedCrs = rawRes.crsHint || entry.crs || norm.crsDetected;
    }

    const readyFeatures =
      clipToStudyArea && studyAreaFeature
        ? clipInegiFeaturesToStudyArea(norm.features, studyAreaFeature)
        : norm.features;

    if (readyFeatures.length > 0) {
      entityGroups.push({
        entityLabel,
        features: readyFeatures,
      });
    }
  }

  if (entityGroups.length === 0) {
    throw new Error(
      `Ningún polígono de las entidades seleccionadas (${entityNames.join(
        ', '
      )}) intersecta el área de estudio activa.`
    );
  }

  onProgress?.(
    `Integrando ${entityGroups.length} entidades sin duplicados ni doble conteo...`
  );
  const merged = deduplicateAndResolveMultiEntityFeatures(entityGroups);
  const topologyQc = studyAreaFeature
    ? computeAoiTopologyQualityReport({
        aoiFeature: studyAreaFeature,
        processedFeatures: merged.features,
        clippedToStudyArea: Boolean(clipToStudyArea && studyAreaFeature),
        audit: {
          duplicatePolygonCount: merged.duplicatesRemoved,
        },
      })
    : undefined;

  const primaryFormat = seriesEntries[0].format;
  const accessMethod: InegiVectorDataset['accessMethod'] =
    primaryFormat === 'fgb'
      ? 'external-fgb'
      : primaryFormat === 'zip'
        ? 'external-shapefile'
        : 'external-geojson';

  const effectiveRefYear =
    seriesEntries[0].referenceDate || seriesMeta.referenceYear;
  const scopeEntitiesText = entityNames.join(' + ');

  return {
    id: `ext-multi-${seriesId}-${Date.now()}`,
    label: `${seriesMeta.label} — ${scopeEntitiesText}`,
    seriesId,
    referenceYear: effectiveRefYear,
    scopeLabel:
      clipToStudyArea && studyAreaName
        ? `Multientidad (${scopeEntitiesText}) recortado a: ${studyAreaName}`
        : `Multientidad: ${scopeEntitiesText}`,
    accessMethod,
    sourceUrlOrFile: urls.join(' ; '),
    crsDetected: detectedCrs,
    wasReprojected: anyReprojected,
    totalSourceFeatures,
    features: merged.features,
    clippedToStudyArea: Boolean(clipToStudyArea && studyAreaFeature),
    studyAreaName: clipToStudyArea && studyAreaFeature ? studyAreaName : null,
    loadedAt: new Date().toISOString(),
    topologyQc,
    externalMeta: {
      urls,
      entityClaves,
      entityNames,
      format: primaryFormat,
      usedRangeQuery: usedRangeAny,
      spatialIndexDetected,
      fromCache: cachedCount > 0 && networkCount === 0,
      cachedCount,
      networkCount,
      duplicatesRemoved: merged.duplicatesRemoved,
      overlapAreaResolvedHa: merged.overlapAreaResolvedHa,
      overlapResolutionNote: merged.overlapResolutionNote,
      missingEntityNames:
        missingEntityNames.length > 0 ? missingEntityNames : undefined,
      referenceDate: effectiveRefYear,
      originalSource:
        seriesEntries[0].originalSource ??
        `INEGI — Carta de Uso del Suelo y Vegetación ${seriesMeta.label}`,
      scale: seriesEntries[0].scale ?? '1:250 000',
      usageTerms: seriesEntries[0].usageTerms,
    },
  };
}

/**
 * Queries independent ArcGIS REST vector services for ANY INEGI USyV 1:250 000 series (I–VII)
 * strictly within the active Study Area (AOI).
 *
 * Automatic fallback hierarchy per series (NEVER mixes series):
 * 1. Primary official REST service for `seriesId` (+ complementary Agroecosistemas layer of same series if configured).
 * 2. Alternative / backup REST service for the SAME `seriesId`.
 * 3. Configured remote catalog file(s) (.fgb / .geojson / .zip) for the SAME `seriesId` & intersecting entities.
 * 4. Throws a typed `InegiArcGisRestError` detailing exactly what is missing so the user can import local files.
 */
export async function fetchArcGisInegiVector(params: {
  seriesId: InegiSeriesId;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  studyAreaName: string | null;
  clipToStudyArea: boolean;
  externalCatalogFallbacks?: InegiExternalCatalogEntry[];
  missingCatalogEntityNames?: string[];
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<InegiVectorDataset> {
  const {
    seriesId,
    studyAreaFeature,
    studyAreaName,
    clipToStudyArea,
    externalCatalogFallbacks = [],
    missingCatalogEntityNames = [],
    signal,
    onProgress,
  } = params;

  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  const sources = INEGI_ARCGIS_VECTOR_SOURCES[seriesId] ?? [];
  const matchingCatalogEntries = externalCatalogFallbacks.filter(
    (entry) => entry.seriesId === seriesId
  );

  if (sources.length === 0) {
    if (matchingCatalogEntries.length > 0) {
      onProgress?.(
        `Sin servicio REST configurado; consultando catálogo remoto (${matchingCatalogEntries.length} fuente(s) de ${seriesMeta.label})...`
      );
      return fetchMultiEntityExternalInegiVectors({
        entries: matchingCatalogEntries,
        seriesId,
        clipToStudyArea,
        studyAreaFeature,
        studyAreaName,
        missingEntityNames: missingCatalogEntityNames,
        signal,
        onProgress,
      });
    }
    const missingDetail =
      missingCatalogEntityNames.length > 0
        ? ` Faltan entradas en el catálogo JSON para: ${missingCatalogEntityNames.join(
            ', '
          )}.`
        : '';
    throw new InegiArcGisRestError(
      'source-not-configured',
      `No existe una fuente vectorial REST ni archivos remotos configurados en el catálogo para la ${seriesMeta.label} (${seriesMeta.referenceYear}).${missingDetail} La visualización WMS permanece activa como referencia y puede importar archivos locales o configurar una URL externa.`
    );
  }

  let queryResult: Awaited<ReturnType<typeof queryArcGisLayerByAoi>> | null = null;
  let usedSource = sources[0];
  const attemptErrors: Array<{
    sourceName: string;
    category: InegiArcGisRestError['category'];
    message: string;
  }> = [];

  for (let i = 0; i < sources.length; i++) {
    const candidate = sources[i];
    try {
      if (i > 0) {
        onProgress?.(`Intentando servidor alternativo (${candidate.name})...`);
      }
      queryResult = await queryArcGisLayerByAoi({
        serviceUrl: candidate.url,
        provider: candidate.provider,
        studyAreaFeature,
        corsMode: candidate.corsMode ?? 'cors',
        signal,
        onProgress,
      });
      usedSource = candidate;
      break;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      const typed =
        err instanceof InegiArcGisRestError
          ? err
          : new InegiArcGisRestError(
              'service-unavailable',
              err instanceof Error ? err.message : 'Error de red o servicio.'
            );
      attemptErrors.push({
        sourceName: candidate.name,
        category: typed.category,
        message: `[${typed.categoryLabel}] ${typed.message}`,
      });
    }
  }

  if (!queryResult) {
    if (matchingCatalogEntries.length > 0) {
      try {
        onProgress?.(
          `Servicios REST inaccesibles; usando respaldo del catálogo JSON (${matchingCatalogEntries.length} archivo(s) de ${seriesMeta.label})...`
        );
        return await fetchMultiEntityExternalInegiVectors({
          entries: matchingCatalogEntries,
          seriesId,
          clipToStudyArea,
          studyAreaFeature,
          studyAreaName,
          missingEntityNames: missingCatalogEntityNames,
          signal,
          onProgress,
        });
      } catch (catErr) {
        if ((catErr as Error).name === 'AbortError') throw catErr;
        attemptErrors.push({
          sourceName: `Catálogo remoto (${seriesMeta.label})`,
          category: 'service-unavailable',
          message:
            catErr instanceof Error
              ? catErr.message
              : 'Error al leer fuentes del catálogo remoto.',
        });
      }
    }

    const primaryCategory =
      attemptErrors[0]?.category ?? 'service-unavailable';
    const summaryText = attemptErrors
      .map((e) => `${e.sourceName}: ${e.message}`)
      .join(' | ');
    const missingNote =
      matchingCatalogEntries.length === 0
        ? ` Tampoco hay archivos remotos configurados en el catálogo JSON para ${seriesMeta.label}${
            missingCatalogEntityNames.length > 0
              ? ` (${missingCatalogEntityNames.join(', ')})`
              : ''
          }; puede conectar una URL externa o importar archivos locales.`
        : '';
    throw new InegiArcGisRestError(
      primaryCategory,
      `No fue posible recuperar polígonos vectoriales de ${seriesMeta.label} (${getRestErrorCategoryLabel(
        primaryCategory
      )}). ${summaryText}${missingNote}`
    );
  }

  if (queryResult.features.length === 0) {
    throw new InegiArcGisRestError(
      'no-polygons',
      `El servicio vectorial (${usedSource.name}) respondió correctamente, pero no devolvió polígonos de INEGI ${seriesMeta.label} dentro del área de estudio activa. Verifique que el AOI se encuentre dentro del territorio nacional de México.`,
      { serviceUrl: usedSource.url }
    );
  }

  const effectiveReferenceYear =
    usedSource.metadataReferenceYear ?? seriesMeta.referenceYear;

  onProgress?.(
    `Normalizando ${queryResult.features.length} polígonos oficiales de ${seriesMeta.label}...`
  );

  const primarySourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${usedSource.name}`;
  const normalizedPrimary = normalizeRawFeatures({
    rawFeatures: queryResult.features,
    seriesId,
    sourceLabel: primarySourceLabel,
    adapterKey: usedSource.adapterKey,
    metadataReferenceYear: effectiveReferenceYear,
    idPrefix: `veg-${seriesId}`,
  });

  const combinedAudit = createEmptyValidationAudit();
  combinedAudit.invalidGeometryCount += normalizedPrimary.audit.invalidGeometryCount;
  combinedAudit.repairedGeometryCount += normalizedPrimary.audit.repairedGeometryCount;
  combinedAudit.discardedInvalidCount += normalizedPrimary.audit.discardedInvalidCount;
  combinedAudit.invalidOriginalGeometries.push(
    ...normalizedPrimary.audit.invalidOriginalGeometries
  );
  combinedAudit.repairLog.push(...normalizedPrimary.audit.repairLog);

  const originalBeforeClip: InegiVectorFeature[] = [...normalizedPrimary.features];

  // Clip primary vegetation polygons first to keep subsequent overlap difference strictly inside AOI
  let workingVegFeatures = normalizedPrimary.features;
  let workingPlaceholderIds = new Set<string>(normalizedPrimary.placeholderIds);
  let didClip = false;

  if (clipToStudyArea) {
    onProgress?.(
      `Recortando ${workingVegFeatures.length} polígonos de vegetación al AOI y calculando áreas geodésicas...`
    );
    const clipVegAudit = clipInegiFeaturesToStudyAreaWithAudit(
      workingVegFeatures,
      studyAreaFeature
    );
    const clippedVeg = clipVegAudit.clippedFeatures;
    combinedAudit.outsideAoiCount += clipVegAudit.outsideAoiCount;
    combinedAudit.repairedGeometryCount += clipVegAudit.componentRecoveryCount;
    combinedAudit.repairLog.push(...clipVegAudit.repairRecords);
    didClip = true;
    const clippedPlaceholderIds = new Set<string>();
    for (const f of clippedVeg) {
      const baseId = f.properties.__id.replace(/-clip-\d+$/, '');
      if (normalizedPrimary.placeholderIds.has(baseId)) {
        clippedPlaceholderIds.add(f.properties.__id);
      }
    }
    workingVegFeatures = clippedVeg;
    workingPlaceholderIds = clippedPlaceholderIds;
  }

  // Optional complementary Agroecosistemas layer for the EXACT SAME series (Series II–V)
  let totalSourceFeatureCount = normalizedPrimary.features.length;
  let totalPagesFetched = queryResult.meta.pagesFetched;
  let agroLayerIntegrated = false;
  let agroLayerStatus: string | undefined;
  let overlapResolutionNote: string | undefined;
  let agroLayerUrl: string | undefined;

  if (
    usedSource.complementaryAgroUrl &&
    usedSource.agroIntegrationMode &&
    usedSource.agroIntegrationMode !== 'none'
  ) {
    agroLayerUrl = usedSource.complementaryAgroUrl;
    const agroName =
      usedSource.complementaryAgroName ??
      `Agroecosistemas ${seriesMeta.label}`;
    try {
      onProgress?.(`Consultando capa complementaria: ${agroName}...`);
      const agroQuery = await queryArcGisLayerByAoi({
        serviceUrl: usedSource.complementaryAgroUrl,
        provider: usedSource.provider,
        studyAreaFeature,
        corsMode: usedSource.corsMode ?? 'cors',
        signal,
        onProgress,
      });
      totalPagesFetched += agroQuery.meta.pagesFetched;

      if (agroQuery.features.length > 0) {
        const agroSourceLabel = `INEGI USyV 1:250 000 (${seriesMeta.label}) · ${agroName}`;
        const normalizedAgro = normalizeRawFeatures({
          rawFeatures: agroQuery.features,
          seriesId,
          sourceLabel: agroSourceLabel,
          adapterKey: usedSource.complementaryAgroAdapterKey,
          metadataReferenceYear: effectiveReferenceYear,
          idPrefix: `agro-${seriesId}`,
          allowEmpty: true,
        });
        totalSourceFeatureCount += normalizedAgro.features.length;
        combinedAudit.invalidGeometryCount +=
          normalizedAgro.audit.invalidGeometryCount;
        combinedAudit.repairedGeometryCount +=
          normalizedAgro.audit.repairedGeometryCount;
        combinedAudit.discardedInvalidCount +=
          normalizedAgro.audit.discardedInvalidCount;
        combinedAudit.invalidOriginalGeometries.push(
          ...normalizedAgro.audit.invalidOriginalGeometries
        );
        combinedAudit.repairLog.push(...normalizedAgro.audit.repairLog);
        originalBeforeClip.push(...normalizedAgro.features);

        let readyAgroFeatures = normalizedAgro.features;
        if (clipToStudyArea) {
          const clipAgroAudit = clipInegiFeaturesToStudyAreaWithAudit(
            normalizedAgro.features,
            studyAreaFeature
          );
          readyAgroFeatures = clipAgroAudit.clippedFeatures;
          combinedAudit.outsideAoiCount += clipAgroAudit.outsideAoiCount;
          combinedAudit.repairedGeometryCount +=
            clipAgroAudit.componentRecoveryCount;
          combinedAudit.repairLog.push(...clipAgroAudit.repairRecords);
        }

        if (readyAgroFeatures.length > 0) {
          onProgress?.(
            `Integrando ${readyAgroFeatures.length} polígonos de ${agroName} sin duplicar superficies...`
          );
          const integrated = integrateVegetationAndAgroLayers({
            vegFeatures: workingVegFeatures,
            vegPlaceholderIds: workingPlaceholderIds,
            agroFeatures: readyAgroFeatures,
            mode: usedSource.agroIntegrationMode,
            agroLayerLabel: agroName,
          });
          workingVegFeatures = integrated.features;
          combinedAudit.duplicatePolygonCount += integrated.duplicatesRemoved;
          combinedAudit.unresolvedConflictAreaHectares +=
            integrated.unresolvedConflictAreaHa;
          agroLayerIntegrated = integrated.agroAddedCount > 0;
          agroLayerStatus = `${agroName} integrada (${integrated.agroAddedCount} polígonos agropecuarios válidos).`;
          overlapResolutionNote = integrated.overlapResolutionNote;
        } else {
          agroLayerStatus = `${agroName} consultada: sin polígonos agropecuarios válidos dentro del AOI (${normalizedAgro.skippedCount} registros «NO APLICABLE» filtrados).`;
        }
      } else {
        agroLayerStatus = `${agroName} consultada: sin polígonos en el AOI.`;
      }
    } catch (agroErr) {
      if ((agroErr as Error).name === 'AbortError') throw agroErr;
      const reason =
        agroErr instanceof InegiArcGisRestError
          ? `[${agroErr.categoryLabel}] ${agroErr.message}`
          : agroErr instanceof Error
            ? agroErr.message
            : 'capa complementaria no disponible';
      agroLayerStatus = `${agroName} omitida (${reason}). Se conservan íntegros los polígonos de la capa principal de ${seriesMeta.label}.`;
    }
  }

  const deduped = deduplicateVectorPolygons(workingVegFeatures);
  workingVegFeatures = deduped.uniqueFeatures;
  combinedAudit.duplicatePolygonCount += deduped.duplicateCount;
  combinedAudit.repairLog.push(...deduped.repairRecords);

  if (workingVegFeatures.length === 0) {
    throw new InegiArcGisRestError(
      'no-polygons',
      `Los polígonos recuperados de ${seriesMeta.label} no conservaron área de intersección válida con el polígono del área de estudio.`,
      { serviceUrl: usedSource.url }
    );
  }

  onProgress?.('Ejecutando control de calidad topológica del AOI...');
  const topologyQc = computeAoiTopologyQualityReport({
    aoiFeature: studyAreaFeature,
    processedFeatures: workingVegFeatures,
    originalFeatures: originalBeforeClip,
    clippedToStudyArea: didClip,
    audit: combinedAudit,
  });

  const crsLabel =
    queryResult.meta.returnedSpatialReference ||
    (normalizedPrimary.crsDetected === 'EPSG:4326 (WGS84)'
      ? 'EPSG:4326 (WGS 84)'
      : normalizedPrimary.crsDetected);

  return {
    id: `arcgis-${seriesId}-${Date.now()}`,
    label: `INEGI USyV ${seriesMeta.label} (${effectiveReferenceYear})`,
    seriesId,
    referenceYear: effectiveReferenceYear,
    scopeLabel:
      didClip && studyAreaName
        ? `Recortado a: ${studyAreaName}`
        : studyAreaName
          ? `Intersección espacial: ${studyAreaName}`
          : 'Consulta espacial ArcGIS REST',
    accessMethod: 'arcgis-rest',
    sourceUrlOrFile: usedSource.url,
    crsDetected: crsLabel,
    wasReprojected:
      Boolean(queryResult.meta.clientReprojected) ||
      normalizedPrimary.wasReprojected,
    totalSourceFeatures: totalSourceFeatureCount,
    features: workingVegFeatures,
    clippedToStudyArea: didClip,
    studyAreaName: studyAreaName ?? null,
    loadedAt: new Date().toISOString(),
    originalFeaturesBeforeClip: didClip ? originalBeforeClip : undefined,
    topologyQc,
    arcgisMeta: {
      ...queryResult.meta,
      pagesFetched: totalPagesFetched,
      agroLayerIntegrated,
      agroLayerUrl,
      agroLayerStatus,
      overlapResolutionNote,
    },
    coverageNote: usedSource.coverageNote,
  };
}

/**
 * Parses a centralized JSON catalog payload linking INEGI series, federal entities,
 * real HTTPS vector URLs, format (.fgb/.geojson/.zip), CRS, reference date, source, scale, and usage terms.
 */
export function parseExternalCatalogPayload(
  json: unknown,
  options?: { allowEmpty?: boolean }
): InegiExternalCatalogEntry[] {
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

  const entityMap = new Map(MEXICAN_ENTITIES.map((e) => [e.clave, e.name]));
  const valid: InegiExternalCatalogEntry[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!rawUrl) continue;

    const urlCheck = validateExternalVectorUrl(rawUrl);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) continue;

    const rawSeries = String(obj.seriesId ?? obj.series ?? obj.serie ?? '');
    if (!rawSeries.trim()) continue;
    const seriesId = parseSeriesFromAttr(rawSeries, 'VII');

    const rawClave =
      typeof obj.entityClave === 'string'
        ? obj.entityClave.trim().padStart(2, '0')
        : typeof obj.claveEntidad === 'string'
          ? obj.claveEntidad.trim().padStart(2, '0')
          : typeof obj.entityClave === 'number'
            ? String(obj.entityClave).padStart(2, '0')
            : undefined;

    const entityName =
      (typeof obj.entityName === 'string' && obj.entityName.trim()) ||
      (typeof obj.entidad === 'string' && obj.entidad.trim()) ||
      (rawClave ? entityMap.get(rawClave) : undefined);

    const rawFmt = String(obj.format ?? obj.formato ?? '').toLowerCase().trim();
    const inferredFmt = inferFormatFromUrl(urlCheck.normalizedUrl);
    const format: InegiExternalVectorFormat =
      rawFmt === 'fgb' || rawFmt === 'flatgeobuf'
        ? 'fgb'
        : rawFmt === 'zip' || rawFmt === 'shapefile' || rawFmt === 'shp'
          ? 'zip'
          : rawFmt === 'geojson' || rawFmt === 'json'
            ? 'geojson'
            : (inferredFmt ?? 'fgb');

    const label =
      (typeof obj.label === 'string' && obj.label.trim()) ||
      (entityName
        ? `Serie ${seriesId} — ${entityName}${rawClave ? ` (${rawClave})` : ''}`
        : `Serie ${seriesId} (${format.toUpperCase()})`);

    valid.push({
      seriesId,
      entityClave: rawClave,
      entityName,
      regionName:
        typeof obj.regionName === 'string' ? obj.regionName.trim() : undefined,
      label,
      format,
      url: urlCheck.normalizedUrl,
      crs:
        typeof obj.crs === 'string'
          ? obj.crs.trim()
          : typeof obj.sistemaReferencia === 'string'
            ? obj.sistemaReferencia.trim()
            : undefined,
      referenceDate:
        typeof obj.referenceDate === 'string'
          ? obj.referenceDate.trim()
          : typeof obj.fechaReferencia === 'string'
            ? obj.fechaReferencia.trim()
            : undefined,
      originalSource:
        typeof obj.originalSource === 'string'
          ? obj.originalSource.trim()
          : typeof obj.fuenteOriginal === 'string'
            ? obj.fuenteOriginal.trim()
            : undefined,
      scale:
        typeof obj.scale === 'string'
          ? obj.scale.trim()
          : typeof obj.escala === 'string'
            ? obj.escala.trim()
            : '1:250 000',
      usageTerms:
        typeof obj.usageTerms === 'string'
          ? obj.usageTerms.trim()
          : typeof obj.condicionesUso === 'string'
            ? obj.condicionesUso.trim()
            : undefined,
    });
  }

  if (valid.length === 0 && !options?.allowEmpty) {
    throw new Error(
      'El catálogo no contiene entradas con direcciones HTTPS válidas.'
    );
  }
  return valid;
}

/**
 * Loads an external catalog JSON manifest listing partitioned INEGI layers by series/entity.
 * Supports both absolute HTTPS URLs and deployment-relative URLs (for GitHub Pages centralized config).
 */
export async function fetchExternalCatalogManifest(
  manifestUrl: string,
  signal?: AbortSignal,
  options?: { allowEmpty?: boolean; allowRelative?: boolean }
): Promise<InegiExternalCatalogEntry[]> {
  const trimmed = manifestUrl.trim();
  const targetUrl =
    options?.allowRelative && !/^https?:\/\//i.test(trimmed)
      ? trimmed
      : validateHttpUrl(trimmed);

  const res = await fetchWithTimeout(
    targetUrl,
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
  return parseExternalCatalogPayload(json, {
    allowEmpty: options?.allowEmpty,
  });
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

  const coverageOfStudyAreaPct = dataset.topologyQc
    ? dataset.topologyQc.effectiveCoveragePct
    : dataset.clippedToStudyArea &&
        studyAreaTotalHectares &&
        studyAreaTotalHectares > 0
      ? Math.min(100, (totalAreaHectares / studyAreaTotalHectares) * 100)
      : null;

  const codeAvailability = evaluateThematicCodeAvailability(
    categories.map((c) => c.code),
    { isGeneralized: mode === 'generalized' }
  );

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
    hasThematicCodes: codeAvailability.hasAnyCode,
    thematicCodeNote: codeAvailability.metadataNote,
    topologyQc: dataset.topologyQc ?? null,
    computedAt: new Date().toISOString(),
  };
}
