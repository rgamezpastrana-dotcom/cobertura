import { fromArrayBuffer } from 'geotiff';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import * as turf from '@turf/turf';
import { ESRI_S2_CLASSES, ESRI_S2_CLASS_MAP } from '../config/landcoverClasses';
import { ESRI_S2_IMAGESERVER_URL } from './esriLandCover';
import type { EsriYearCatalogItem } from '../types/landcover';
import type { RasterSnapshot } from '../types/analysis';
import { fetchWithTimeout, RASTER_HTTP_TIMEOUT_MS } from '../utils/http';

const NODATA = 65535;
const TARGET_MAX_DIM = 360;

/**
 * Fetches an aligned raw categorical U8 GeoTIFF from the official Esri Sentinel-2 10m
 * Land Cover ImageServer using RSP_NearestNeighbor and renderingRule=None (zero RGB color guessing).
 * Clips pixels strictly to the Study Area polygon, preserving exterior/invalid pixels as NoData (65535).
 */
export async function fetchEsriRawCategoricalSnapshot(params: {
  feature: Feature<Polygon | MultiPolygon>;
  yearItem: EsriYearCatalogItem;
  attribution: string;
  signal?: AbortSignal;
}): Promise<RasterSnapshot> {
  const { feature, yearItem, attribution, signal } = params;
  const rawBbox = turf.bbox(feature);
  const west = rawBbox[0];
  const south = rawBbox[1];
  const east = rawBbox[2];
  const north = rawBbox[3];

  const spanLng = Math.max(0.001, east - west);
  const spanLat = Math.max(0.001, north - south);
  const midLatRad = (((south + north) / 2) * Math.PI) / 180;
  const aspect = (spanLng * Math.cos(midLatRad)) / spanLat;

  let width: number;
  let height: number;
  if (aspect >= 1) {
    width = TARGET_MAX_DIM;
    height = Math.max(48, Math.round(TARGET_MAX_DIM / aspect));
  } else {
    height = TARGET_MAX_DIM;
    width = Math.max(48, Math.round(TARGET_MAX_DIM * aspect));
  }

  const query = new URLSearchParams({
    bbox: `${west},${south},${east},${north}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${width},${height}`,
    format: 'tiff',
    pixelType: 'U8',
    noData: '0',
    interpolation: 'RSP_NearestNeighbor',
    mosaicRule: JSON.stringify({
      mosaicMethod: 'esriMosaicLockRaster',
      lockRasterIds: [yearItem.objectId],
    }),
    renderingRule: JSON.stringify({ rasterFunction: 'None' }),
    f: 'image',
  });

  const url = `${ESRI_S2_IMAGESERVER_URL}/exportImage?${query.toString()}`;
  const res = await fetchWithTimeout(
    url,
    { signal },
    {
      timeoutMs: RASTER_HTTP_TIMEOUT_MS,
      contextLabel: `Esri Sentinel-2 ${yearItem.year} (exportImage GeoTIFF)`,
    }
  );
  if (!res.ok) {
    throw new Error(
      `No se pudo recuperar el GeoTIFF categórico de Esri para ${yearItem.year} (HTTP ${res.status}).`
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('tiff') && !contentType.includes('octet-stream')) {
    throw new Error(
      `El servicio Esri no devolvió un GeoTIFF válido para ${yearItem.year} (${contentType}).`
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  const tiff = await fromArrayBuffer(arrayBuffer);
  const image = await tiff.getImage(0);
  const rasters = await image.readRasters({ samples: [0] });
  const band = rasters[0] as Uint8Array;

  const actualW = image.getWidth();
  const actualH = image.getHeight();
  const values = new Uint16Array(actualW * actualH);
  values.fill(NODATA);

  const stepLng = (east - west) / actualW;
  const stepLat = (north - south) / actualH;

  for (let r = 0; r < actualH; r++) {
    const lat = north - (r + 0.5) * stepLat;
    for (let c = 0; c < actualW; c++) {
      const idx = r * actualW + c;
      const raw = band[idx];
      if (raw === 0 || !ESRI_S2_CLASS_MAP[raw]) continue;
      const lng = west + (c + 0.5) * stepLng;
      if (turf.booleanPointInPolygon([lng, lat], feature)) {
        values[idx] = raw;
      }
    }
  }

  const approxResM = Math.max(
    10,
    Math.round(((spanLat * 111_320) / actualH))
  );

  return {
    id: `esri-s2-${yearItem.year}-${yearItem.objectId}`,
    label: `Esri Sentinel-2 ${yearItem.year}`,
    productId: 'esri-s2',
    productLabel: 'Esri Sentinel-2 10m Land Cover',
    year: yearItem.year,
    dateLabel: String(yearItem.year),
    width: actualW,
    height: actualH,
    bbox: [west, south, east, north],
    values,
    classes: ESRI_S2_CLASSES.map((c) => ({
      code: c.code,
      nameEs: c.nameEs,
      color: c.color,
      rgb: c.rgb,
    })),
    resolutionLabel: `Cuadrícula alineada (~${approxResM} m · vecino más cercano)`,
    attribution,
  };
}
