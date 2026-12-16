export type ConnectivityRule = 4 | 8;

export type EdgeDistanceMeters = 10 | 30 | 50 | 100 | 200 | 500;

export type LandscapeMapMode = 'patches' | 'edges' | 'core' | 'isolation';

export interface LandscapeMetricFormulaDoc {
  id: string;
  code: string;
  nameEs: string;
  level: 'Hábitat (clase)' | 'Paisaje completo';
  formula: string;
  units: string;
  convention: string;
}

export interface PatchRecord {
  id: number;
  cellCount: number;
  areaSqM: number;
  areaHa: number;
  perimeterM: number;
  coreAreaHa: number;
  edgeAreaHa: number;
  /** Euclidean edge-to-edge distance to nearest distinct habitat patch (meters), or null if NP <= 1 */
  ennM: number | null;
  centroidLat: number;
  centroidLng: number;
}

export interface PatchSizeDistributionBin {
  id: string;
  label: string;
  minHa: number;
  maxHa: number | null;
  patchCount: number;
  totalAreaHa: number;
  pctOfHabitatArea: number;
  pctOfPatchCount: number;
}

export interface LandscapeClassComposition {
  code: number;
  nameEs: string;
  color: string;
  areaHa: number;
  proportion: number;
  isHabitat: boolean;
}

export interface LandscapeMetricsSummary {
  /** Valid landscape area analyzed (ha) */
  validLandscapeAreaHa: number;
  validLandscapeAreaSqKm: number;
  /** Total habitat area (CA) */
  habitatAreaHa: number;
  habitatAreaSqKm: number;
  /** Percentage of landscape occupied by habitat (PLAND, %) */
  plandPct: number;
  /** Number of patches (NP) */
  patchCount: number;
  /** Patch density (PD, patches / 100 ha) */
  patchDensityPer100Ha: number;
  /** Mean, median, max, min, stdDev patch area (ha) */
  meanPatchAreaHa: number;
  medianPatchAreaHa: number;
  stdPatchAreaHa: number;
  maxPatchAreaHa: number;
  minPatchAreaHa: number;
  /** Largest Patch Index (LPI, % of valid landscape) */
  largestPatchIndexPct: number;
  /** Total habitat perimeter / true edge length (TE, m & km) */
  totalPerimeterM: number;
  totalPerimeterKm: number;
  meanPatchPerimeterM: number;
  /** Edge Density (ED, m / ha) */
  edgeDensityMPerHa: number;
  /** Core area metrics at selected edge depth */
  edgeDistanceM: EdgeDistanceMeters;
  totalCoreAreaHa: number;
  totalEdgeZoneAreaHa: number;
  corePctOfHabitat: number;
  corePctOfLandscape: number;
  meanCoreAreaPerPatchHa: number;
  patchesWithCoreCount: number;
  /** Euclidean Nearest-Neighbor distance (m), null if NP <= 1 */
  ennMeanM: number | null;
  ennMedianM: number | null;
  ennMinM: number | null;
  ennMaxM: number | null;
  ennStdM: number | null;
  ennComputedExact: boolean;
  /** Landscape diversity indices (across all valid classes) */
  classCountPresent: number;
  shannonDiversity: number; // SHDI (nats)
  shannonEvenness: number; // SHEI (0..1)
  simpsonDiversity: number; // SIDI (0..1)
  simpsonEvenness: number; // SIEI (0..1)
  /** Structural connectivity indicators (non-functional) */
  cohesionIndex: number; // COHESION (0..100%)
  effectiveMeshSizeHa: number; // MESH (ha)
  connectanceThresholdM: number;
  structuralConnectancePct: number; // CONNECT (%) within threshold distance
}

export interface LandscapeAnalysisResult {
  id: string;
  snapshotId: string;
  snapshotLabel: string;
  productLabel: string;
  dateLabel: string;
  year: number | null;
  habitatCodes: number[];
  habitatLabels: string[];
  connectivity: ConnectivityRule;
  edgeDistanceM: EdgeDistanceMeters;
  connectanceThresholdM: number;
  /** Working raster grid metadata */
  gridWidth: number;
  gridHeight: number;
  originalWidth: number;
  originalHeight: number;
  wasDownsampled: boolean;
  cellWidthM: number;
  cellHeightM: number;
  bbox: [number, number, number, number];
  /** Computed summary metrics */
  metrics: LandscapeMetricsSummary;
  /** Top & full patch inventory (sorted descending by areaHa) */
  patches: PatchRecord[];
  /** Area-class histogram bins for patch size distribution charts */
  sizeDistribution: PatchSizeDistributionBin[];
  /** All valid landscape classes (for Shannon/Simpson verification) */
  landscapeClasses: LandscapeClassComposition[];
  /** Spatial grids returned by Web Worker for instant 4-mode cartography */
  /** 0 = NoData, 1 = Non-habitat matrix, 2 = Habitat edge zone, 3 = Habitat core */
  habitatZoneGrid: Uint8Array;
  /** 0 = Non-habitat/NoData, 1..NP = Patch ID (1 = largest patch) */
  patchIdGrid: Int32Array;
  /** Per-patch ENN (meters) indexed by patchId (Float32Array of length NP + 1; NaN if unavailable) */
  patchEnnLookupM: Float32Array;
  warnings: string[];
  elapsedMs: number;
  computedAt: string;
}

export interface LandscapeRenderedOverlay {
  mode: LandscapeMapMode;
  dataUrl: string;
  bounds: [[number, number], [number, number]];
  key: string;
  ennMinM: number | null;
  ennMaxM: number | null;
}

export interface LandscapeComparisonDeltaRow {
  metricId: string;
  code: string;
  label: string;
  units: string;
  t1Value: number | null;
  t2Value: number | null;
  absDelta: number | null;
  relDeltaPct: number | null;
}

export interface LandscapePeriodComparison {
  t1: LandscapeAnalysisResult;
  t2: LandscapeAnalysisResult;
  yearsElapsed: number | null;
  rows: LandscapeComparisonDeltaRow[];
  warnings: string[];
  computedAt: string;
}
