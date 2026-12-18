import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { IndividualTerritorialStats, RasterSnapshot } from './analysis';

export type AoiReportPaperSize = 'a4' | 'letter' | 'a3';

export type AoiReportOrientation = 'portrait' | 'landscape';

export type AoiReportDpi = 150 | 300 | 600;

export type AoiReportChartSelection = 'donut' | 'bar' | 'both';

/**
 * Thematic main map rendering mode:
 * - 'white-background': Modalidad A — Mapa temático con fondo blanco puro
 * - 'boundaries-toponymy': Modalidad B (DEFAULT) — Mapa temático con límites geográficos (INEGI) y toponimia
 * - 'full-basemap': Modalidad C — Mapa temático con mapa base completo (OpenFreeMap / MapLibre sin clave API)
 */
export type AoiReportMapMode =
  | 'white-background'
  | 'boundaries-toponymy'
  | 'full-basemap';

export type AoiReportModuleId =
  | 'inegi-usyv'
  | 'esa-worldcover'
  | 'dynamic-world'
  | 'change-analysis'
  | 'landscape-ecology'
  | 'territorial-stats';

export interface AoiReportConfig {
  title: string;
  studyAreaName: string;
  author: string;
  institution: string;
  paperSize: AoiReportPaperSize;
  orientation: AoiReportOrientation;
  dpi: AoiReportDpi;
  chartSelection: AoiReportChartSelection;
  mapMode?: AoiReportMapMode;
  includeStateBoundaries?: boolean;
  includeMunicipalBoundaries?: boolean;
  municipalBoundaryColor?: string;
  municipalBoundaryWidthPt?: number;
  municipalBoundaryOpacity?: number;
  stateBoundaryColor?: string;
  stateBoundaryWidthPt?: number;
  stateBoundaryOpacity?: number;
  includeGeographicLabels: boolean;
  includeLocatorMap: boolean;
  includeMethodology: boolean;
  includeInterpretation: boolean;
}

export const DEFAULT_AOI_REPORT_CONFIG: AoiReportConfig = {
  title: 'Informe científico y cartográfico de vegetación y uso del suelo',
  studyAreaName: '',
  author: '',
  institution: '',
  paperSize: 'a4',
  orientation: 'portrait',
  dpi: 300,
  chartSelection: 'both',
  mapMode: 'boundaries-toponymy',
  includeStateBoundaries: true,
  includeMunicipalBoundaries: true,
  municipalBoundaryColor: '#8C969C',
  municipalBoundaryWidthPt: 0.6,
  municipalBoundaryOpacity: 1.0,
  stateBoundaryColor: '#475A60',
  stateBoundaryWidthPt: 1.2,
  stateBoundaryOpacity: 1.0,
  includeGeographicLabels: true,
  includeLocatorMap: true,
  includeMethodology: true,
  includeInterpretation: true,
};

export interface AoiReportCategoryRow {
  rank: number;
  key: string;
  code: string;
  name: string;
  formation: string | null; // FORM_VEG_INEGI when available, null otherwise
  condition: string;
  successionPhase: string;
  generalizedGroupId: string | null;
  color: string;
  polygonCount: number | null; // null for raster-only sources
  areaHectares: number;
  areaSqKm: number;
  /** Exact percentage relative to the total AOI area (never artificially rescaled) */
  pctOfAoi: number;
  /** Exact percentage relative to valid analyzed area */
  pctOfValid: number;
}

export interface AoiReportVectorPolygon {
  id: string;
  geometry: Polygon | MultiPolygon;
  color: string;
  code: string;
  name: string;
}

export interface AoiReportSourceReference {
  institution: string;
  datasetName: string;
  seriesOrVersion: string;
  referenceDate: string;
  accessUrl: string;
  consultedAt: string;
  attribution: string;
}

export interface AoiReportOverlapDiagnostics {
  hasOverlap: boolean;
  /** Positive excess area (ha) when sum of category areas exceeds union/AOI area beyond tolerance */
  excessAreaHectares: number;
  /** Physical ground area affected by geometric overlap between polygons (ha) */
  physicalOverlapAreaHectares?: number;
  /** Sum of category percentages relative to total AOI area */
  sumCategoryPctOfAoi: number;
  note: string | null;
}

export interface AoiReportTopologyQualitySummary {
  aoiAreaHectares: number;
  sumPolygonAreaHectares: number;
  unionCoverageAreaHectares: number;
  uncoveredAreaHectares: number;
  physicalOverlapAreaHectares: number;
  multiplicityExcessAreaHectares: number;
  effectiveCoveragePct: number;
  invalidGeometryCount: number;
  repairedGeometryCount: number;
  discardedInvalidCount: number;
  duplicatePolygonCount: number;
  outsideAoiCount: number;
  unresolvedConflictAreaHectares: number;
  hasNonExclusivePartition: boolean;
  warningNote: string | null;
}

