import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';

export type InegiSeriesId = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

export type InegiCondition =
  | 'Primaria'
  | 'Secundaria'
  | 'Uso antrópico'
  | 'Cuerpo de agua'
  | 'Sin vegetación aparente'
  | 'No especificada';

export type InegiSuccessionPhase =
  | 'Arbórea (VSa)'
  | 'Arbustiva (VSs)'
  | 'Herbácea (VSh)'
  | 'Secundaria sin especificar (VS)'
  | 'No aplica';

export type InegiGeneralizedGroupId =
  | 'bosques-templados'
  | 'bosque-mesofilo'
  | 'selvas-humedas'
  | 'selvas-subhumedas'
  | 'matorrales-xerofilos'
  | 'pastizales-naturales'
  | 'vegetacion-hidrofila-halofila'
  | 'agricultura'
  | 'pastizal-inducido-cultivado'
  | 'plantacion-forestal'
  | 'zonas-urbanas'
  | 'cuerpos-agua'
  | 'otras-coberturas';

export interface InegiSeriesMeta {
  id: InegiSeriesId;
  shortCode: string; // e.g. 'S1'..'S7'
  label: string;
  referenceYear: string;
  surveyPeriod: string;
  wmsLayerName: string; // Verified on gaia.inegi.org.mx/NLB/tunnel/wms/wms61
  scale: '1:250 000';
  crsOfficial: string;
  methodologyNotes: string;
}

export interface MexicanEntityMeta {
  clave: string; // '01'..'32'
  slug: string;
  name: string;
  region: string;
  bbox: [number, number, number, number]; // [west, south, east, north]
}

export interface InegiGeneralizedGroupDef {
  id: InegiGeneralizedGroupId;
  nameEs: string;
  color: string;
  description: string;
}

export interface HomologationRule {
  id: string;
  originalCode: string; // e.g., 'BP', 'VSa/BP', 'SBC', 'TA'
  originalName: string; // Original INEGI type name preserved verbatim
  generalizedGroupId: InegiGeneralizedGroupId;
  seriesEquivalenceNote: string; // Documented temporal equivalence across Series I–VII
  isCustom?: boolean;
}

export interface InegiVectorFeatureProps {
  __id: string;
  originalName: string; // Exact INEGI vegetation / land use name
  originalCode: string; // Exact CLAVE / CVE_UNION
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
  seriesId: InegiSeriesId;
  referenceYear: string;
  sourceLabel: string;
  areaHectares: number;
  areaSqKm: number;
  rawAttributes: Record<string, unknown>;
}

export type InegiVectorFeature = Feature<
  Polygon | MultiPolygon,
  InegiVectorFeatureProps
>;

export interface InegiCategorySummary {
  key: string; // unique original category key (name + code) or generalizedGroupId
  code: string;
  name: string;
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
  color: string;
  polygonCount: number;
  areaHectares: number;
  areaSqKm: number;
  percentage: number;
}

export type InegiSeriesAdapterKey =
  | 's1-infoteca'
  | 's2-infoteca-veg'
  | 's2-infoteca-agro'
  | 's3-infoteca-veg'
  | 's3-infoteca-agro'
  | 's4-infoteca-veg'
  | 's4-infoteca-agro'
  | 's5-infoteca-veg'
  | 's5-infoteca-agro'
  | 's6-siatsa'
  | 's7-siatsa'
  | 's7-inegi-fs'
  | 'generic';

export type InegiAgroIntegrationMode =
  | 'none'
  | 'replace-placeholders'
  | 'complement-holes';

export type InegiRestErrorCategory =
  | 'service-unavailable'
  | 'cors-restriction'
  | 'query-error'
  | 'unsupported-format'
  | 'incomplete-retrieval'
  | 'no-polygons'
  | 'source-not-configured';

export interface InegiVectorErrorInfo {
  category: InegiRestErrorCategory;
  categoryLabel: string;
  message: string;
  attemptedSources?: string[];
}

export interface InegiArcGisVectorSource {
  id: string;
  seriesId: InegiSeriesId;
  name: string;
  provider: string;
  url: string;
  role: 'primary' | 'fallback';
  coverageNote: string;
  tlsNote?: string;
  adapterKey?: InegiSeriesAdapterKey;
  metadataReferenceYear?: string;
  complementaryAgroUrl?: string;
  complementaryAgroName?: string;
  complementaryAgroAdapterKey?: InegiSeriesAdapterKey;
  agroIntegrationMode?: InegiAgroIntegrationMode;
  corsMode?: 'cors' | 'jsonp-fallback';
}

