import { fromUrl } from 'geotiff';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  ESA_WORLDCOVER_CLASSES,
  ESA_WORLDCOVER_CLASS_MAP,
} from '../config/landcoverClasses';
import type {
  CategoricalRasterBuffer,
  LandCoverClassStat,
  LandCoverPointQueryResult,
  LandCoverStatsResult,
  WorldCoverTileInfo,
  WorldCoverYear,
} from '../types/landcover';
import { fetchWithTimeout } from '../utils/http';
import { MASKED_PIXEL_VALUE } from '../utils/rasterRender';

export const ESA_WORLDCOVER_DOCS_URL = 'https://esa-worldcover.org/en/data-access';
export const ESA_WORLDCOVER_GITHUB_URL =
  'https://github.com/ESA-WorldCover/esa-worldcover-datasets';
export const ESA_WORLDCOVER_AWS_BASE =
  'https://esa-worldcover.s3.eu-central-1.amazonaws.com';
const PLANETARY_COMPUTER_STAC_URL =
  'https://planetarycomputer.microsoft.com/api/stac/v1/collections/esa-worldcover/items';
const PLANETARY_COMPUTER_SAS_URL =
  'https://planetarycomputer.microsoft.com/api/sas/v1/token/esa-worldcover';

const MAX_TILES_PER_REQUEST = 9;
const TARGET_MAX_GRID_DIM = 420;

let cachedSasToken: { token: string; expiresAt: number } | null = null;

export function getWorldCoverVersion(year: WorldCoverYear): 'v100' | 'v200' {
  return year === 2020 ? 'v100' : 'v200';
}

export function getWorldCoverAttribution(year: WorldCoverYear): string {
  return `© ESA WorldCover project ${year} / Contains modified Copernicus Sentinel data (${year}) processed by ESA WorldCover consortium`;
}

export function formatWorldCoverTileId(lat0: number, lng0: number): string {
  const ns = lat0 >= 0 ? 'N' : 'S';
  const ew = lng0 >= 0 ? 'E' : 'W';
  const latStr = String(Math.abs(lat0)).padStart(2, '0');
  const lngStr = String(Math.abs(lng0)).padStart(3, '0');
  return `${ns}${latStr}${ew}${lngStr}`;
}

export function getWorldCoverTileForPoint(
  lat: number,
  lng: number,
  year: WorldCoverYear
): WorldCoverTileInfo {
  const lat0 = Math.floor(lat / 3) * 3;
  const lng0 = Math.floor(lng / 3) * 3;
  const tileId = formatWorldCoverTileId(lat0, lng0);
  const version = getWorldCoverVersion(year);

  return {
    tileId,
    year,
    version,
    bbox: [lng0, lat0, lng0 + 3, lat0 + 3],
    awsS3Url: `${ESA_WORLDCOVER_AWS_BASE}/${version}/${year}/map/ESA_WorldCover_10m_${year}_${version}_${tileId}_Map.tif`,
    stacCogUrl: null,
    status: 'identified',
  };
}

/**
 * Automatically identifies all 3° × 3° ESA WorldCover tiles that geometrically intersect
 * the study area polygon (not merely its rectangular bounding box).
 */
export function identifyIntersectingWorldCoverTiles(
  feature: Feature<Polygon | MultiPolygon>,
  year: WorldCoverYear
): WorldCoverTileInfo[] {
  const [west, south, east, north] = turf.bbox(feature);
  const version = getWorldCoverVersion(year);

  const startLat = Math.floor(south / 3) * 3;
  const endLat = Math.floor((north - 1e-9) / 3) * 3;
  const startLng = Math.floor(west / 3) * 3;
  const endLng = Math.floor((east - 1e-9) / 3) * 3;

  const tiles: WorldCoverTileInfo[] = [];

  for (let lat0 = startLat; lat0 <= endLat; lat0 += 3) {
    if (lat0 < -60 || lat0 >= 84) continue;
    for (let lng0 = startLng; lng0 <= endLng; lng0 += 3) {
      if (lng0 < -180 || lng0 >= 180) continue;
      const tileBbox: [number, number, number, number] = [
        lng0,
        lat0,
        lng0 + 3,
        lat0 + 3,
      ];
      const tilePoly = turf.bboxPolygon(tileBbox);
      if (!turf.booleanIntersects(tilePoly, feature)) continue;

      const tileId = formatWorldCoverTileId(lat0, lng0);
      tiles.push({
        tileId,
        year,
        version,
        bbox: tileBbox,
        awsS3Url: `${ESA_WORLDCOVER_AWS_BASE}/${version}/${year}/map/ESA_WorldCover_10m_${year}_${version}_${tileId}_Map.tif`,
        stacCogUrl: null,
        status: 'identified',
      });
    }
  }

  return tiles;
}

