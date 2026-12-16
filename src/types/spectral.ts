export type SpectralIndexId =
  | 'NDVI'
  | 'EVI'
  | 'SAVI'
  | 'GNDVI'
  | 'NDMI'
  | 'NBR'
  | 'MNDWI'
  | 'dNBR';

export type SingleDateSpectralIndexId = Exclude<SpectralIndexId, 'dNBR'>;

export type SpectralBandName =
  | 'B2'
  | 'B3'
  | 'B4'
  | 'B8'
  | 'B8A'
  | 'B11'
  | 'B12';

export type SpectralSourceMode = 'stac-cog' | 'gee-backend' | 'local-geotiff';

export type SpectralTemporalMode =
  | 'monthly'
  | 'seasonal'
  | 'annual'
  | 'custom-range'
  | 'comparison';

export type SpectralSeasonId =
  | 'spring'
  | 'summer'
  | 'autumn'
  | 'winter'
  | 'dry-mx'
  | 'wet-mx';

export type SpectralCompositeReducer = 'median' | 'mean';

export type SpectralCloudMaskMethod = 'cloud-score-plus' | 'scl-l2a';

export interface SpectralBandRequirement {
  band: SpectralBandName;
  stacAssetKey: 'B02' | 'B03' | 'B04' | 'B08' | 'B8A' | 'B11' | 'B12';
  wavelengthNm: number;
  nativeResolutionM: 10 | 20;
}

export interface SpectralColorStop {
  position: number; // 0..1 normalized along [displayMin..displayMax]
  rgb: [number, number, number];
  hex: string;
}

export interface SpectralIndexDefinition {
  id: SpectralIndexId;
  nameEs: string;
  formula: string;
  requiredBands: SpectralBandRequirement[];
  /** Effective native spatial resolution respecting the coarsest band used */
  effectiveResolutionM: 10 | 20;
  requiresReflectanceConversion: boolean;
  resamplingDocumentation: string;
  physicalRangeMin: number;
  physicalRangeMax: number;
  displayMin: number;
  displayMax: number;
  paletteName: string;
  colorStops: SpectralColorStop[];
  /** Strictly physical/spectral description — never universal ecological quality ratings */
  physicalDescription: string;
  isMultiDateDifference?: boolean;
}

export interface SpectralQueryConfig {
  indexId: SpectralIndexId;
  temporalMode: SpectralTemporalMode;
  year: number;
  month: number; // 1..12
  season: SpectralSeasonId;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  prePeriod: { label: string; startDate: string; endDate: string };
  postPeriod: { label: string; startDate: string; endDate: string };
  compositeReducer: SpectralCompositeReducer;
  cloudScoreThreshold: number; // 0.50..0.90 for Cloud Score+ cs_cdf
  maxSceneCloudPct: number; // 5..80 for STAC scene pre-filter
}

export interface SpectralAvailabilityInfo {
  source: 'stac-cog' | 'gee-backend';
  periodLabel: string;
  startDate: string;
  endDate: string;
  sceneCount: number;
  minCloudPct: number | null;
  firstSceneDate: string | null;
  lastSceneDate: string | null;
  note: string;
  checkedAt: string;
}

export interface SpectralRasterLayer {
  id: string;
  label: string;
  indexId: SpectralIndexId;
  periodStart: string | null;
  periodEnd: string | null;
  dateLabel: string;
  sourceOrigin:
    | 'stac-s2-cog'
    | 'gee-backend'
    | 'local-index-geotiff'
    | 'local-multiband-geotiff'
    | 'computed-diff';
  collectionLabel: string;
  cloudMaskMethod: string;
  scenesUsedCount: number | null;
  /** Strictly 10 or 20 m matching the coarsest band used (never falsely elevated to 10 m) */
  effectiveResolutionM: 10 | 20;
  resamplingDocumented: string;
  reflectanceConverted: boolean;
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  /** Continuous Float32 values; NaN = NoData / cloud-masked / outside AOI */
  values: Float32Array;
  /** Optional surface reflectance bands [0..1] when available for multi-index inspection */
  reflectanceBands?: Partial<Record<SpectralBandName, Float32Array>>;
  clippedToStudyArea: boolean;
  loadedAt: string;
}

export interface SpectralHistogramBin {
  binStart: number;
  binEnd: number;
  binCenter: number;
  binLabel: string;
  pixelCount: number;
  areaHa: number;
  pctOfValid: number;
}

export interface SpectralAreaStats {
  layerId: string;
  indexId: SpectralIndexId;
  validPixelCount: number;
  validAreaHa: number;
  validAreaSqKm: number;
  nodataAreaHa: number;
  nodataPctOfAoi: number;
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
  p10: number;
  p90: number;
  histogram: SpectralHistogramBin[];
  computedAt: string;
}

export interface SpectralPointQuery {
  lat: number;
  lng: number;
  indexId: SpectralIndexId;
  value: number | null;
  effectiveResolutionM: 10 | 20;
  dateLabel: string;
  collectionLabel: string;
  bandReflectances: Partial<Record<SpectralBandName, number>> | null;
  queriedAt: string;
}

export interface SpectralZonalStatRow {
  categoryKey: string;
  categoryName: string;
  color: string;
  pixelCount: number;
  validAreaHa: number;
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
}

export interface SpectralZonalStatsResult {
  vegetationSourceLabel: string;
  indexId: SpectralIndexId;
  dateLabel: string;
  rows: SpectralZonalStatRow[];
  computedAt: string;
}

export interface SpectralTemporalProfilePoint {
  layerId: string;
  dateKey: string;
  label: string;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  validAreaHa: number;
}

export interface SpectralComparisonResult {
  preLayerId: string;
  postLayerId: string;
  preLabel: string;
  postLabel: string;
  sourceIndexId: SpectralIndexId;
  outputIndexId: SpectralIndexId;
  formulaUsed: string;
  diffLayer: SpectralRasterLayer;
  diffStats: SpectralAreaStats;
  meanPre: number;
  meanPost: number;
  meanDiff: number;
}

export interface SpectralRenderedOverlay {
  dataUrl: string;
  bounds: [[number, number], [number, number]];
  displayMin: number;
  displayMax: number;
  key: string;
}
