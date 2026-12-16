import type { Feature, MultiPolygon, Polygon } from 'geojson';

export type ModuleId =
  | 'study-area'
  | 'mexico-vegetation'
  | 'global-landcover'
  | 'dynamic-world'
  | 'territorial-stats'
  | 'change-analysis'
  | 'spectral-indices'
  | 'landscape-ecology'
  | 'export-results';

export type ModuleStatus = 'active' | 'pending';

export type BasemapId = 'streets' | 'satellite' | 'topographic';

export type CoordinateFormat = 'DD' | 'DMS';

export type MapInteractionMode =
  | 'pan'
  | 'pick-point'
  | 'draw-polygon'
  | 'draw-bbox'
  | 'edit-geometry'
  | 'query-landcover'
  | 'query-dynamic-world'
  | 'query-spectral';

export interface ModuleDefinition {
  id: ModuleId;
  order: number;
  title: string;
  shortTitle: string;
  status: ModuleStatus;
  summary: string;
  plannedSources: string[];
  engines: string[];
  deliverables: string[];
}

export interface BasemapDefinition {
  id: BasemapId;
  name: string;
  provider: string;
  description: string;
  url: string;
  attribution: string;
  plainAttribution: string;
  maxZoom: number;
  subdomains?: string[];
}

export interface GeometryValidationResult {
  isValid: boolean;
  crsDetected: string;
  wasReprojected: boolean;
  selfIntersectionCount: number;
  warnings: string[];
}

export interface StudyAreaMetrics {
  areaSqKm: number;
  areaHectares: number;
  perimeterKm: number;
  centroid: [number, number]; // [lat, lng]
  bbox: [number, number, number, number]; // [west, south, east, north]
  spanNorthSouthKm: number;
  spanEastWestKm: number;
  vertexCount: number;
  ringCount: number;
  geometryType: 'Polygon' | 'MultiPolygon';
}

export type StudyAreaSource =
  | 'draw-polygon'
  | 'draw-bbox'
  | 'circular-buffer'
  | 'geojson-upload'
  | 'kml-upload'
  | 'shapefile-upload'
  | 'verified-boundary'
  | 'remote-geojson';

export interface SiteAnchorPoint {
  lat: number;
  lng: number;
  label: string;
  source: 'search' | 'coordinates' | 'map-click' | 'imported-point';
}

export interface StudyAreaState {
  feature: Feature<Polygon | MultiPolygon> | null;
  name: string;
  source: StudyAreaSource | null;
  sourceAttribution: string | null;
  bufferRadiusKm: number | null;
  metrics: StudyAreaMetrics | null;
  validation: GeometryValidationResult | null;
  updatedAt: string | null;
}

export interface LayerItem {
  id: string;
  name: string;
  category: 'reference' | 'study-area' | 'thematic';
  moduleId?: ModuleId;
  visible: boolean;
  opacity: number;
  status: 'active' | 'pending';
  provider: string;
  description: string;
}

export interface MapViewState {
  center: [number, number];
  zoom: number;
  minZoom: number;
  maxZoom: number;
  cursorCoords: [number, number] | null;
  coordFormat: CoordinateFormat;
}

export interface RegionPreset {
  id: string;
  name: string;
  subtitle: string;
  center: [number, number];
  zoom: number;
}

export interface GeoTiffMetadataSummary {
  width: number;
  height: number;
  samplesPerPixel: number;
  bbox: number[] | null;
  resolution: number[] | null;
  fileDirectoryKeys: string[];
}

export interface GeocodingCandidate {
  id: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  type: string;
  category: string;
}

export interface BoundaryCandidate {
  id: string;
  name: string;
  displayName: string;
  category: 'municipio' | 'anp' | 'cuenca' | 'subcuenca';
  attribution: string;
  feature: Feature<Polygon | MultiPolygon>;
  areaSqKm: number;
}

export interface ImportedFeatureOption {
  id: string;
  name: string;
  feature: Feature<Polygon | MultiPolygon>;
  areaSqKm: number;
}