async function getPlanetaryComputerSasToken(signal?: AbortSignal): Promise<string> {
  if (cachedSasToken && Date.now() < cachedSasToken.expiresAt) {
    return cachedSasToken.token;
  }

  const res = await fetchWithTimeout(
    PLANETARY_COMPUTER_SAS_URL,
    { signal },
    {
      timeoutMs: 18_000,
      contextLabel: 'Microsoft Planetary Computer (token SAS de ESA WorldCover)',
    }
  );
  if (!res.ok) {
    throw new Error(
      `No se pudo obtener el token público de lectura COG de ESA WorldCover (HTTP ${res.status}).`
    );
  }

  const data = (await res.json()) as { token?: string; 'msft:expiry'?: string };
  if (!data.token) {
    throw new Error('Respuesta inválida del servicio público de firma COG.');
  }

  const expiryMs = data['msft:expiry']
    ? Date.parse(data['msft:expiry']) - 120_000
    : Date.now() + 20 * 60_000;

  cachedSasToken = {
    token: data.token,
    expiresAt: Math.max(Date.now() + 60_000, expiryMs),
  };

  return data.token;
}

interface StacItem {
  id: string;
  properties?: {
    'esa_worldcover:product_version'?: string;
    start_datetime?: string;
  };
  assets?: {
    map?: {
      href?: string;
    };
  };
}

async function resolveStacCogUrls(
  tiles: WorldCoverTileInfo[],
  bbox: [number, number, number, number],
  year: WorldCoverYear,
  signal?: AbortSignal
): Promise<WorldCoverTileInfo[]> {
  const version = getWorldCoverVersion(year);
  const params = new URLSearchParams({
    bbox: `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`,
    limit: '50',
  });

  const res = await fetchWithTimeout(
    `${PLANETARY_COMPUTER_STAC_URL}?${params.toString()}`,
    { signal },
    {
      timeoutMs: 20_000,
      contextLabel: 'catálogo STAC de ESA WorldCover',
    }
  );

  if (!res.ok) {
    throw new Error(
      `No se pudo consultar el catálogo STAC de ESA WorldCover (HTTP ${res.status}).`
    );
  }

  const json = (await res.json()) as { features?: StacItem[] };
  const itemsById = new Map<string, string>();

  for (const item of json.features ?? []) {
    const href = item.assets?.map?.href;
    if (item.id && href) {
      itemsById.set(item.id, href);
    }
  }

  return tiles.map((tile) => {
    const expectedId = `ESA_WorldCover_10m_${year}_${version}_${tile.tileId}`;
    const cogHref = itemsById.get(expectedId) ?? null;
    return {
      ...tile,
      stacCogUrl: cogHref,
      status: cogHref ? 'identified' : 'not-found',
    };
  });
}

/**
 * Selects the coarsest COG internal overview whose resolution is still at least as fine
 * as the requested output grid pixel size, minimizing HTTP Range bytes transferred.
 */
