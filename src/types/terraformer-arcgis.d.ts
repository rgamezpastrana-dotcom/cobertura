declare module '@terraformer/arcgis' {
  import type { Geometry } from 'geojson';

  export interface ArcGisSpatialReference {
    wkid?: number;
    latestWkid?: number;
    wkt?: string;
  }

  export interface ArcGisGeometry {
    x?: number;
    y?: number;
    points?: number[][];
    paths?: number[][][];
    rings?: number[][][];
    spatialReference?: ArcGisSpatialReference;
  }

  export function arcgisToGeoJSON<T extends Geometry = Geometry>(
    arcgis: ArcGisGeometry,
    idAttribute?: string
  ): T;

  export function geojsonToArcGIS(
    geojson: Geometry,
    idAttribute?: string
  ): ArcGisGeometry;
}
