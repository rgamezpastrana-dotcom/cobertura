export type LandCoverSourceId = 'esri-s2' | 'esa-worldcover' | 'local-geotiff';

export type WorldCoverYear = 2020 | 2021;

export interface LandCoverClassDef {
  code: number;
  nameEs: string;
  nameEn: string;
  color: string;
  rgb: [number, number, number];
}

export interface EsriYearCatalogItem {
  year: number;
  objectId: number;
  name: string;
}

export interface EsriServiceMetadata {
  serviceUrl: string;
  name: string;
  serviceDescription: string;
  copyrightText: string;
  pixelSizeX: number;
  pixelSizeY: number;
  maxImageWidth: number;
  maxImageHeight: number;
  supportsStatistics: boolean;
  capabilities: string;
  timeExtent: [number, number] | null;
  availableYears: EsriYearCatalogItem[];
  loadedAt: string;
}

export interface WorldCoverTileInfo {
  tileId: string;
  year: WorldCoverYear;
  version: 'v100' | 'v200';
  bbox: [number, number, number, number]; // [west, south, east, north]
  awsS3Url: string;
  stacCogUrl: string | null;
  status: 'identified' | 'loaded' | 'not-found' | 'error';
}

export interface LandCoverPointQueryResult {
  lat: number;
  lng: number;
  source: LandCoverSourceId;
  requestedYearLabel: string;
  verifiedYear: number | null;
  verifiedYearMatch: boolean | null;
  verifiedRasterName: string | null;
  rawCode: number | null;
  classDef: LandCoverClassDef | null;
  tileId: string | null;
  method: string;
  attribution: string;
  queriedAt: string;
}

export interface LandCoverClassStat {
  code: number;
  nameEs: string;
  nameEn: string;
  color: string;
  pixelCount: number;
  percentage: number;
  areaHectares: number;
  areaSqKm: number;
}

export interface LandCoverStatsResult {
  source: LandCoverSourceId;
  requestedYearLabel: string;
  verifiedYear: number | null;
  verifiedYearMatch: boolean | null;
  verifiedRasterName: string | null;
  studyAreaName: string;
  totalValidPixels: number;
  nodataPixels: number;
  effectiveResolutionLabel: string;
  totalGeodeticHa: number;
  totalGeodeticSqKm: number;
  calculationMethod: string;
  attribution: string;
  tilesUsed: string[];
  classes: LandCoverClassStat[];
  computedAt: string;
}

export interface CategoricalRasterBuffer {
  source: LandCoverSourceId;
  label: string;
  yearLabel: string;
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  values: Uint16Array; // original integer categorical values; 65535 = masked/nodata
  classes: LandCoverClassDef[];
  crsLabel: string;
  tilesUsed: string[];
  attribution: string;
}

export interface RenderedRasterOverlay {
  dataUrl: string;
  bounds: [[number, number], [number, number]]; // [[south, west], [north, east]]
  source: LandCoverSourceId;
  key: string;
}
