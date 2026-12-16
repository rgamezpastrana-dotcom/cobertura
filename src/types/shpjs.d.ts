declare module 'shpjs' {
  import type { FeatureCollection } from 'geojson';
  function shp(
    source: ArrayBuffer | string,
    whiteList?: string[]
  ): Promise<FeatureCollection | FeatureCollection[]>;
  export default shp;
}
