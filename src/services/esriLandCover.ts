import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { ESRI_S2_CLASSES, ESRI_S2_CLASS_MAP } from '../config/landcoverClasses';
import type {
  EsriServiceMetadata,
  EsriYearCatalogItem,
  LandCoverClassStat,
  LandCoverPointQueryResult,
  LandCoverStatsResult,
} from '../types/landcover';
import { fetchWithTimeout, RASTER_HTTP_TIMEOUT_MS } from '../utils/http';

export const ESRI_S2_IMAGESERVER_URL =
  'https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer';

interface EsriRootJson {
  name?: string;
  serviceDescription?: string;
  copyrightText?: string;
  pixelSizeX?: number;
  pixelSizeY?: number;
  maxImageWidth?: number;
  maxImageHeight?: number;
  supportsStatistics?: boolean;
  capabilities?: string;
  timeInfo?: {
    timeExtent?: [number, number];
  };
  error?: { message?: string };
}

interface EsriQueryJson {
  features?: Array<{
    attributes?: {
      OBJECTID?: number;
      Name?: string;
      Year?: number;
    };
  }>;
  error?: { message?: string };
}

interface EsriIdentifyJson {
  value?: string;
  error?: { message?: string; details?: string[] };
}

interface EsriHistogramJson {
  histograms?: Array<{
    size: number;
    min: number;
    max: number;
    counts: number[];
  }>;
  statistics?: Array<{
    count?: number;
    min?: number;
    max?: number;
  }>;
  error?: { message?: string; details?: string[] };
}

/**
 * Fetches live service metadata and catalog Year entries before any ImageServer requests.
 */
