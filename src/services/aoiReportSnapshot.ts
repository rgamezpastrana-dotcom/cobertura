import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  getInegiFeatureColor,
  INEGI_GENERALIZED_GROUP_MAP,
  INEGI_SCALE_WARNING_TEXT,
  INEGI_SERIES_MAP,
  INEGI_USOSUELO_URL,
  INEGI_USYV_PROGRAMA_URL,
  resolveGeneralizedGroup,
} from '../config/inegiCatalog';
import { findOfficialIntersectingStates } from './aoiReportCartography';
import { computeAoiTopologyQualityReport } from './topologyQualityControl';
import type {
  AoiReportCategoryRow,
  AoiReportInterpretation,
  AoiReportMethodologicalMeta,
  AoiReportModuleId,
  AoiReportOverlapDiagnostics,
  AoiReportSnapshot,
  AoiReportSourceReference,
  AoiReportTopologyQualitySummary,
  AoiReportVectorPolygon,
} from '../types/aoiReport';
import type { IndividualTerritorialStats, RasterSnapshot } from '../types/analysis';
import type { StudyAreaState } from '../types/geospatial';
import type {
  HomologationRule,
  InegiVectorDataset,
  InegiVectorFeature,
} from '../types/mexicoVegetation';
import { computeStudyAreaMetrics } from '../utils/geometry';
import {
  evaluateThematicCodeAvailability,
  formatCategoryLabelWithCode,
} from '../utils/thematicCode';

const OVERLAP_TOLERANCE_PCT = 0.5; // 0.5% tolerance for floating-point geodesic clipping

function identifyIntersectingMexicanEntities(
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null
) {
  if (!studyAreaFeature) return [];
  return findOfficialIntersectingStates(studyAreaFeature).map((st) => ({
    clave: st.properties.cve_ent,
    nombre: st.properties.nomgeo,
  }));
}

