export type SnapshotProductId =
  | 'esri-s2'
  | 'esa-worldcover'
  | 'dynamic-world'
  | 'local-geotiff';

export interface SnapshotClassDef {
  code: number;
  nameEs: string;
  color: string;
  rgb: [number, number, number];
}

/**
 * Standardized categorical raster snapshot on a WGS84 grid,
 * used by Module 5 (Individual Statistics) and Module 6 (Temporal Change Analysis).
 * Pixel value 65535 = NoData / masked / outside AOI.
 */
export interface RasterSnapshot {
  id: string;
  label: string;
  productId: SnapshotProductId;
  productLabel: string;
  year: number | null;
  dateLabel: string;
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  values: Uint16Array; // Raw categorical integer codes; 65535 = NoData
  classes: SnapshotClassDef[];
  resolutionLabel: string;
  attribution: string;
}

export interface IndividualCategoryStat {
  code: number;
  nameEs: string;
  color: string;
  pixelCount: number;
  areaHectares: number;
  areaSqKm: number;
  pctOfTotalAoi: number;
  pctOfValidArea: number;
}

export interface IndividualTerritorialStats {
  sourceLabel: string;
  productLabel: string;
  dateLabel: string;
  totalAoiAreaHa: number;
  totalAoiAreaSqKm: number;
  validAreaHa: number;
  validAreaSqKm: number;
  nodataAreaHa: number;
  nodataAreaSqKm: number;
  nodataPctOfTotal: number;
  categoriesPresentCount: number;
  dominantCategory: IndividualCategoryStat | null;
  categories: IndividualCategoryStat[];
  methodNote: string;
  computedAt: string;
}

export interface CrossProductMappingRow {
  sourceProduct: SnapshotProductId;
  sourceCode: number;
  sourceName: string;
  targetCode: number;
}

export interface CommonClassDef {
  code: number;
  nameEs: string;
  color: string;
  rgb: [number, number, number];
}

export interface ChangeCategoryMetric {
  code: number;
  nameEs: string;
  color: string;
  areaT1Ha: number;
  areaT2Ha: number;
  persistenceHa: number;
  grossLossHa: number;
  grossGainHa: number;
  netChangeHa: number;
  totalChangeHa: number; // grossLoss + grossGain
  annualRatePct: number | null; // Compound annual rate (%) when Δt > 0
  annualNetHaPerYear: number | null;
}

export interface TransitionFlow {
  fromCode: number;
  fromName: string;
  fromColor: string;
  toCode: number;
  toName: string;
  toColor: string;
  areaHa: number;
  areaSqKm: number;
  pctOfValidIntersection: number;
  isPersistence: boolean;
}

export type ChangeMapMode =
  | 'swipe'
  | 'sync-dual'
  | 'persistence'
  | 'loss'
  | 'gain'
  | 'transitions';

export interface ChangeAnalysisResult {
  t1Id: string;
  t2Id: string;
  t1Label: string;
  t2Label: string;
  t1Year: number | null;
  t2Year: number | null;
  yearsElapsed: number | null;
  sameProduct: boolean;
  usedHomologation: boolean;
  warnings: string[];
  gridWidth: number;
  gridHeight: number;
  commonBbox: [number, number, number, number]; // [west, south, east, north]
  totalAoiAreaHa: number;
  validIntersectionAreaHa: number;
  validIntersectionAreaSqKm: number;
  excludedAreaHa: number;
  excludedAreaSqKm: number;
  excludedPctOfAoi: number;
  excludedOnlyT1InvalidHa: number;
  excludedOnlyT2InvalidHa: number;
  excludedBothInvalidHa: number;
  totalPersistenceHa: number;
  totalChangedHa: number;
  persistencePct: number;
  changedPct: number;
  classes: CommonClassDef[];
  /** Matrix [rowIdx][colIdx] in hectares, aligned with `classes` array */
  matrixHa: number[][];
  categoryMetrics: ChangeCategoryMetric[];
  /** All flows (for Sankey & transition ranking) */
  flows: TransitionFlow[];
  /** Top 8 non-persistence transition flows assigned IDs 1..8 in transitionRaster */
  topTransitionLegend: Array<{
    id: number;
    fromCode: number;
    toCode: number;
    label: string;
    color: string;
    rgb: [number, number, number];
    areaHa: number;
  }>;
  /** Aligned rasters on common grid for instant rendering & swipe */
  alignedT1: Uint16Array;
  alignedT2: Uint16Array;
  /** 0=NoData, 1=Persistence, 2=Changed */
  persistenceRaster: Uint8Array;
  /** 0=NoData/Persistence, 1..8=Top transition ID, 9=Other transition */
  transitionRaster: Uint8Array;
  hasTreeLossTransition: boolean;
  computedAt: string;
}

export interface AnnualEvolutionPoint {
  year: number;
  label: string;
  validAreaHa: number;
  byClassHa: Record<number, number>;
  byClassPct: Record<number, number>;
}