export interface InegiArcGisQueryMeta {
  serviceUrl: string;
  serviceName: string;
  provider: string;
  responseFormat: 'geojson' | 'esri-json';
  geometryQueryType: 'esriGeometryPolygon' | 'esriGeometryEnvelope';
  pagesFetched: number;
  usedObjectIdPaging: boolean;
  exceededLimitHandled: boolean;
  truncatedAtSafetyCap: boolean;
  fieldsReturned: string[];
  returnedSpatialReference?: string;
  clientReprojected?: boolean;
  transportMode?: 'fetch-geojson' | 'fetch-esri-json' | 'jsonp-esri-json';
  expectedRecordCount?: number | null;
  retrievedRecordCount?: number;
  agroLayerIntegrated?: boolean;
  agroLayerUrl?: string;
  agroLayerStatus?: string;
  overlapResolutionNote?: string;
}

export type InegiExternalVectorFormat = 'fgb' | 'geojson' | 'zip';

export type InegiEntitySelectionMode = 'auto' | 'all-intersected' | 'manual';

export type ExternalProbeCheckStatus = 'pass' | 'warn' | 'fail' | 'info';

export interface ExternalProbeCheckItem {
  id:
    | 'existence'
    | 'http-status'
    | 'cors'
    | 'http-range'
    | 'format'
    | 'spatial-index'
    | 'crs'
    | 'series-match';
  label: string;
  status: ExternalProbeCheckStatus;
  detail: string;
}

export interface ExternalUrlProbeResult {
  url: string;
  label?: string;
  ok: boolean;
  checkedAt: string;
  httpStatus: number | null;
  contentLengthBytes: number | null;
  etag: string | null;
  lastModified: string | null;
  corsCompatible: boolean;
  rangeSupported: boolean;
  detectedFormat: InegiExternalVectorFormat | 'html' | 'unknown';
  spatialIndexAvailable: boolean | null;
  crsDetected: string | null;
  seriesMatch: 'match' | 'mismatch' | 'unverified';
  featuresCountHint: number | null;
  summary: string;
  checks: ExternalProbeCheckItem[];
}

export interface InegiExternalLoadMeta {
  urls: string[];
  entityClaves: string[];
  entityNames: string[];
  format: InegiExternalVectorFormat;
  usedRangeQuery: boolean;
  spatialIndexDetected: boolean | null;
  fromCache: boolean;
  cachedCount: number;
  networkCount: number;
  duplicatesRemoved: number;
  overlapAreaResolvedHa: number;
  overlapResolutionNote?: string;
  missingEntityNames?: string[];
  referenceDate?: string;
  originalSource?: string;
  scale?: string;
  usageTerms?: string;
}

export type TopologyIssueKind =
  | 'empty-geometry'
  | 'degenerate-ring'
  | 'unclosed-ring'
  | 'duplicate-vertices'
  | 'invalid-winding'
  | 'self-intersection'
  | 'duplicate-polygon'
  | 'outside-aoi'
  | 'clip-component-recovery';

export interface TopologyRepairRecord {
  featureIndex: number;
  featureId: string;
  categoryName: string;
  issues: TopologyIssueKind[];
  repaired: boolean;
  actionTaken: string;
}

export interface TopologyDiagnosticLayersState {
  enabled: boolean;
  showValidPolygons: boolean;
  showOverlaps: boolean;
  showUncoveredGaps: boolean;
  showInvalidGeometries: boolean;
  showOriginalBoundaries: boolean;
  showProcessedBoundaries: boolean;
}

export const DEFAULT_TOPOLOGY_DIAGNOSTICS_STATE: TopologyDiagnosticLayersState = {
  enabled: false,
  showValidPolygons: false,
  showOverlaps: true,
  showUncoveredGaps: true,
  showInvalidGeometries: true,
  showOriginalBoundaries: false,
  showProcessedBoundaries: false,
};

export interface TopologyQualityDiagnosticsGeoJson {
  validPolygons: FeatureCollection<Polygon | MultiPolygon>;
  overlaps: FeatureCollection<Polygon | MultiPolygon>;
  uncoveredGaps: FeatureCollection<Polygon | MultiPolygon>;
  invalidGeometries: FeatureCollection<Polygon | MultiPolygon>;
  originalBoundaries: FeatureCollection<Polygon | MultiPolygon>;
  processedBoundaries: FeatureCollection<Polygon | MultiPolygon>;
}