export function formatReportNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return 'No disponible';
  return new Intl.NumberFormat('es-MX', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatReportInteger(value: number): string {
  if (!Number.isFinite(value)) return 'No disponible';
  return new Intl.NumberFormat('es-MX', {
    maximumFractionDigits: 0,
  }).format(Math.round(value));
}

function formatDateIsoLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const cleaned = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Generates standardized scientific report filename, e.g.:
 * GeoCOVER_AOI_Orizaba_Veracruz_INEGI_SerieVII_2026-12-17.pdf
 */
export function buildAoiReportFilename(
  studyAreaName: string,
  datasetFilenameTag: string,
  date: Date = new Date()
): string {
  const sitePart = sanitizeFilenameSegment(studyAreaName, 'AreaDeEstudio');
  const dataPart = sanitizeFilenameSegment(datasetFilenameTag, 'Analisis');
  return `GeoCOVER_AOI_${sitePart}_${dataPart}_${formatDateIsoLocal(date)}.pdf`;
}

function deepCloneGeometry<T extends Polygon | MultiPolygon>(geom: T): T {
  return JSON.parse(JSON.stringify(geom)) as T;
}

function extractFormationFromRaw(raw: Record<string, unknown>): string | null {
  const keys = ['FORM_VEG_INEGI', 'FORM_VEG', 'FORMACION', 'FORMACION_VEG'];
  for (const k of keys) {
    const val = raw[k];
    if (typeof val === 'string' && val.trim()) return val.trim();
    const lowerKey = Object.keys(raw).find(
      (rk) => rk.toLowerCase() === k.toLowerCase()
    );
    if (lowerKey) {
      const lv = raw[lowerKey];
      if (typeof lv === 'string' && lv.trim()) return lv.trim();
    }
  }
  return null;
}

function computeOverlapDiagnostics(
  sumCategoryAreaHa: number,
  aoiAreaHa: number
): AoiReportOverlapDiagnostics {
  if (aoiAreaHa <= 0) {
    return {
      hasOverlap: false,
      excessAreaHectares: 0,
      sumCategoryPctOfAoi: 0,
      note: null,
    };
  }
  const sumPct = (sumCategoryAreaHa / aoiAreaHa) * 100;
  const excessHa = sumCategoryAreaHa - aoiAreaHa;
  const hasOverlap = sumPct > 100 + OVERLAP_TOLERANCE_PCT && excessHa > 0.01;

  return {
    hasOverlap,
    excessAreaHectares: hasOverlap ? excessHa : 0,
    sumCategoryPctOfAoi: sumPct,
    note: hasOverlap
      ? `Se detectó una superposición geométrica entre polígonos de categorías: la suma de superficies (${formatReportNumber(
          sumCategoryAreaHa,
          2
        )} ha; ${formatReportNumber(
          sumPct,
          2
        )} %) excede la superficie total del AOI (${formatReportNumber(
          aoiAreaHa,
          2
        )} ha) en ${formatReportNumber(
          excessHa,
          2
        )} ha. Los valores se reportan íntegros sin ajuste artificial al 100 %.`
      : null,
  };
}

/**
 * Builds an immutable, self-consistent AOI report snapshot from Module 2 (INEGI USyV).
 * Returns null if no valid AOI geometry or no valid vector polygons exist.
 */
export function buildInegiAoiReportSnapshot(params: {
  studyArea: StudyAreaState;
  dataset: InegiVectorDataset | null;
  features: InegiVectorFeature[];
  categoryViewMode: 'original' | 'generalized';
  homologationRules: HomologationRule[];
}): AoiReportSnapshot | null {
  const { studyArea, dataset, features, categoryViewMode, homologationRules } =
    params;

  if (!studyArea.feature || !dataset || features.length === 0) {
    return null;
  }

  const frozenAoiFeature: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    geometry: deepCloneGeometry(studyArea.feature.geometry),
    properties: { ...(studyArea.feature.properties ?? {}) },
  };

  const metrics = studyArea.metrics ?? computeStudyAreaMetrics(frozenAoiFeature);
  const aoiAreaHectares = metrics.areaHectares;
  const aoiAreaSqKm = metrics.areaSqKm;
  if (!Number.isFinite(aoiAreaHectares) || aoiAreaHectares <= 0) {
    return null;
  }

  const seriesMeta = INEGI_SERIES_MAP[dataset.seriesId];
  const entities = identifyIntersectingMexicanEntities(frozenAoiFeature).map(
    (e) => e.nombre
  );

  // Aggregate categories while preserving exact original codes, names, colors & formations
  const catMap = new Map<
    string,
    {
      key: string;
      code: string;
      name: string;
      formationCounts: Map<string, number>;
      condition: string;
      successionPhase: string;
      generalizedGroupId: string | null;
      color: string;
      polygonCount: number;
      areaHectares: number;
      areaSqKm: number;
    }
  >();

  const vectorPolygons: AoiReportVectorPolygon[] = [];
  let sumCategoryAreaHa = 0;
  let sumCategoryAreaSqKm = 0;

  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    const p = feat.properties;
    if (!Number.isFinite(p.areaHectares) || p.areaHectares <= 0) continue;

    sumCategoryAreaHa += p.areaHectares;
    sumCategoryAreaSqKm += p.areaSqKm;

    const groupId = resolveGeneralizedGroup(
      p.originalName,
      p.originalCode,
      homologationRules
    );

    const color =
      categoryViewMode === 'generalized'
        ? (INEGI_GENERALIZED_GROUP_MAP[groupId]?.color ?? '#6C7D72')
        : getInegiFeatureColor(
            p.originalName,
            p.originalCode,
            p.condition,
            p.successionPhase,
            homologationRules
          );

    const formation = extractFormationFromRaw(p.rawAttributes ?? {});

    vectorPolygons.push({
      id: p.__id || `poly-${i}`,
      geometry: deepCloneGeometry(feat.geometry),
      color,
      code: categoryViewMode === 'generalized' ? groupId : p.originalCode,
      name:
        categoryViewMode === 'generalized'
          ? (INEGI_GENERALIZED_GROUP_MAP[groupId]?.nameEs ?? p.originalName)
          : p.originalName,
    });

    const key =
      categoryViewMode === 'original'
        ? `${p.originalCode}::${p.originalName}`
        : groupId;

    const existing = catMap.get(key);
    if (existing) {
      existing.polygonCount += 1;
      existing.areaHectares += p.areaHectares;
      existing.areaSqKm += p.areaSqKm;
      if (formation) {
        existing.formationCounts.set(
          formation,
          (existing.formationCounts.get(formation) ?? 0) + p.areaHectares
        );
      }
    } else {
      const fMap = new Map<string, number>();
      if (formation) fMap.set(formation, p.areaHectares);

      catMap.set(key, {
        key,
        code: categoryViewMode === 'original' ? p.originalCode : groupId,
        name:
          categoryViewMode === 'original'
            ? p.originalName
            : (INEGI_GENERALIZED_GROUP_MAP[groupId]?.nameEs ?? p.originalName),
        formationCounts: fMap,
        condition:
          categoryViewMode === 'original' ? p.condition : 'Agrupación ecológica',
        successionPhase:
          categoryViewMode === 'original' ? p.successionPhase : 'No aplica',
        generalizedGroupId: groupId,
        color,
        polygonCount: 1,
        areaHectares: p.areaHectares,
        areaSqKm: p.areaSqKm,
      });
    }
  }

  if (catMap.size === 0 || vectorPolygons.length === 0) {
    return null;
  }

  // Compute or reuse exact geometric QC (union coverage, exact AOI \ Union gaps, physical overlaps)
  const topologyQcFull =
    dataset.topologyQc &&
    Math.abs(dataset.topologyQc.aoiAreaHectares - aoiAreaHectares) < 0.05 &&
    Math.abs(
      dataset.topologyQc.sumPolygonAreaHectares - sumCategoryAreaHa
    ) < 0.05
      ? dataset.topologyQc
      : computeAoiTopologyQualityReport({
          aoiFeature: frozenAoiFeature,
          processedFeatures: features,
          originalFeatures: dataset.originalFeaturesBeforeClip ?? [],
          clippedToStudyArea: dataset.clippedToStudyArea,
          audit: {
            invalidGeometryCount: dataset.topologyQc?.invalidGeometryCount ?? 0,
            repairedGeometryCount: dataset.topologyQc?.repairedGeometryCount ?? 0,
            discardedInvalidCount: dataset.topologyQc?.discardedInvalidCount ?? 0,
            duplicatePolygonCount: dataset.topologyQc?.duplicatePolygonCount ?? 0,
            outsideAoiCount: dataset.topologyQc?.outsideAoiCount ?? 0,
            unresolvedConflictAreaHectares:
              dataset.topologyQc?.unresolvedConflictAreaHectares ?? 0,
            repairLog: dataset.topologyQc?.repairLog ?? [],
            invalidOriginalGeometries:
              dataset.topologyQc?.diagnostics.invalidGeometries.features ?? [],
          },
        });

  const sumPctOfAoi =
    aoiAreaHectares > 0 ? (sumCategoryAreaHa / aoiAreaHectares) * 100 : 0;
  const hasOverlap =
    topologyQcFull.hasNonExclusivePartition ||
    (sumPctOfAoi > 100 + OVERLAP_TOLERANCE_PCT &&
      sumCategoryAreaHa - aoiAreaHectares > 0.01);
  const excessAreaHectares = Math.max(
    topologyQcFull.multiplicityExcessAreaHectares,
    Math.max(0, sumCategoryAreaHa - aoiAreaHectares)
  );
  const overlap: AoiReportOverlapDiagnostics = {
    hasOverlap,
    excessAreaHectares: hasOverlap ? excessAreaHectares : 0,
    physicalOverlapAreaHectares: topologyQcFull.physicalOverlapAreaHectares,
    sumCategoryPctOfAoi: sumPctOfAoi,
    note: hasOverlap
      ? `Se detectó superposición geométrica entre polígonos (partición no excluyente): la suma de superficies individuales (${formatReportNumber(
          sumCategoryAreaHa,
          2
        )} ha; ${formatReportNumber(
          sumPctOfAoi,
          2
        )} % del AOI) supera la unión geométrica válida (${formatReportNumber(
          topologyQcFull.unionCoverageAreaHectares,
          2
        )} ha) en ${formatReportNumber(
          topologyQcFull.multiplicityExcessAreaHectares,
          2
        )} ha, con ${formatReportNumber(
          topologyQcFull.physicalOverlapAreaHectares,
          2
        )} ha afectadas por traslape físico. Los porcentajes por categoría se reportan íntegros sin ajuste artificial al 100 %.`
      : null,
  };

  // Exact geometric union coverage (bounded by AOI when clipped) and exact AOI \ Union uncovered gap
  const validAreaHectares = dataset.clippedToStudyArea
    ? topologyQcFull.unionCoverageAreaHectares
    : sumCategoryAreaHa;
  const validAreaSqKm = validAreaHectares / 100;

  const noDataAreaHectares = dataset.clippedToStudyArea
    ? topologyQcFull.uncoveredAreaHectares < 0.01
      ? 0
      : topologyQcFull.uncoveredAreaHectares
    : 0;
  const noDataAreaSqKm = noDataAreaHectares / 100;

  const validCoveragePct = dataset.clippedToStudyArea
    ? topologyQcFull.effectiveCoveragePct
    : aoiAreaHectares > 0
      ? (sumCategoryAreaHa / aoiAreaHectares) * 100
      : 0;

  const topologyQcSummary: AoiReportTopologyQualitySummary = {
    aoiAreaHectares: topologyQcFull.aoiAreaHectares,
    sumPolygonAreaHectares: topologyQcFull.sumPolygonAreaHectares,
    unionCoverageAreaHectares: topologyQcFull.unionCoverageAreaHectares,
    uncoveredAreaHectares: noDataAreaHectares,
    physicalOverlapAreaHectares: topologyQcFull.physicalOverlapAreaHectares,
    multiplicityExcessAreaHectares:
      topologyQcFull.multiplicityExcessAreaHectares,
    effectiveCoveragePct: topologyQcFull.effectiveCoveragePct,
    invalidGeometryCount: topologyQcFull.invalidGeometryCount,
    repairedGeometryCount: topologyQcFull.repairedGeometryCount,
    discardedInvalidCount: topologyQcFull.discardedInvalidCount,
    duplicatePolygonCount: topologyQcFull.duplicatePolygonCount,
    outsideAoiCount: topologyQcFull.outsideAoiCount,
    unresolvedConflictAreaHectares:
      topologyQcFull.unresolvedConflictAreaHectares,
    hasNonExclusivePartition: hasOverlap,
    warningNote: topologyQcFull.warningNote,
  };

  // Sort descending by surface area
  const sortedCategories: AoiReportCategoryRow[] = Array.from(catMap.values())
    .sort((a, b) => b.areaHectares - a.areaHectares)
    .map((item, idx) => {
      // Pick dominant formation label if multiple exist inside same key
      let topFormation: string | null = null;
      let topFormationHa = -1;
      for (const [fLabel, fHa] of item.formationCounts.entries()) {
        if (fHa > topFormationHa) {
          topFormationHa = fHa;
          topFormation = fLabel;
        }
      }

      return {
        rank: idx + 1,
        key: item.key,
        code: item.code,
        name: item.name,
        formation: topFormation,
        condition: item.condition,
        successionPhase: item.successionPhase,
        generalizedGroupId: item.generalizedGroupId,
        color: item.color,
        polygonCount: item.polygonCount,
        areaHectares: item.areaHectares,
        areaSqKm: item.areaSqKm,
        pctOfAoi:
          aoiAreaHectares > 0 ? (item.areaHectares / aoiAreaHectares) * 100 : 0,
        pctOfValid:
          sumCategoryAreaHa > 0
            ? (item.areaHectares / sumCategoryAreaHa) * 100
            : 0,
      };
    });

  const effectiveRefYear = dataset.referenceYear || seriesMeta.referenceYear;
  const agroIntegrationNote = [
    dataset.arcgisMeta?.agroLayerStatus,
    dataset.arcgisMeta?.overlapResolutionNote,
  ]
    .filter(Boolean)
    .join(' ');

  const accessMethodDesc: Record<InegiVectorDataset['accessMethod'], string> = {
    'arcgis-rest': `Consulta espacial ArcGIS REST restringida al AOI (${
      dataset.arcgisMeta?.serviceName ?? 'SEMARNAT / INEGI'
    }, formato ${
      dataset.arcgisMeta?.responseFormat === 'esri-json' ? 'Esri JSON' : 'GeoJSON'
    }${
      dataset.arcgisMeta?.transportMode === 'jsonp-esri-json'
        ? ' vía JSONP nativo'
        : ''
    }, ${dataset.arcgisMeta?.pagesFetched ?? 1} página(s)).${
      agroIntegrationNote ? ` ${agroIntegrationNote}` : ''
    }`,
    'external-fgb': `Lectura remota FlatGeobuf (.fgb) filtrada espacialmente por rectángulo envolvente del AOI vía HTTP Range${
      dataset.externalMeta?.overlapResolutionNote &&
      (dataset.externalMeta?.entityNames?.length ?? 0) > 1
        ? `. ${dataset.externalMeta.overlapResolutionNote}`
        : '.'
    }`,
    'external-geojson': `Carga remota de archivo vectorial GeoJSON externo con recorte espacial en navegador${
      dataset.externalMeta?.overlapResolutionNote &&
      (dataset.externalMeta?.entityNames?.length ?? 0) > 1
        ? `. ${dataset.externalMeta.overlapResolutionNote}`
        : '.'
    }`,
    'external-shapefile': `Descarga remota de Shapefile comprimido (.zip) con lectura de .prj, reproyección automática a WGS84 y recorte espacial en navegador${
      dataset.externalMeta?.overlapResolutionNote &&
      (dataset.externalMeta?.entityNames?.length ?? 0) > 1
        ? `. ${dataset.externalMeta.overlapResolutionNote}`
        : '.'
    }`,
    'local-geojson':
      'Importación directa de archivo vectorial GeoJSON proporcionado por el usuario.',
    'local-shapefile':
      'Importación directa de archivo Shapefile ZIP con lectura de .prj y reproyección a WGS84.',
  };

  const methodology: AoiReportMethodologicalMeta = {
    dataNature: 'vector-intersection',
    geometryRetrievalMethod: accessMethodDesc[dataset.accessMethod],
    aoiValidationSummary: studyArea.validation
      ? `${
          studyArea.validation.isValid
            ? 'Geometría válida'
            : 'Geometría revisada con advertencias topológicas'
        } (${metrics.geometryType}, ${metrics.ringCount} anillo(s), ${
          metrics.vertexCount
        } vértices, origen: ${studyArea.source ?? 'delimitación en visor'}).`
      : 'Geometría poligonal WGS84 validada en sesión.',
    spatialOperationSummary: dataset.clippedToStudyArea
      ? 'Intersección vectorial polígono-a-polígono real (Turf.js / operaciones booleanas sobre geometrías vectoriales) recortando cada polígono de INEGI exactamente al límite del AOI. Este procedimiento corresponde a un análisis espacial vectorial cuantitativo real y difiere fundamentalmente de un enmascaramiento visual sobre capas de imagen WMS.'
      : 'Consulta de polígonos vectoriales que intersectan el AOI (sin recorte de borde aplicado).',
    areaCalculationMethod:
      'Cálculo geodésico exacto sobre el elipsoide WGS84 (fórmula de Chamberlain–Duquette implementada en Turf.js), expresado en hectáreas (ha = m² / 10 000) y kilómetros cuadrados (km² = m² / 1 000 000).',
    crsLabel: dataset.crsDetected || 'EPSG:4326 (WGS 84)',
    originalScaleOrResolution: `${seriesMeta.scale} (unidad mínima cartografiable aprox. 25–50 ha)`,
    scaleLimitationsNote: INEGI_SCALE_WARNING_TEXT,
    isInegi1to250k: true,
  };

  const consultedAt = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(dataset.loadedAt || Date.now()));

  const references: AoiReportSourceReference[] = [
    {
      institution:
        'Instituto Nacional de Estadística y Geografía (INEGI)',
      datasetName: `Conjunto de Datos Vectoriales de Uso del Suelo y Vegetación, Escala 1:250 000`,
      seriesOrVersion: `${seriesMeta.label} (${seriesMeta.surveyPeriod})`,
      referenceDate: effectiveRefYear,
      accessUrl: INEGI_USOSUELO_URL,
      consultedAt,
      attribution: `INEGI — Carta de Uso del Suelo y Vegetación ${seriesMeta.label}, escala 1:250 000 (${effectiveRefYear}). Programa USyV: ${INEGI_USYV_PROGRAMA_URL}`,
    },
  ];

  if (dataset.accessMethod === 'arcgis-rest' && dataset.arcgisMeta) {
    references.push({
      institution: dataset.arcgisMeta.provider,
      datasetName: dataset.arcgisMeta.serviceName,
      seriesOrVersion: `${seriesMeta.label} · ArcGIS REST (${dataset.arcgisMeta.responseFormat})`,
      referenceDate: effectiveRefYear,
      accessUrl: dataset.arcgisMeta.serviceUrl,
      consultedAt,
      attribution: `Servicio vectorial ArcGIS REST consultado exclusivamente para la extensión del AOI (${dataset.arcgisMeta.provider}).`,
    });
    if (dataset.arcgisMeta.agroLayerIntegrated && dataset.arcgisMeta.agroLayerUrl) {
      references.push({
        institution: dataset.arcgisMeta.provider,
        datasetName: `Capa complementaria de Agroecosistemas (${seriesMeta.label})`,
        seriesOrVersion: `${seriesMeta.label} · ArcGIS REST (${dataset.arcgisMeta.responseFormat})`,
        referenceDate: effectiveRefYear,
        accessUrl: dataset.arcgisMeta.agroLayerUrl,
        consultedAt,
        attribution:
          dataset.arcgisMeta.overlapResolutionNote ??
          `Integración sin doble conteo de agroecosistemas de la ${seriesMeta.label}.`,
      });
    }
  } else if (
    (dataset.accessMethod === 'external-fgb' ||
      dataset.accessMethod === 'external-geojson' ||
      dataset.accessMethod === 'external-shapefile') &&
    dataset.sourceUrlOrFile
  ) {
    const extMeta = dataset.externalMeta;
    references.push({
      institution:
        extMeta?.originalSource ??
        'Repositorio vectorial externo conectado por el usuario',
      datasetName: dataset.label,
      seriesOrVersion: `${seriesMeta.label} (${(extMeta?.format ?? 'fgb').toUpperCase()})`,
      referenceDate: effectiveRefYear,
      accessUrl: extMeta?.urls?.[0] ?? dataset.sourceUrlOrFile,
      consultedAt,
      attribution: [
        `Fuente vectorial externa: ${dataset.sourceUrlOrFile}`,
        extMeta?.usageTerms ? `Condiciones de uso: ${extMeta.usageTerms}` : '',
        extMeta?.overlapResolutionNote && (extMeta.entityNames.length > 1)
          ? extMeta.overlapResolutionNote
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  const codeAvailability = evaluateThematicCodeAvailability(
    sortedCategories.map((c) => c.code),
    { isGeneralized: categoryViewMode === 'generalized' }
  );

  return {
    snapshotId: `rep-inegi-${dataset.seriesId}-${Date.now()}`,
    capturedAtIso: new Date().toISOString(),
    moduleId: 'inegi-usyv',
    moduleLabel: 'Vegetación y uso del suelo de México (INEGI)',
    datasetFilenameTag: `INEGI_Serie${dataset.seriesId}`,

    studyAreaName: studyArea.name || 'Área de estudio sin nombre',
    studyAreaFeature: frozenAoiFeature,
    centroidLatLng: [metrics.centroid[0], metrics.centroid[1]],
    bbox: [metrics.bbox[0], metrics.bbox[1], metrics.bbox[2], metrics.bbox[3]],
    intersectedEntities: entities,
    aoiAreaHectares,
    aoiAreaSqKm,
    aoiPerimeterKm: metrics.perimeterKm,

    categoryCount: sortedCategories.length,
    polygonCount: vectorPolygons.length,
    validAreaHectares,
    validAreaSqKm,
    noDataAreaHectares,
    noDataAreaSqKm,
    validCoveragePct,
    dominantCategory: sortedCategories[0] ?? null,
    overlap,
    topologyQc: topologyQcSummary,

    cartographicSource:
      dataset.arcgisMeta?.provider ??
      `INEGI — Carta de Uso del Suelo y Vegetación (${dataset.accessMethod ?? 'vectorial'})`,
    seriesOrVersionLabel: seriesMeta.label,
    referenceYearOrDate: effectiveRefYear,
    scaleOrResolution: seriesMeta.scale,
    crsLabel: dataset.crsDetected || 'EPSG:4326 (WGS 84)',
    classificationModeLabel:
      categoryViewMode === 'original'
        ? 'Categorías originales oficiales de INEGI'
        : 'Agrupación ecológica generalizada (tabla de homologación INEGI)',
    hasDocumentedEcologicalGrouping: true,
    hasThematicCodes: codeAvailability.hasAnyCode,
    thematicCodeNote: codeAvailability.metadataNote,

    categories: sortedCategories,
    vectorPolygons,
    methodology,
    references,
  };
}

/**
 * Extensible adapter for raster-based modules (ESA WorldCover, Esri Sentinel-2,
 * Dynamic World, Territorial Statistics) so the same PDF report engine can
 * produce AOI reports from Module 9 or future module panels.
 */
export function buildRasterStatsAoiReportSnapshot(params: {
  studyArea: StudyAreaState;
  stats: IndividualTerritorialStats;
  rasterSnapshot?: RasterSnapshot;
}): AoiReportSnapshot | null {
  const { studyArea, stats, rasterSnapshot } = params;
  if (!studyArea.feature || !stats || stats.categories.length === 0) {
    return null;
  }

  const frozenAoiFeature: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    geometry: deepCloneGeometry(studyArea.feature.geometry),
    properties: { ...(studyArea.feature.properties ?? {}) },
  };
  const metrics = studyArea.metrics ?? computeStudyAreaMetrics(frozenAoiFeature);
  const aoiAreaHectares =
    stats.totalAoiAreaHa > 0 ? stats.totalAoiAreaHa : metrics.areaHectares;
  const aoiAreaSqKm = aoiAreaHectares / 100;

  const inferredProductId =
    rasterSnapshot?.productId ??
    (stats.productLabel.toLowerCase().includes('worldcover')
      ? 'esa-worldcover'
      : stats.productLabel.toLowerCase().includes('dynamic')
        ? 'dynamic-world'
        : 'esri-s2');

  const moduleId: AoiReportModuleId =
    inferredProductId === 'esa-worldcover'
      ? 'esa-worldcover'
      : inferredProductId === 'dynamic-world'
        ? 'dynamic-world'
        : 'territorial-stats';

  const entities = identifyIntersectingMexicanEntities(frozenAoiFeature).map(
    (e) => e.nombre
  );

  const sortedCategories: AoiReportCategoryRow[] = [...stats.categories]
    .sort((a, b) => b.areaHectares - a.areaHectares)
    .map((c, idx) => ({
      rank: idx + 1,
      key: String(c.code),
      code: String(c.code),
      name: c.nameEs,
      formation: null,
      condition: 'Cobertura ráster',
      successionPhase: 'No aplica',
      generalizedGroupId: null,
      color: c.color,
      polygonCount: null,
      areaHectares: c.areaHectares,
      areaSqKm: c.areaSqKm,
      pctOfAoi: c.pctOfTotalAoi,
      pctOfValid: c.pctOfValidArea,
    }));

  const sumHa = sortedCategories.reduce((s, r) => s + r.areaHectares, 0);
  const overlap = computeOverlapDiagnostics(sumHa, aoiAreaHectares);

  const consultedAt = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(stats.computedAt || Date.now()));

  return {
    snapshotId: `rep-raster-${inferredProductId}-${Date.now()}`,
    capturedAtIso: new Date().toISOString(),
    moduleId,
    moduleLabel: stats.productLabel,
    datasetFilenameTag: sanitizeFilenameSegment(
      `${inferredProductId}_${stats.dateLabel}`,
      'CoberturaTerrestre'
    ),

    studyAreaName: studyArea.name || 'Área de estudio sin nombre',
    studyAreaFeature: frozenAoiFeature,
    centroidLatLng: [metrics.centroid[0], metrics.centroid[1]],
    bbox: [metrics.bbox[0], metrics.bbox[1], metrics.bbox[2], metrics.bbox[3]],
    intersectedEntities: entities,
    aoiAreaHectares,
    aoiAreaSqKm,
    aoiPerimeterKm: metrics.perimeterKm,

    categoryCount: sortedCategories.length,
    polygonCount: null,
    validAreaHectares: stats.validAreaHa,
    validAreaSqKm: stats.validAreaHa / 100,
    noDataAreaHectares: stats.nodataAreaHa,
    noDataAreaSqKm: stats.nodataAreaHa / 100,
    validCoveragePct:
      aoiAreaHectares > 0 ? (stats.validAreaHa / aoiAreaHectares) * 100 : 0,
    dominantCategory: sortedCategories[0] ?? null,
    overlap,

    cartographicSource: stats.productLabel,
    seriesOrVersionLabel: stats.sourceLabel,
    referenceYearOrDate: stats.dateLabel,
    scaleOrResolution: rasterSnapshot?.resolutionLabel ?? '10 m',
    crsLabel: 'EPSG:4326 (WGS 84)',
    classificationModeLabel: 'Códigos categóricos originales del producto ráster',
    hasDocumentedEcologicalGrouping: false,
    hasThematicCodes: evaluateThematicCodeAvailability(
      sortedCategories.map((c) => c.code),
      { isRaster: true }
    ).hasAnyCode,
    thematicCodeNote: null,

    categories: sortedCategories,
    vectorPolygons: [],
    rasterSnapshot,
    methodology: {
      dataNature: 'raster-zonal',
      geometryRetrievalMethod: `Lectura de píxeles categóricos originales del producto ${stats.productLabel} (${stats.dateLabel}) restringida al área de estudio.`,
      aoiValidationSummary: studyArea.validation
        ? `${
            studyArea.validation.isValid ? 'Geometría válida' : 'Revisar topología'
          } (${metrics.geometryType}, ${metrics.ringCount} anillo(s), ${
            metrics.vertexCount
          } vértices).`
        : 'Polígono AOI WGS84 validado.',
      spatialOperationSummary:
        'Conteo zonal por píxel dentro de la máscara exacta del AOI conservando valores categóricos enteros originales y excluyendo píxeles NoData de los porcentajes válidos.',
      areaCalculationMethod:
        'Área geodésica por fila latitudinal sobre el elipsoide WGS84 (ponderada por coseno de latitud), expresada en hectáreas y kilómetros cuadrados.',
      crsLabel: 'EPSG:4326 (WGS 84)',
      originalScaleOrResolution: rasterSnapshot?.resolutionLabel ?? '10 m',
      scaleLimitationsNote:
        'Las estadísticas derivan de clasificación ráster a su resolución espacial nativa y están sujetas a la exactitud temática documentada por el proveedor del producto.',
      isInegi1to250k: false,
    },
    references: [
      {
        institution: stats.productLabel,
        datasetName: stats.sourceLabel,
        seriesOrVersion: stats.dateLabel,
        referenceDate: stats.dateLabel,
        accessUrl:
          inferredProductId === 'esa-worldcover'
            ? 'https://esa-worldcover.org/en/data-access'
            : inferredProductId === 'dynamic-world'
              ? 'https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1'
              : 'https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer',
        consultedAt,
        attribution: rasterSnapshot?.attribution ?? stats.productLabel,
      },
    ],
  };
}

const NATURAL_VEG_GROUPS = new Set([
  'bosques-templados',
  'bosque-mesofilo',
  'selvas-humedas',
  'selvas-subhumedas',
  'matorrales-xerofilos',
  'pastizales-naturales',
  'vegetacion-hidrofila-halofila',
]);

/**
 * Deterministic, rule-based scientific interpretation of territorial composition.
 * - Zero external AI / zero LLM calls.
 * - Computes ecological groupings ONLY when a documented taxonomy exists.
 * - Never equates cartographic class richness with species biodiversity.
 * - Never infers conservation status, degradation, or temporal change from a single series.
 */
export function generateDeterministicInterpretation(
  snapshot: AoiReportSnapshot
): AoiReportInterpretation {
  const { categories, aoiAreaHectares, noDataAreaHectares, dominantCategory } =
    snapshot;

  const paragraphs: string[] = [];
  const summaryBullets: Array<{ label: string; value: string }> = [];

  const isRasterSource = snapshot.methodology.dataNature === 'raster-zonal';
  const showCodes = snapshot.hasThematicCodes;

  if (dominantCategory) {
    const topThree = categories.slice(0, 3);
    const topThreeHa = topThree.reduce((s, c) => s + c.areaHectares, 0);
    const topThreePct =
      aoiAreaHectares > 0 ? (topThreeHa / aoiAreaHectares) * 100 : 0;

    const topThreeText = topThree
      .map(
        (c) =>
          `${formatCategoryLabelWithCode(c.name, c.code, showCodes, 'suffix', {
            isRaster: isRasterSource,
          })} (${formatReportNumber(
            c.areaHectares,
            2
          )} ha; ${formatReportNumber(c.pctOfAoi, 2)} %)`
      )
      .join('; ');

    const dominantLabel = formatCategoryLabelWithCode(
      dominantCategory.name,
      dominantCategory.code,
      showCodes,
      'suffix',
      { isRaster: isRasterSource }
    );

    paragraphs.push(
      `En el área de interés «${snapshot.studyAreaName}» (${formatReportNumber(
        aoiAreaHectares,
        2
      )} ha; ${formatReportNumber(
        snapshot.aoiAreaSqKm,
        2
      )} km²), la categoría cartográfica dominante corresponde a ${dominantLabel}, con ${formatReportNumber(
        dominantCategory.areaHectares,
        2
      )} ha (${formatReportNumber(
        dominantCategory.pctOfAoi,
        2
      )} % del AOI). Las tres categorías con mayor superficie —${topThreeText}— concentran conjuntamente ${formatReportNumber(
        topThreeHa,
        2
      )} ha, equivalentes al ${formatReportNumber(
        topThreePct,
        2
      )} % de la superficie total del área de estudio.`
    );

    summaryBullets.push({
      label: 'Categoría dominante',
      value: `${dominantLabel} — ${formatReportNumber(
        dominantCategory.areaHectares,
        2
      )} ha (${formatReportNumber(dominantCategory.pctOfAoi, 2)} %)`,
    });

    summaryBullets.push({
      label: 'Tres categorías principales',
      value: `${formatReportNumber(topThreeHa, 2)} ha (${formatReportNumber(
        topThreePct,
        2
      )} % del AOI)`,
    });
  }

  // Documented ecological groupings (computed ONLY when documented INEGI taxonomy exists)
  if (snapshot.hasDocumentedEcologicalGrouping) {
    let naturalPrimaryHa = 0;
    let secondaryVegHa = 0;
    let agricultureHa = 0;
    let naturalGrasslandHa = 0;
    let inducedCultivatedGrasslandHa = 0;
    let urbanHa = 0;

    const secPhases = new Map<string, number>();

    for (const row of categories) {
      const gid = row.generalizedGroupId;
      if (row.condition === 'Secundaria') {
        secondaryVegHa += row.areaHectares;
        if (row.successionPhase && row.successionPhase !== 'No aplica') {
          secPhases.set(
            row.successionPhase,
            (secPhases.get(row.successionPhase) ?? 0) + row.areaHectares
          );
        }
      } else if (gid && NATURAL_VEG_GROUPS.has(gid)) {
        naturalPrimaryHa += row.areaHectares;
      }

      if (gid === 'agricultura') {
        agricultureHa += row.areaHectares;
      } else if (gid === 'pastizales-naturales') {
        naturalGrasslandHa += row.areaHectares;
      } else if (gid === 'pastizal-inducido-cultivado') {
        inducedCultivatedGrasslandHa += row.areaHectares;
      } else if (gid === 'zonas-urbanas') {
        urbanHa += row.areaHectares;
      }
    }

    const totalNaturalVegHa = naturalPrimaryHa + secondaryVegHa;
    const totalGrasslandHa = naturalGrasslandHa + inducedCultivatedGrasslandHa;
    const pct = (ha: number) =>
      aoiAreaHectares > 0 ? (ha / aoiAreaHectares) * 100 : 0;

    const secPhaseDetail =
      secPhases.size > 0
        ? ` (${Array.from(secPhases.entries())
            .sort((a, b) => b[1] - a[1])
            .map(
              ([ph, ha]) =>
                `${ph}: ${formatReportNumber(ha, 2)} ha / ${formatReportNumber(
                  pct(ha),
                  2
                )} %`
            )
            .join('; ')})`
        : '';

    paragraphs.push(
      `De acuerdo con la clasificación taxonómica documentada de INEGI (${snapshot.seriesOrVersionLabel}, ${snapshot.referenceYearOrDate}), las coberturas de vegetación natural (primaria y secundaria) suman ${formatReportNumber(
        totalNaturalVegHa,
        2
      )} ha (${formatReportNumber(
        pct(totalNaturalVegHa),
        2
      )} % del AOI), de las cuales ${formatReportNumber(
        naturalPrimaryHa,
        2
      )} ha (${formatReportNumber(
        pct(naturalPrimaryHa),
        2
      )} %) corresponden a vegetación en condición primaria y ${formatReportNumber(
        secondaryVegHa,
        2
      )} ha (${formatReportNumber(
        pct(secondaryVegHa),
        2
      )} %) a vegetación secundaria${secPhaseDetail}.`
    );

    paragraphs.push(
      `Respecto a las coberturas productivas y antrópicas documentadas, las superficies agrícolas ocupan ${formatReportNumber(
        agricultureHa,
        2
      )} ha (${formatReportNumber(
        pct(agricultureHa),
        2
      )} %), los pastizales abarcan ${formatReportNumber(
        totalGrasslandHa,
        2
      )} ha (${formatReportNumber(
        pct(totalGrasslandHa),
        2
      )} %; integrados por ${formatReportNumber(
        naturalGrasslandHa,
        2
      )} ha de pastizal natural y ${formatReportNumber(
        inducedCultivatedGrasslandHa,
        2
      )} ha de pastizal inducido o cultivado) y las superficies urbanizadas o asentamientos humanos representan ${formatReportNumber(
        urbanHa,
        2
      )} ha (${formatReportNumber(pct(urbanHa), 2)} %).`
    );

    summaryBullets.push(
      {
        label: 'Vegetación natural total (primaria + secundaria)',
        value: `${formatReportNumber(totalNaturalVegHa, 2)} ha (${formatReportNumber(
          pct(totalNaturalVegHa),
          2
        )} %)`,
      },
      {
        label: 'Vegetación secundaria',
        value: `${formatReportNumber(secondaryVegHa, 2)} ha (${formatReportNumber(
          pct(secondaryVegHa),
          2
        )} %)`,
      },
      {
        label: 'Superficies agrícolas',
        value: `${formatReportNumber(agricultureHa, 2)} ha (${formatReportNumber(
          pct(agricultureHa),
          2
        )} %)`,
      },
      {
        label: 'Pastizales (naturales + inducidos/cultivados)',
        value: `${formatReportNumber(totalGrasslandHa, 2)} ha (${formatReportNumber(
          pct(totalGrasslandHa),
          2
        )} %)`,
      },
      {
        label: 'Superficies urbanizadas',
        value: `${formatReportNumber(urbanHa, 2)} ha (${formatReportNumber(
          pct(urbanHa),
          2
        )} %)`,
      }
    );
  } else {
    paragraphs.push(
      `Las agrupaciones ecológicas agregadas (vegetación natural, secundaria, agricultura, pastizales y zonas urbanas) solo se calculan cuando existe una tabla de clasificación ecológica documentada para el producto analizado.`
    );
  }

  // Cartographic class richness & NoData coverage
  const noDataPct =
    aoiAreaHectares > 0 ? (noDataAreaHectares / aoiAreaHectares) * 100 : 0;

  paragraphs.push(
    `En el área analizada se identificaron ${formatReportInteger(
      snapshot.categoryCount
    )} categorías cartográficas distintas${
      snapshot.polygonCount !== null
        ? ` distribuidas en ${formatReportInteger(snapshot.polygonCount)} polígonos recortados`
        : ''
    }. La superficie sin información dentro del AOI asciende a ${formatReportNumber(
      noDataAreaHectares,
      2
    )} ha (${formatReportNumber(
      noDataPct,
      2
    )} %), con una cobertura cartográfica válida de ${formatReportNumber(
      snapshot.validCoveragePct,
      2
    )} %.${snapshot.overlap.note ? ` ${snapshot.overlap.note}` : ''}`
  );

  summaryBullets.push(
    {
      label: 'Diversidad de categorías cartográficas',
      value: `${formatReportInteger(
        snapshot.categoryCount
      )} clases (riqueza de leyenda; no equivale a biodiversidad de especies)`,
    },
    {
      label: 'Superficie sin información',
      value: `${formatReportNumber(noDataAreaHectares, 2)} ha (${formatReportNumber(
        noDataPct,
        2
      )} %)`,
    }
  );

  const scientificCaveats = [
    'La diversidad de categorías cartográficas refleja únicamente el número de clases presentes en la leyenda oficial para el área analizada y no debe interpretarse como una medida de biodiversidad de especies ni de riqueza florística.',
    'A partir de una sola serie cartográfica o fecha de referencia no es científicamente válido inferir estados de conservación, procesos de degradación ni tendencias de cambio temporal sin evidencia multitemporal o verificación de campo adicional.',
  ];

  return {
    paragraphs,
    summaryBullets,
    scientificCaveats,
  };
}

/**
 * Utility to verify whether a given AOI geometry is valid for reporting.
 */
export function hasValidAoiGeometry(
  feature: Feature<Polygon | MultiPolygon> | null
): boolean {
  if (!feature?.geometry) return false;
  try {
    const area = turf.area(feature);
    return Number.isFinite(area) && area > 0;
  } catch {
    return false;
  }
}
