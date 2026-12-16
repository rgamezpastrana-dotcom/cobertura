export type DynamicWorldArchitectureMode = 'import' | 'backend';

export type DynamicWorldTemporalMode =
  | 'monthly'
  | 'annual'
  | 'seasonal'
  | 'custom-range'
  | 'comparison'
  | 'animation';

export type DynamicWorldSeasonId =
  | 'spring'
  | 'summer'
  | 'autumn'
  | 'winter'
  | 'dry-mx'
  | 'wet-mx';

export type DynamicWorldCompositeMethod = 'label-mode' | 'max-mean-prob';

export type DynamicWorldDisplayLayer =
  | 'classification'
  | 'confidence'
  | 'valid_obs';

export interface DynamicWorldClassDef {
  code: number; // 0..8
  bandName:
    | 'water'
    | 'trees'
    | 'grass'
    | 'flooded_vegetation'
    | 'crops'
    | 'shrub_and_scrub'
    | 'built'
    | 'bare'
    | 'snow_and_ice';
  nameEs: string;
  nameEn: string;
  color: string;
  rgb: [number, number, number];
}

export interface DynamicWorldTemporalQuery {
  mode: DynamicWorldTemporalMode;
  year: number;
  month: number; // 1..12
  season: DynamicWorldSeasonId;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  comparePeriodA: { label: string; startDate: string; endDate: string };
  comparePeriodB: { label: string; startDate: string; endDate: string };
  compositeMethod: DynamicWorldCompositeMethod;
  minProbability: number; // 0..0.95
  minValidObs: number; // 1..50
}

export interface DynamicWorldAvailabilityResult {
  source: 'backend' | 'local-frames';
  periodLabel: string;
  startDate: string;
  endDate: string;
  imageCount: number | null;
  firstImageDate: string | null;
  lastImageDate: string | null;
  note: string;
  checkedAt: string;
}

/**
 * In-memory categorical + probability + observation buffer loaded from a real
 * GEE-exported GeoTIFF (local or remote public HTTPS URL).
 * Original NoData pixels are strictly preserved as NODATA_CLASS (255).
 */
export interface DynamicWorldRasterFrame {
  id: string;
  label: string; // e.g., '2024-07', '2024 Anual', 'Verano 2024'
  periodStart: string | null;
  periodEnd: string | null;
  sourceOrigin: 'local-file' | 'public-url' | 'gee-backend';
  sourceReference: string;
  bandLayout:
    | 'label-only'
    | 'label-confidence-obs'
    | 'nine-probs'
    | 'nine-probs-confidence-obs';
  width: number;
  height: number;
  nativeWidth: number;
  nativeHeight: number;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  /** Raw class code 0..8, or 255 for original NoData / outside AOI */
  labelData: Uint8Array;
  /** Model confidence 0..1 (NaN if band not present or NoData) */
  confidenceData: Float32Array | null;
  /** Valid observation count per pixel (0 if NoData; null if band not present) */
  validObsData: Uint16Array | null;
  /** Optional 9 probability bands (length 9, each Float32Array width*height) */
  probBands: Float32Array[] | null;
  /** True ellipsoidal/geodesic area (m²) per pixel row (length = height) */
  rowPixelAreaM2: Float64Array;
  clippedToStudyArea: boolean;
  sceneCountMetadata: number | null;
  loadedAt: string;
}

export interface DynamicWorldClassStat {
  code: number;
  bandName: string;
  nameEs: string;
  nameEn: string;
  color: string;
  pixelCount: number;
  areaHectares: number;
  areaSqKm: number;
  percentage: number;
  meanConfidence: number | null;
}

export interface DynamicWorldFrameStats {
  frameId: string;
  frameLabel: string;
  sourceReference: string;
  compositeMethodNote: string;
  minProbabilityApplied: number;
  minValidObsApplied: number;
  totalValidPixels: number;
  maskedByQualityPixels: number;
  originalNodataPixels: number;
  totalValidAreaHa: number;
  totalValidAreaSqKm: number;
  meanConfidenceOverall: number | null;
  meanValidObsOverall: number | null;
  maxValidObs: number | null;
  clippedToStudyArea: boolean;
  classes: DynamicWorldClassStat[];
  computedAt: string;
}

export interface DynamicWorldCsvStatsRecord {
  id: string;
  label: string;
  sourceReference: string;
  periodStart: string | null;
  periodEnd: string | null;
  sceneCount: number | null;
  totalAreaHa: number;
  totalAreaSqKm: number;
  classes: DynamicWorldClassStat[];
  loadedAt: string;
}

export interface DynamicWorldComparisonRow {
  code: number;
  nameEs: string;
  color: string;
  areaAHa: number;
  areaBHa: number;
  deltaHa: number;
  deltaSqKm: number;
  pctA: number;
  pctB: number;
  deltaPctPoints: number;
}

export interface DynamicWorldTransitionCell {
  fromCode: number;
  toCode: number;
  areaHa: number;
  percentage: number;
}

export interface DynamicWorldComparisonResult {
  labelA: string;
  labelB: string;
  totalAreaAHa: number;
  totalAreaBHa: number;
  rows: DynamicWorldComparisonRow[];
  topTransitions: DynamicWorldTransitionCell[]; // Computed when both are aligned rasters
  hasPixelTransitions: boolean;
}

export interface DynamicWorldRenderedOverlay {
  dataUrl: string;
  bounds: [[number, number], [number, number]]; // [[south, west], [north, east]]
  layerType: DynamicWorldDisplayLayer;
  key: string;
}

export interface DynamicWorldPointInspection {
  lat: number;
  lng: number;
  frameLabel: string;
  classCode: number | null; // null = NoData or masked
  classDef: DynamicWorldClassDef | null;
  maskedReason: string | null;
  confidence: number | null;
  validObs: number | null;
  probabilities: Array<{
    code: number;
    nameEs: string;
    color: string;
    probability: number;
  }> | null;
}