export interface TopologyQualityReport {
  /** Superficie total geodésica del AOI (ha) */
  aoiAreaHectares: number;
  /** Suma de superficies individuales de todos los polígonos analizados (ha) */
  sumPolygonAreaHectares: number;
  /** Superficie de la unión geométrica sin doble conteo dentro del AOI (ha) */
  unionCoverageAreaHectares: number;
  /** Superficie real sin cobertura dentro del AOI (AOI \ Unión, ha) */
  uncoveredAreaHectares: number;
  /** Superficie física del territorio afectada por superposiciones entre polígonos (ha) */
  physicalOverlapAreaHectares: number;
  /** Exceso de superficie contabilizada por superposición múltiple (Suma - Unión, ha) */
  multiplicityExcessAreaHectares: number;
  /** Porcentaje del AOI efectivamente cubierto (Unión / AOI * 100) */
  effectiveCoveragePct: number;
  /** Número de geometrías inválidas detectadas antes de reparación */
  invalidGeometryCount: number;
  /** Número de geometrías reparadas sin buffers arbitrarios */
  repairedGeometryCount: number;
  /** Número de geometrías descartadas por ser vacías o irreparables */
  discardedInvalidCount: number;
  /** Número de polígonos duplicados exactos detectados/eliminados */
  duplicatePolygonCount: number;
  /** Número de polígonos descartados por encontrarse fuera del AOI */
  outsideAoiCount: number;
  /** Superficie de conflicto no resuelto en integración de capas (ej. Vegetación + Agroecosistemas) */
  unresolvedConflictAreaHectares: number;
  /** Verdadero si existen superposiciones que impiden una partición exclusiva al 100% */
  hasNonExclusivePartition: boolean;
  /** Advertencia técnica cuando existen superposiciones, huecos o conflictos */
  warningNote: string | null;
  /** Registro detallado de todas las anomalías y reparaciones realizadas */
  repairLog: TopologyRepairRecord[];
  /** Capas vectoriales de diagnóstico opcional («Control de calidad topológica») */
  diagnostics: TopologyQualityDiagnosticsGeoJson;
  computedAt: string;
}

export interface InegiVectorDataset {
  id: string;
  label: string;
  seriesId: InegiSeriesId;
  referenceYear: string;
  scopeLabel: string; // e.g. Entidad federativa, Región o Archivo importado
  accessMethod:
    | 'arcgis-rest'
    | 'external-fgb'
    | 'external-geojson'
    | 'external-shapefile'
    | 'local-geojson'
    | 'local-shapefile';
  sourceUrlOrFile: string;
  crsDetected: string;
  wasReprojected: boolean;
  totalSourceFeatures: number;
  features: InegiVectorFeature[];
  clippedToStudyArea: boolean;
  studyAreaName: string | null;
  loadedAt: string;
  arcgisMeta?: InegiArcGisQueryMeta;
  externalMeta?: InegiExternalLoadMeta;
  coverageNote?: string;
  /** Original pre-clip geometries preserved strictly for topological comparison & audit */
  originalFeaturesBeforeClip?: InegiVectorFeature[];
  /** Full geometric and topological quality control report for the active AOI */
  topologyQc?: TopologyQualityReport;
}

export interface InegiExternalCatalogEntry {
  seriesId: InegiSeriesId;
  entityClave?: string; // '01'..'32' o '00' para continuo nacional
  entityName?: string;
  regionName?: string;
  label: string;
  format: InegiExternalVectorFormat;
  url: string;
  crs?: string;
  referenceDate?: string;
  originalSource?: string;
  scale?: string;
  usageTerms?: string;
}

export interface InegiAnalysisStats {
  mode: 'original' | 'generalized';
  datasetLabel: string;
  seriesId: InegiSeriesId;
  referenceYear: string;
  clippedToStudyArea: boolean;
  studyAreaName: string | null;
  totalPolygons: number;
  totalAreaHectares: number;
  totalAreaSqKm: number;
  studyAreaTotalHectares: number | null;
  coverageOfStudyAreaPct: number | null;
  categories: InegiCategorySummary[];
  /** True when at least one category has an official thematic key attribute */
  hasThematicCodes: boolean;
  /** Official metadata note when vector source provides no thematic keys */
  thematicCodeNote: string | null;
  /** Optional topological quality summary synced from the active dataset */
  topologyQc?: TopologyQualityReport | null;
  computedAt: string;
}