export interface AoiReportMethodologicalMeta {
  dataNature: 'vector-intersection' | 'raster-zonal';
  geometryRetrievalMethod: string;
  aoiValidationSummary: string;
  spatialOperationSummary: string;
  areaCalculationMethod: string;
  crsLabel: string;
  originalScaleOrResolution: string;
  scaleLimitationsNote: string;
  isInegi1to250k: boolean;
}

/**
 * Immutable frozen snapshot of an AOI analysis session.
 * Guarantees 100% consistency across the thematic map, charts, table,
 * interpretation, and bibliographic references even if the user edits
 * the live application state while the PDF is being built.
 */
export interface AoiReportSnapshot {
  snapshotId: string;
  capturedAtIso: string;
  moduleId: AoiReportModuleId;
  moduleLabel: string;
  /** Tag used for PDF filename, e.g. "INEGI_SerieVII" or "ESA_WorldCover_2021" */
  datasetFilenameTag: string;

  // AOI characterization
  studyAreaName: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  centroidLatLng: [number, number]; // [lat, lng]
  bbox: [number, number, number, number]; // [west, south, east, north]
  intersectedEntities: string[]; // Mexican states or administrative units if available
  aoiAreaHectares: number;
  aoiAreaSqKm: number;
  aoiPerimeterKm: number;

  // Quantitative summary
  categoryCount: number;
  polygonCount: number | null;
  validAreaHectares: number;
  validAreaSqKm: number;
  noDataAreaHectares: number;
  noDataAreaSqKm: number;
  validCoveragePct: number;
  dominantCategory: AoiReportCategoryRow | null;
  overlap: AoiReportOverlapDiagnostics;
  topologyQc?: AoiReportTopologyQualitySummary | null;

  // Source & series metadata
  cartographicSource: string;
  seriesOrVersionLabel: string;
  referenceYearOrDate: string;
  scaleOrResolution: string;
  crsLabel: string;
  classificationModeLabel: string;
  hasDocumentedEcologicalGrouping: boolean;
  /** True when the source provides official thematic keys (CLAVE) for at least one category */
  hasThematicCodes: boolean;
  /** Metadata note included when CLAVE column is omitted due to absence of official thematic keys */
  thematicCodeNote: string | null;

  // Ordered table rows (descending by area)
  categories: AoiReportCategoryRow[];

  // Spatial geometries/raster for map composition
  vectorPolygons: AoiReportVectorPolygon[];
  rasterSnapshot?: RasterSnapshot;

  // Methodology & references
  methodology: AoiReportMethodologicalMeta;
  references: AoiReportSourceReference[];
}

export interface AoiReportInterpretation {
  paragraphs: string[];
  summaryBullets: Array<{ label: string; value: string }>;
  scientificCaveats: string[];
}

export interface AoiReportMapAssets {
  mapMode: AoiReportMapMode;
  thematicMapDataUrl: string;
  thematicMapWidthPx: number;
  thematicMapHeightPx: number;
  effectiveDpi: number;
  renderFormat: 'pdf-vector' | 'high-dpi-canvas';
  basemapIncluded: boolean;
  basemapProviderName: string | null;
  basemapProviderUrl: string | null;
  labelsIncluded: boolean;
  basemapFallbackReason: string | null;
  basemapAttribution: string | null;
  scaleBarLabel: string;
  thematicRepresentativeScale: string;
  originalDataCrs: string;
  thematicMapCrs: string;
  nationalMapCrs: string;
  nationalScaleBarLabel: string;
  marcoGeoestadisticoSource: string;
  marcoGeoestadisticoUrl: string;
  intersectedEntityClaves: string[];
  intersectedEntityNames: string[];
  stateBoundariesIncluded: boolean;
  stateBoundariesDerivedFromMunicipalities: boolean;
  stateBoundaryCount: number;
  municipalBoundariesIncluded: boolean;
  municipalBoundaryCount: number;
  administrativeBoundaryWarning: string | null;
  localitiesIncluded: boolean;
  locatorMapDataUrl: string | null;
}

export interface AoiReportGenerationResult {
  pdfBlob: Blob;
  filename: string;
  pageCount: number;
  mapAssets: AoiReportMapAssets;
  interpretation: AoiReportInterpretation | null;
  generatedAtIso: string;
}

/** Optional adapter input for future raster modules (ESA WorldCover, Dynamic World, etc.) */
export interface TerritorialStatsSnapshotInput {
  moduleId: AoiReportModuleId;
  stats: IndividualTerritorialStats;
  rasterSnapshot?: RasterSnapshot;
}