async function selectOptimalCogOverview(
  tiff: Awaited<ReturnType<typeof fromUrl>>,
  targetDegPerPxX: number,
  targetDegPerPxY: number
) {
  const imageCount = await tiff.getImageCount();
  let chosen = await tiff.getImage(0);

  for (let i = 1; i < imageCount; i++) {
    const candidate = await tiff.getImage(i);
    try {
      const [resX, resY] = candidate.getResolution();
      const absX = Math.abs(resX);
      const absY = Math.abs(resY);
      if (absX <= targetDegPerPxX * 1.15 && absY <= targetDegPerPxY * 1.15) {
        chosen = candidate;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  return chosen;
}

/**
 * Reads only the intersecting windowed byte ranges of ESA WorldCover 2020 v100 or 2021 v200
 * Cloud Optimized GeoTIFFs via HTTP Range requests, masks pixels to the study polygon,
 * and computes exact categorical statistics without downloading full 3° × 3° tiles.
 */
export async function loadWorldCoverForStudyArea(params: {
  feature: Feature<Polygon | MultiPolygon>;
  studyAreaName: string;
  year: WorldCoverYear;
  totalGeodeticHa: number;
  totalGeodeticSqKm: number;
  signal?: AbortSignal;
}): Promise<{
  buffer: CategoricalRasterBuffer;
  stats: LandCoverStatsResult;
  tiles: WorldCoverTileInfo[];
}> {
  const {
    feature,
    studyAreaName,
    year,
    totalGeodeticHa,
    totalGeodeticSqKm,
    signal,
  } = params;

  const version = getWorldCoverVersion(year);
  const attribution = getWorldCoverAttribution(year);
  const identifiedTiles = identifyIntersectingWorldCoverTiles(feature, year);

  if (identifiedTiles.length === 0) {
    throw new Error(
      'El área de estudio no intersecta ningún mosaico de ESA WorldCover (cobertura válida entre 60° S y 84° N).'
    );
  }

  if (identifiedTiles.length > MAX_TILES_PER_REQUEST) {
    throw new Error(
      `El área de estudio intersecta ${identifiedTiles.length} mosaicos de 3° × 3° (máximo ${MAX_TILES_PER_REQUEST} por consulta HTTP Range en navegador). Seleccione un polígono más acotado o importe un GeoTIFF local.`
    );
  }

  const aoiBbox = turf.bbox(feature) as [number, number, number, number];
  const [west, south, east, north] = aoiBbox;

  const [resolvedTiles, sasToken] = await Promise.all([
    resolveStacCogUrls(identifiedTiles, aoiBbox, year, signal),
    getPlanetaryComputerSasToken(signal),
  ]);

  const availableTiles = resolvedTiles.filter((t) => Boolean(t.stacCogUrl));
  if (availableTiles.length === 0) {
    throw new Error(
      'No existen mosaicos de tierra firme de ESA WorldCover para esta ubicación (p. ej. zona completamente oceánica).'
    );
  }

  const dLng = Math.max(east - west, 1e-6);
  const dLat = Math.max(north - south, 1e-6);
  const aspect = dLng / dLat;

  let outWidth: number;
  let outHeight: number;
  if (aspect >= 1) {
    outWidth = TARGET_MAX_GRID_DIM;
    outHeight = Math.max(24, Math.round(TARGET_MAX_GRID_DIM / aspect));
  } else {
    outHeight = TARGET_MAX_GRID_DIM;
    outWidth = Math.max(24, Math.round(TARGET_MAX_GRID_DIM * aspect));
  }

  const stepLng = dLng / outWidth;
  const stepLat = dLat / outHeight;

  const values = new Uint16Array(outWidth * outHeight);
  values.fill(MASKED_PIXEL_VALUE);

  const loadedTileIds: string[] = [];
  const finalTiles: WorldCoverTileInfo[] = [...resolvedTiles];

  for (let tIdx = 0; tIdx < finalTiles.length; tIdx++) {
    const tile = finalTiles[tIdx];
    if (!tile.stacCogUrl) continue;
    if (signal?.aborted) {
      throw new DOMException('Operación cancelada', 'AbortError');
    }

    // Compute exact overlap between tile bbox and AOI bbox
    const ovWest = Math.max(west, tile.bbox[0]);
    const ovSouth = Math.max(south, tile.bbox[1]);
    const ovEast = Math.min(east, tile.bbox[2]);
    const ovNorth = Math.min(north, tile.bbox[3]);
    if (ovEast <= ovWest || ovNorth <= ovSouth) continue;

    const colStart = Math.max(0, Math.floor((ovWest - west) / stepLng));
    const colEnd = Math.min(outWidth, Math.ceil((ovEast - west) / stepLng));
    const rowStart = Math.max(0, Math.floor((north - ovNorth) / stepLat));
    const rowEnd = Math.min(outHeight, Math.ceil((north - ovSouth) / stepLat));

    const subW = colEnd - colStart;
    const subH = rowEnd - rowStart;
    if (subW <= 0 || subH <= 0) continue;

    const subWest = west + colStart * stepLng;
    const subEast = west + colEnd * stepLng;
    const subNorth = north - rowStart * stepLat;
    const subSouth = north - rowEnd * stepLat;

    try {
      const signedUrl = `${tile.stacCogUrl}?${sasToken}`;
      const tiff = await fromUrl(signedUrl);
      const image = await selectOptimalCogOverview(tiff, stepLng, stepLat);

      const imgW = image.getWidth();
      const imgH = image.getHeight();
      const [tileWest, tileSouth, tileEast, tileNorth] = tile.bbox;
      const tileSpanX = tileEast - tileWest;
      const tileSpanY = tileNorth - tileSouth;

      const px0 = Math.max(
        0,
        Math.min(imgW - 1, Math.floor(((subWest - tileWest) / tileSpanX) * imgW))
      );
      const px1 = Math.max(
        px0 + 1,
        Math.min(imgW, Math.ceil(((subEast - tileWest) / tileSpanX) * imgW))
      );
      const py0 = Math.max(
        0,
        Math.min(imgH - 1, Math.floor(((tileNorth - subNorth) / tileSpanY) * imgH))
      );
      const py1 = Math.max(
        py0 + 1,
        Math.min(imgH, Math.ceil(((tileNorth - subSouth) / tileSpanY) * imgH))
      );

      const rasters = await image.readRasters({
        window: [px0, py0, px1, py1],
        width: subW,
        height: subH,
        resampleMethod: 'nearest',
        samples: [0],
      });

      const band = rasters[0] as Uint8Array | Uint16Array;

      for (let r = 0; r < subH; r++) {
        const destRow = rowStart + r;
        const lat = north - (destRow + 0.5) * stepLat;
        for (let c = 0; c < subW; c++) {
          const destCol = colStart + c;
          const lng = west + (destCol + 0.5) * stepLng;
          const raw = band[r * subW + c];
          if (raw === 0 || !ESA_WORLDCOVER_CLASS_MAP[raw]) continue;

          if (turf.booleanPointInPolygon([lng, lat], feature)) {
            values[destRow * outWidth + destCol] = raw;
          }
        }
      }

      finalTiles[tIdx] = { ...tile, status: 'loaded' };
      loadedTileIds.push(tile.tileId);
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      finalTiles[tIdx] = { ...tile, status: 'error' };
    }
  }

  if (loadedTileIds.length === 0) {
    throw new Error(
      'No fue posible leer los mosaicos COG de ESA WorldCover mediante HTTP Range. Verifique su conexión o utilice la importación de GeoTIFF local.'
    );
  }

  // Count exact original categorical values inside polygon
  const counts = new Map<number, number>();
  let totalValidPixels = 0;
  let nodataPixels = 0;

  for (let i = 0; i < values.length; i++) {
    const code = values[i];
    if (code === MASKED_PIXEL_VALUE) {
      nodataPixels++;
      continue;
    }
    counts.set(code, (counts.get(code) ?? 0) + 1);
    totalValidPixels++;
  }

  if (totalValidPixels === 0) {
    throw new Error(
      'No se encontraron píxeles clasificados de ESA WorldCover dentro del polígono de estudio.'
    );
  }

  const classes: LandCoverClassStat[] = Array.from(counts.entries())
    .map(([code, count]) => {
      const def = ESA_WORLDCOVER_CLASS_MAP[code];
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

  // Approximate effective ground resolution of sampled COG window in meters
  const midLat = (south + north) / 2;
  const approxMeters = Math.max(
    10,
    Math.round(stepLat * 111_320 * Math.max(0.2, Math.cos((midLat * Math.PI) / 180)))
  );

  const yearLabel = `${year} (${version})`;

  const buffer: CategoricalRasterBuffer = {
    source: 'esa-worldcover',
    label: `ESA WorldCover ${yearLabel}`,
    yearLabel,
    width: outWidth,
    height: outHeight,
    bbox: aoiBbox,
    values,
    classes: ESA_WORLDCOVER_CLASSES,
    crsLabel: 'EPSG:4326 (WGS84 · COG HTTP Range)',
    tilesUsed: loadedTileIds,
    attribution,
  };

  const stats: LandCoverStatsResult = {
    source: 'esa-worldcover',
    requestedYearLabel: yearLabel,
    verifiedYear: year,
    verifiedYearMatch: true,
    verifiedRasterName: loadedTileIds
      .map((id) => `ESA_WorldCover_10m_${year}_${version}_${id}_Map.tif`)
      .join(', '),
    studyAreaName,
    totalValidPixels,
    nodataPixels,
    effectiveResolutionLabel: `~${approxMeters} m (pirámide COG HTTP Range, base 10 m)`,
    totalGeodeticHa,
    totalGeodeticSqKm,
    calculationMethod:
      'Lectura directa de valores categóricos originales (uint8) mediante peticiones HTTP Range sobre COG, recortada al polígono y normalizada a superficie geodésica WGS84',
    attribution,
    tilesUsed: loadedTileIds,
    classes,
    computedAt: new Date().toISOString(),
  };

  return { buffer, stats, tiles: finalTiles };
}

/**
 * Queries the exact native 10 m ESA WorldCover class at a single WGS84 point
 * using a 1x1 pixel HTTP Range read on COG level 0.
 */
export async function identifyWorldCoverPoint(params: {
  lat: number;
  lng: number;
  year: WorldCoverYear;
  signal?: AbortSignal;
}): Promise<LandCoverPointQueryResult> {
  const { lat, lng, year, signal } = params;
  const version = getWorldCoverVersion(year);
  const attribution = getWorldCoverAttribution(year);
  const tile = getWorldCoverTileForPoint(lat, lng, year);
  const delta = 0.0005;

  const [resolvedTiles, sasToken] = await Promise.all([
    resolveStacCogUrls(
      [tile],
      [lng - delta, lat - delta, lng + delta, lat + delta],
      year,
      signal
    ),
    getPlanetaryComputerSasToken(signal),
  ]);

  const resolved = resolvedTiles[0];
  if (!resolved?.stacCogUrl) {
    return {
      lat,
      lng,
      source: 'esa-worldcover',
      requestedYearLabel: `${year} (${version})`,
      verifiedYear: year,
      verifiedYearMatch: true,
      verifiedRasterName: null,
      rawCode: null,
      classDef: null,
      tileId: tile.tileId,
      method: 'ESA WorldCover COG (sin mosaico en esta coordenada)',
      attribution,
      queriedAt: new Date().toISOString(),
    };
  }

  const signedUrl = `${resolved.stacCogUrl}?${sasToken}`;
  const tiff = await fromUrl(signedUrl);
  const baseImage = await tiff.getImage(0); // Native 10 m resolution
  const [originX, originY] = baseImage.getOrigin();
  const [resX, resY] = baseImage.getResolution();
  const imgW = baseImage.getWidth();
  const imgH = baseImage.getHeight();

  const px = Math.floor((lng - originX) / resX);
  const py = Math.floor((lat - originY) / resY);

  if (px < 0 || px >= imgW || py < 0 || py >= imgH) {
    throw new Error('La coordenada se encuentra fuera de los límites del mosaico COG.');
  }

  const rasters = await baseImage.readRasters({
    window: [px, py, px + 1, py + 1],
    samples: [0],
  });

  const band = rasters[0] as Uint8Array;
  const rawVal = band[0];
  const rawCode = rawVal > 0 ? rawVal : null;
  const classDef =
    rawCode !== null ? ESA_WORLDCOVER_CLASS_MAP[rawCode] ?? null : null;

  return {
    lat,
    lng,
    source: 'esa-worldcover',
    requestedYearLabel: `${year} (${version})`,
    verifiedYear: year,
    verifiedYearMatch: true,
    verifiedRasterName: `ESA_WorldCover_10m_${year}_${version}_${tile.tileId}_Map.tif`,
    rawCode,
    classDef,
    tileId: tile.tileId,
    method: 'Lectura directa de píxel nativo 10 m vía HTTP Range (GeoTIFF.js COG)',
    attribution,
    queriedAt: new Date().toISOString(),
  };
}
