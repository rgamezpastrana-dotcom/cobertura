export type PaperSize = 'a4' | 'letter';

export type PageOrientation = 'portrait' | 'landscape';

export type ExportDpi = 150 | 300;

export type MapExportFormat = 'png' | 'pdf';

export type MapLayerChoiceKind =
  | 'study-area-only'
  | 'raster-snapshot'
  | 'inegi-vector'
  | 'dynamic-world'
  | 'change-analysis'
  | 'spectral-index'
  | 'landscape-ecology';

export interface MapLayerChoice {
  id: string;
  kind: MapLayerChoiceKind;
  label: string;
  sourceAttribution: string;
  resolutionOrScale: string;
  periodLabel: string;
  /** Reference ID inside its source module when needed */
  refId?: string;
}

export interface CartographicLayoutConfig {
  title: string;
  studyAreaName: string;
  periodLabel: string;
  author: string;
  elaborationDate: string;
  paperSize: PaperSize;
  orientation: PageOrientation;
  dpi: ExportDpi;
  sourceOverride: string;
  resolutionOverride: string;
  crsLabel: string;
  selectedLayerId: string;
}

export interface PaperDimensionSpec {
  id: PaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
}

export interface VerifiedOutputDimensions {
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  dpi: ExportDpi;
}

export interface ExportProgressState {
  active: boolean;
  taskLabel: string;
  stage: string;
  percent: number;
}

export interface ScientificReportConfig {
  title: string;
  author: string;
  paperSize: PaperSize;
  omitUnavailableSections: boolean;
  includeMapDpi: ExportDpi;
  selectedLayerId: string;
}

export interface ExportableChartItem {
  id: string;
  title: string;
  subtitle: string;
  available: boolean;
  unavailableReason?: string;
}

export interface ExportableRasterItem {
  id: string;
  kind: 'categorical' | 'spectral';
  label: string;
  formatNote: string;
  resolutionNote: string;
  nodataValue: number;
  crs: string;
  canDownload: boolean;
  restrictionReason?: string;
}