export async function fetchEsriServiceMetadata(
  signal?: AbortSignal
): Promise<EsriServiceMetadata> {
  const [metaRes, yearsRes] = await Promise.all([
    fetchWithTimeout(
      `${ESRI_S2_IMAGESERVER_URL}?f=json`,
      { signal },
      { timeoutMs: 20_000, contextLabel: 'Esri Sentinel-2 Land Cover ImageServer' }
    ),
    fetchWithTimeout(
      `${ESRI_S2_IMAGESERVER_URL}/query?where=Category%3D1&outFields=OBJECTID,Name,Year&orderByFields=Year+ASC&returnGeometry=false&f=json`,
      { signal },
      { timeoutMs: 20_000, contextLabel: 'el catálogo de años de Esri Sentinel-2' }
    ),
  ]);

  if (!metaRes.ok) {
    throw new Error(
      `El servicio Esri Sentinel-2 Land Cover no respondió correctamente (HTTP ${metaRes.status}).`
    );
  }

  const metaJson = (await metaRes.json()) as EsriRootJson;
  if (metaJson.error) {
    throw new Error(
      metaJson.error.message || 'Error al consultar metadatos del ImageServer de Esri.'
    );
  }

  const availableYears: EsriYearCatalogItem[] = [];
  if (yearsRes.ok) {
    const yearsJson = (await yearsRes.json()) as EsriQueryJson;
    if (Array.isArray(yearsJson.features)) {
      const seenYears = new Set<number>();
      for (const feat of yearsJson.features) {
        const attrs = feat.attributes;
        if (
          attrs &&
          typeof attrs.Year === 'number' &&
          typeof attrs.OBJECTID === 'number' &&
          !seenYears.has(attrs.Year)
        ) {
          seenYears.add(attrs.Year);
          availableYears.push({
            year: attrs.Year,
            objectId: attrs.OBJECTID,
            name: attrs.Name || `Sentinel_2_10m_LandCover_${attrs.Year}`,
          });
        }
      }
    }
  }

  if (availableYears.length === 0) {
    throw new Error(
      'No se pudieron recuperar los años disponibles (atributo Year) desde el catálogo del ImageServer.'
    );
  }

  return {
    serviceUrl: ESRI_S2_IMAGESERVER_URL,
    name: metaJson.name || 'Sentinel2_10m_LandCover',
    serviceDescription:
      metaJson.serviceDescription ||
      'Sentinel-2 10m land cover time series of the world.',
    copyrightText:
      metaJson.copyrightText || 'Impact Observatory, Microsoft, and Esri.',
    pixelSizeX: metaJson.pixelSizeX ?? 10,
    pixelSizeY: metaJson.pixelSizeY ?? 10,
    maxImageWidth: metaJson.maxImageWidth ?? 4000,
    maxImageHeight: metaJson.maxImageHeight ?? 4000,
    supportsStatistics: Boolean(metaJson.supportsStatistics),
    capabilities: metaJson.capabilities || 'Image,Metadata,Catalog',
    timeExtent:
      metaJson.timeInfo?.timeExtent && metaJson.timeInfo.timeExtent.length === 2
        ? metaJson.timeInfo.timeExtent
        : null,
    availableYears,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Verifies via ImageServer /query that the locked raster OBJECTID intersecting the geometry
 * actually corresponds to the requested Year attribute.
 */
export async function verifyEsriCatalogYear(
  objectId: number,
  requestedYear: number,
  bbox: [number, number, number, number],
  signal?: AbortSignal
): Promise<{
  verifiedYear: number | null;
  verifiedRasterName: string | null;
  matches: boolean;
}> {
  const params = new URLSearchParams({
    where: `OBJECTID = ${objectId}`,
    geometry: `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    outFields: 'OBJECTID,Name,Year',
    returnGeometry: 'false',
    f: 'json',
  });

  const res = await fetchWithTimeout(
    `${ESRI_S2_IMAGESERVER_URL}/query?${params.toString()}`,
    { signal },
    { timeoutMs: 18_000, contextLabel: 'la verificación de año de Esri Sentinel-2' }
  );

  if (!res.ok) {
    return { verifiedYear: null, verifiedRasterName: null, matches: false };
  }

  const data = (await res.json()) as EsriQueryJson;
  const attrs = data.features?.[0]?.attributes;
  if (!attrs || typeof attrs.Year !== 'number') {
    return { verifiedYear: null, verifiedRasterName: null, matches: false };
  }

  return {
    verifiedYear: attrs.Year,
    verifiedRasterName: attrs.Name ?? null,
    matches: attrs.Year === requestedYear,
  };
}

/**
 * Builds an ArcGIS renderingRule for exportImage:
 * - Full selection uses the official Cartographic Renderer.
 * - Subset selection uses Remap + Colormap with official RGB values and transparent NoData for hidden classes.
 */
function buildEsriRenderingRule(selectedCodes: number[]): Record<string, unknown> {
  const allCodes = ESRI_S2_CLASSES.map((c) => c.code);
  const selectedSet = new Set(selectedCodes);

  if (selectedSet.size >= allCodes.length) {
    return {
      rasterFunction: 'Cartographic Renderer for Visualization and Analysis',
    };
  }

  const activeClasses = ESRI_S2_CLASSES.filter((c) => selectedSet.has(c.code));
  const inputRanges: number[] = [];
  const outputValues: number[] = [];
  const colormap: Array<[number, number, number, number]> = [];

  for (const cls of activeClasses) {
    inputRanges.push(cls.code, cls.code + 1);
    outputValues.push(cls.code);
    colormap.push([cls.code, cls.rgb[0], cls.rgb[1], cls.rgb[2]]);
  }

  // Build NoDataRanges for all integer codes 0..255 not in activeClasses
  const noDataRanges: number[] = [];
  let rangeStart: number | null = null;
  for (let v = 0; v <= 255; v++) {
    const keep = selectedSet.has(v);
    if (!keep && rangeStart === null) {
      rangeStart = v;
    } else if (keep && rangeStart !== null) {
      noDataRanges.push(rangeStart, v);
      rangeStart = null;
    }
  }
  if (rangeStart !== null) {
    noDataRanges.push(rangeStart, 256);
  }

  return {
    rasterFunction: 'Colormap',
    rasterFunctionArguments: {
      Colormap: colormap,
      Raster: {
        rasterFunction: 'Remap',
        rasterFunctionArguments: {
          InputRanges: inputRanges,
          OutputValues: outputValues,
          NoDataRanges: noDataRanges,
        },
      },
    },
  };
}

/**
 * Constructs a verified exportImage URL for displaying Esri Sentinel-2 Land Cover on Leaflet.
 */
export function buildEsriExportImageUrl(params: {
  bbox: [number, number, number, number]; // [west, south, east, north]
  width: number;
  height: number;
  objectId: number;
  selectedCodes: number[];
  maxWidth: number;
  maxHeight: number;
}): string {
  const safeW = Math.max(64, Math.min(Math.round(params.width), params.maxWidth, 1600));
  const safeH = Math.max(64, Math.min(Math.round(params.height), params.maxHeight, 1200));

  const mosaicRule = {
    mosaicMethod: 'esriMosaicLockRaster',
    lockRasterIds: [params.objectId],
  };

  const renderingRule = buildEsriRenderingRule(params.selectedCodes);

  const query = new URLSearchParams({
    bbox: `${params.bbox[0]},${params.bbox[1]},${params.bbox[2]},${params.bbox[3]}`,
    bboxSR: '4326',
    imageSR: '3857',
    size: `${safeW},${safeH}`,
    format: 'png32',
    transparent: 'true',
    interpolation: 'RSP_NearestNeighbor',
    mosaicRule: JSON.stringify(mosaicRule),
    renderingRule: JSON.stringify(renderingRule),
    f: 'image',
  });

  return `${ESRI_S2_IMAGESERVER_URL}/exportImage?${query.toString()}`;
}

/**
 * Queries the exact original categorical pixel value at a geographic point via ImageServer /identify
 * and verifies that the catalog raster year matches the requested year.
 */
export async function identifyEsriPoint(params: {
  lat: number;
  lng: number;
  yearItem: EsriYearCatalogItem;
  attribution: string;
  signal?: AbortSignal;
}): Promise<LandCoverPointQueryResult> {
  const { lat, lng, yearItem, attribution, signal } = params;

  const mosaicRule = {
    mosaicMethod: 'esriMosaicLockRaster',
    lockRasterIds: [yearItem.objectId],
  };

  const identifyParams = new URLSearchParams({
    geometry: JSON.stringify({
      x: lng,
      y: lat,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPoint',
    mosaicRule: JSON.stringify(mosaicRule),
    renderingRule: JSON.stringify({ rasterFunction: 'None' }),
    returnCatalogItems: 'false',
    returnGeometry: 'false',
    f: 'json',
  });

  const delta = 0.0005;
  const [idRes, verification] = await Promise.all([
    fetchWithTimeout(
      `${ESRI_S2_IMAGESERVER_URL}/identify?${identifyParams.toString()}`,
      { signal },
      { timeoutMs: 18_000, contextLabel: 'Esri ImageServer /identify' }
    ),
    verifyEsriCatalogYear(
      yearItem.objectId,
      yearItem.year,
      [lng - delta, lat - delta, lng + delta, lat + delta],
      signal
    ),
  ]);

  if (!idRes.ok) {
    throw new Error(
      `La operación identify de Esri respondió con error HTTP ${idRes.status}.`
    );
  }

  const data = (await idRes.json()) as EsriIdentifyJson;
  if (data.error) {
    throw new Error(
      data.error.details?.[0] ||
        data.error.message ||
        'No fue posible consultar la categoría del punto en el ImageServer.'
    );
  }

  const rawValueStr = data.value?.trim() ?? '';
  const numericVal =
    rawValueStr && rawValueStr !== 'NoData' ? Number(rawValueStr) : NaN;
  const rawCode = Number.isInteger(numericVal) ? numericVal : null;
  const classDef = rawCode !== null ? ESRI_S2_CLASS_MAP[rawCode] ?? null : null;

  return {
    lat,
    lng,
    source: 'esri-s2',
    requestedYearLabel: String(yearItem.year),
    verifiedYear: verification.verifiedYear,
    verifiedYearMatch: verification.matches,
    verifiedRasterName: verification.verifiedRasterName || yearItem.name,
    rawCode,
    classDef,
    tileId: `OBJECTID ${yearItem.objectId}`,
    method: 'ArcGIS ImageServer /identify (valor categórico U8 sin renderizar)',
    attribution,
    queriedAt: new Date().toISOString(),
  };
}

function extractEsriRings(feature: Feature<Polygon | MultiPolygon>): Position[][] {
  if (feature.geometry.type === 'Polygon') {
    return feature.geometry.coordinates;
  }
  return feature.geometry.coordinates.flat();
}

function chooseAdaptivePixelSizeMeters(areaSqKm: number): number {
  if (areaSqKm <= 40) return 10;
  if (areaSqKm <= 200) return 20;
  if (areaSqKm <= 800) return 30;
  if (areaSqKm <= 3000) return 60;
  if (areaSqKm <= 12000) return 100;
  if (areaSqKm <= 60000) return 250;
  return 500;
}

/**
 * Computes categorical surface areas using ArcGIS ImageServer /computeStatisticsHistograms
 * directly on original U8 pixel values (renderingRule: None), normalized to exact Turf.js
 * WGS84 geodetic area to eliminate Web Mercator (EPSG:3857) latitude distortion.
 */
export async function computeEsriAreaStatistics(params: {
  feature: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number];
  studyAreaName: string;
  totalGeodeticHa: number;
  totalGeodeticSqKm: number;
  yearItem: EsriYearCatalogItem;
  attribution: string;
  signal?: AbortSignal;
}): Promise<LandCoverStatsResult> {
  const {
    feature,
    bbox,
    studyAreaName,
    totalGeodeticHa,
    totalGeodeticSqKm,
    yearItem,
    attribution,
    signal,
  } = params;

  const verification = await verifyEsriCatalogYear(
    yearItem.objectId,
    yearItem.year,
    bbox,
    signal
  );

  const rings = extractEsriRings(feature);
  const pixelSizeMeters = chooseAdaptivePixelSizeMeters(totalGeodeticSqKm);

  const mosaicRule = {
    mosaicMethod: 'esriMosaicLockRaster',
    lockRasterIds: [yearItem.objectId],
  };

  const formBody = new URLSearchParams({
    geometry: JSON.stringify({
      rings,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPolygon',
    mosaicRule: JSON.stringify(mosaicRule),
    renderingRule: JSON.stringify({ rasterFunction: 'None' }),
    pixelSize: JSON.stringify({
      x: pixelSizeMeters,
      y: pixelSizeMeters,
      spatialReference: { wkid: 3857 },
    }),
    f: 'json',
  });

  const res = await fetchWithTimeout(
    `${ESRI_S2_IMAGESERVER_URL}/computeStatisticsHistograms`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody.toString(),
      signal,
    },
    {
      timeoutMs: RASTER_HTTP_TIMEOUT_MS,
      contextLabel: 'Esri ImageServer /computeStatisticsHistograms',
    }
  );

  if (!res.ok) {
    throw new Error(
      `La operación computeStatisticsHistograms respondió con HTTP ${res.status}.`
    );
  }

  const data = (await res.json()) as EsriHistogramJson;
  if (data.error) {
    throw new Error(
      data.error.details?.[0] ||
        data.error.message ||
        'El servicio Esri no pudo calcular el histograma categórico para esta geometría.'
    );
  }

  const histogram = data.histograms?.[0];
  if (!histogram || !Array.isArray(histogram.counts)) {
    throw new Error(
      'El servicio no devolvió un histograma categórico válido para el polígono seleccionado.'
    );
  }

  const counts = histogram.counts;
  const binStart = Math.round(histogram.min + 0.5);

  const validEntries: Array<{ code: number; count: number }> = [];
  let totalValidPixels = 0;
  let nodataPixels = 0;

  for (let i = 0; i < counts.length; i++) {
    const code = binStart + i;
    const count = counts[i] ?? 0;
    if (count <= 0) continue;

    if (ESRI_S2_CLASS_MAP[code]) {
      validEntries.push({ code, count });
      totalValidPixels += count;
    } else {
      nodataPixels += count;
    }
  }

  if (totalValidPixels === 0) {
    throw new Error(
      'No se encontraron píxeles clasificados dentro del área de estudio para el año seleccionado.'
    );
  }

  const classes: LandCoverClassStat[] = validEntries
    .map(({ code, count }) => {
      const def = ESRI_S2_CLASS_MAP[code];
      const fraction = count / totalValidPixels;
      return {
        code,
        nameEs: def.nameEs,
        nameEn: def.nameEn,
        color: def.color,
        pixelCount: count,
        percentage: fraction * 100,
        areaHectares: fraction * totalGeodeticHa,
        areaSqKm: fraction * totalGeodeticSqKm,
      };
    })
    .sort((a, b) => b.areaHectares - a.areaHectares);

  return {
    source: 'esri-s2',
    requestedYearLabel: String(yearItem.year),
    verifiedYear: verification.verifiedYear,
    verifiedYearMatch: verification.matches,
    verifiedRasterName: verification.verifiedRasterName || yearItem.name,
    studyAreaName,
    totalValidPixels,
    nodataPixels,
    effectiveResolutionLabel: `${pixelSizeMeters} m (muestreo ImageServer)`,
    totalGeodeticHa,
    totalGeodeticSqKm,
    calculationMethod:
      'Histograma categórico original (computeStatisticsHistograms, U8 sin renderizar) normalizado a superficie geodésica WGS84',
    attribution,
    tilesUsed: [`OBJECTID ${yearItem.objectId}`],
    classes,
    computedAt: new Date().toISOString(),
  };
}
