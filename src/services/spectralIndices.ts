import { fromBlob, fromUrl } from 'geotiff';
import proj4 from 'proj4';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  sampleSpectralColorRamp,
  SPECTRAL_INDEX_MAP,
} from '../config/spectralIndices';
import {
  computeRowGeodeticPixelAreasM2,
  RASTER_NODATA,
} from './analysisService';
import type { RasterSnapshot } from '../types/analysis';
import type { InegiVectorFeature } from '../types/mexicoVegetation';
import {
  fetchWithTimeout,
  RASTER_HTTP_TIMEOUT_MS,
  validateHttpUrl,
} from '../utils/http';
import {
  formatCategoryLabelWithCode,
  isOfficialThematicCode,
} from '../utils/thematicCode';
import type {
  SingleDateSpectralIndexId,
  SpectralAreaStats,
  SpectralAvailabilityInfo,
  SpectralBandName,
  SpectralComparisonResult,
  SpectralCompositeReducer,
  SpectralHistogramBin,
  SpectralIndexId,
  SpectralPointQuery,
  SpectralRasterLayer,
  SpectralRenderedOverlay,
  SpectralZonalStatRow,
  SpectralZonalStatsResult,
} from '../types/spectral';

const S2_STAC_ITEMS_URL =
  'https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-2-l2a/items';
const S2_SAS_TOKEN_URL =
  'https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a';

const MAX_SCENES_FOR_COMPOSITE = 4;
const MAX_GRID_DIM_10M = 280;
const MAX_GRID_DIM_20M = 220;

let cachedS2Sas: { token: string; expiresAt: number } | null = null;

function getUtmProj4(epsg: number): string {
  const isSouth = epsg >= 32700 && epsg <= 32760;
  const zone = isSouth ? epsg - 32700 : epsg - 32600;
  return `+proj=utm +zone=${zone} ${isSouth ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
}

async function getS2SasToken(signal?: AbortSignal): Promise<string> {
  if (cachedS2Sas && Date.now() < cachedS2Sas.expiresAt) {
    return cachedS2Sas.token;
  }
  const res = await fetchWithTimeout(
    S2_SAS_TOKEN_URL,
    { signal },
    {
      timeoutMs: 18_000,
      contextLabel: 'Microsoft Planetary Computer (token SAS Sentinel-2)',
    }
  );
  if (!res.ok) {
    throw new Error(
      `No se pudo obtener el token público de lectura COG de Sentinel-2 L2A (HTTP ${res.status}).`
    );
  }
  const data = (await res.json()) as { token?: string; 'msft:expiry'?: string };
  if (!data.token) {
    throw new Error('Respuesta inválida del servicio público de acceso COG.');
  }
  const expiryMs = data['msft:expiry']
    ? Date.parse(data['msft:expiry']) - 120_000
    : Date.now() + 20 * 60_000;
  cachedS2Sas = {
    token: data.token,
    expiresAt: Math.max(Date.now() + 60_000, expiryMs),
  };
  return data.token;
}

/**
 * Converts Sentinel-2 L2A digital number to surface reflectance [0..1.5],
 * accounting for ESA Processing Baseline >= 04.00 (-1000 BOA offset)
 * to match COPERNICUS/S2_SR_HARMONIZED radiometrically.
 */
export function convertS2DnToReflectance(
  dn: number,
  processingBaseline: number
): number {
  if (!Number.isFinite(dn) || dn <= 0) return Number.NaN;
  const adjusted = processingBaseline >= 4.0 ? dn - 1000 : dn;
  const refl = adjusted / 10_000;
  if (refl < -0.05 || refl > 1.6) return Number.NaN;
  return Math.max(0, refl);
}

/**
 * Exact mathematical computation of the 7 single-date Sentinel-2 spectral indices
 * from surface reflectance values [0..1]. Returns NaN when inputs are invalid or denominator ≈ 0.
 */
export function computeSpectralIndexFromReflectance(
  indexId: SingleDateSpectralIndexId,
  bands: Partial<Record<SpectralBandName, number>>
): number {
  const b2 = bands.B2 ?? Number.NaN;
  const b3 = bands.B3 ?? Number.NaN;
  const b4 = bands.B4 ?? Number.NaN;
  const b8 = bands.B8 ?? Number.NaN;
  const b8a = bands.B8A ?? Number.NaN;
  const b11 = bands.B11 ?? Number.NaN;
  const b12 = bands.B12 ?? Number.NaN;

  let val = Number.NaN;

  switch (indexId) {
    case 'NDVI': {
      const denom = b8 + b4;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (b8 - b4) / denom;
      break;
    }
    case 'EVI': {
      // EVI = 2.5 * (B8 - B4) / (B8 + 6 * B4 - 7.5 * B2 + 1)
      const denom = b8 + 6 * b4 - 7.5 * b2 + 1;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (2.5 * (b8 - b4)) / denom;
      break;
    }
    case 'SAVI': {
      // SAVI = 1.5 * (B8 - B4) / (B8 + B4 + 0.5)
      const denom = b8 + b4 + 0.5;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (1.5 * (b8 - b4)) / denom;
      break;
    }
    case 'GNDVI': {
      const denom = b8 + b3;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (b8 - b3) / denom;
      break;
    }
    case 'NDMI': {
      const denom = b8a + b11;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (b8a - b11) / denom;
      break;
    }
    case 'NBR': {
      const denom = b8a + b12;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (b8a - b12) / denom;
      break;
    }
    case 'MNDWI': {
      const denom = b3 + b11;
      if (Math.abs(denom) < 1e-6) return Number.NaN;
      val = (b3 - b11) / denom;
      break;
    }
  }

  if (!Number.isFinite(val)) return Number.NaN;
  const def = SPECTRAL_INDEX_MAP[indexId];
  if (val < def.physicalRangeMin - 0.5 || val > def.physicalRangeMax + 0.5) {
    return Number.NaN;
  }
  return Math.max(def.physicalRangeMin, Math.min(def.physicalRangeMax, val));
}

interface S2StacFeature {
  id: string;
  properties: {
    datetime: string;
    'eo:cloud_cover'?: number;
    'proj:epsg'?: number;
    's2:processing_baseline'?: string;
  };
  assets: Record<string, { href?: string }>;
}

/**
 * Checks real Sentinel-2 L2A scene availability via Planetary Computer STAC for the active AOI & date range.
 */
export async function checkSentinel2StacAvailability(params: {
  feature: Feature<Polygon | MultiPolygon>;
  startDate: string;
  endDate: string;
  periodLabel: string;
  maxCloudPct: number;
  signal?: AbortSignal;
}): Promise<SpectralAvailabilityInfo> {
  const { feature, startDate, endDate, periodLabel, maxCloudPct, signal } =
    params;
  const [west, south, east, north] = turf.bbox(feature);

  const query = new URLSearchParams({
    bbox: `${west},${south},${east},${north}`,
    datetime: `${startDate}T00:00:00Z/${endDate}T23:59:59Z`,
    limit: '50',
  });

  const res = await fetchWithTimeout(
    `${S2_STAC_ITEMS_URL}?${query.toString()}`,
    { signal },
    {
      timeoutMs: 20_000,
      contextLabel: 'catálogo STAC Sentinel-2 L2A',
    }
  );
  if (!res.ok) {
    throw new Error(
      `No se pudo consultar el catálogo STAC de Sentinel-2 L2A (HTTP ${res.status}).`
    );
  }
  const data = (await res.json()) as { features?: S2StacFeature[] };
  const all = data.features ?? [];
  const filtered = all.filter(
    (f) => (f.properties['eo:cloud_cover'] ?? 100) <= maxCloudPct
  );

  const dates = filtered
    .map((f) => f.properties.datetime.slice(0, 10))
    .sort();
  const clouds = filtered
    .map((f) => f.properties['eo:cloud_cover'])
    .filter((v): v is number => typeof v === 'number');

  return {
    source: 'stac-cog',
    periodLabel,
    startDate,
    endDate,
    sceneCount: filtered.length,
    minCloudPct: clouds.length > 0 ? Math.min(...clouds) : null,
    firstSceneDate: dates[0] ?? null,
    lastSceneDate: dates[dates.length - 1] ?? null,
    note:
      filtered.length > 0
        ? `${filtered.length} escenas Sentinel-2 L2A reales con ≤${maxCloudPct}% de nubosidad (de ${all.length} totales en la ventana). Se aplica máscara de nubes y sombras SCL.`
        : `No se encontraron escenas Sentinel-2 L2A con ≤${maxCloudPct}% de nubosidad en este periodo (${all.length} escenas totales con mayor cobertura nubosa). Amplíe el rango temporal o el umbral de nubosidad.`,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Selects an overview whose resolution is no coarser than the target meter step
 * so HTTP Range downloads stay lightweight while respecting 10 m / 20 m fidelity.
 */
async function selectCogOverviewMeters(
  tiff: Awaited<ReturnType<typeof fromUrl>>,
  targetStepM: number
) {
  const count = await tiff.getImageCount();
  let chosen = await tiff.getImage(0);
  for (let i = 1; i < count; i++) {
    const cand = await tiff.getImage(i);
    try {
      const [rx, ry] = cand.getResolution();
      if (Math.abs(rx) <= targetStepM * 1.15 && Math.abs(ry) <= targetStepM * 1.15) {
        chosen = cand;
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
 * Fetches real Sentinel-2 L2A Cloud Optimized GeoTIFF bands via HTTP Range,
 * converts DN to harmonized surface reflectance [0..1] (PB >= 04.00 -1000 offset),
 * masks clouds/shadows via SCL (classes 0,1,3,8,9,10), aggregates median/mean composite,
 * and computes the requested spectral index strictly respecting 10 m vs 20 m native resolution.
 */
export async function fetchSentinel2StacComposite(params: {
  feature: Feature<Polygon | MultiPolygon>;
  indexId: SingleDateSpectralIndexId;
  startDate: string;
  endDate: string;
  periodLabel: string;
  reducer: SpectralCompositeReducer;
  maxCloudPct: number;
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}): Promise<SpectralRasterLayer> {
  const {
    feature,
    indexId,
    startDate,
    endDate,
    periodLabel,
    reducer,
    maxCloudPct,
    onProgress,
    signal,
  } = params;

  const def = SPECTRAL_INDEX_MAP[indexId];
  const aoiBbox = turf.bbox(feature) as [number, number, number, number];
  const [west, south, east, north] = aoiBbox;

  onProgress?.('Consultando escenas reales Sentinel-2 L2A en catálogo STAC…');

  const stacQuery = new URLSearchParams({
    bbox: `${west},${south},${east},${north}`,
    datetime: `${startDate}T00:00:00Z/${endDate}T23:59:59Z`,
    limit: '40',
  });

  const [stacRes, sasToken] = await Promise.all([
    fetchWithTimeout(
      `${S2_STAC_ITEMS_URL}?${stacQuery.toString()}`,
      { signal },
      {
        timeoutMs: 20_000,
        contextLabel: 'catálogo STAC Sentinel-2 L2A',
      }
    ),
    getS2SasToken(signal),
  ]);

  if (!stacRes.ok) {
    throw new Error(
      `No fue posible consultar el catálogo STAC de Sentinel-2 L2A (HTTP ${stacRes.status}).`
    );
  }

  const stacJson = (await stacRes.json()) as { features?: S2StacFeature[] };
  const candidates = (stacJson.features ?? [])
    .filter((f) => {
      const cc = f.properties['eo:cloud_cover'] ?? 100;
      const epsg = f.properties['proj:epsg'];
      return cc <= maxCloudPct && typeof epsg === 'number' && epsg >= 32601 && epsg <= 32760;
    })
    .sort(
      (a, b) =>
        (a.properties['eo:cloud_cover'] ?? 100) -
        (b.properties['eo:cloud_cover'] ?? 100)
    );

  if (candidates.length === 0) {
    throw new Error(
      `No hay escenas Sentinel-2 L2A disponibles con ≤${maxCloudPct}% de nubosidad entre ${startDate} y ${endDate}. Pruebe ampliando la ventana temporal o el porcentaje máximo de nubosidad.`
    );
  }

  // Deduplicate by acquisition date to maximize cloud-free diversity, up to 4 clearest scenes
  const chosenScenes: S2StacFeature[] = [];
  const seenDays = new Set<string>();
  for (const scene of candidates) {
    const day = scene.properties.datetime.slice(0, 10);
    if (seenDays.has(day) && chosenScenes.length >= 2) continue;
    seenDays.add(day);
    chosenScenes.push(scene);
    if (chosenScenes.length >= MAX_SCENES_FOR_COMPOSITE) break;
  }

  // Build WGS84 output grid respecting minimum native resolution (10 m vs 20 m)
  const midLatRad = (((south + north) / 2) * Math.PI) / 180;
  const spanM_X = Math.max(20, (east - west) * 111_320 * Math.cos(midLatRad));
  const spanM_Y = Math.max(20, (north - south) * 111_320);

  const nativeResM = def.effectiveResolutionM;
  const maxDim = nativeResM === 10 ? MAX_GRID_DIM_10M : MAX_GRID_DIM_20M;
  const naturalW = Math.max(1, Math.round(spanM_X / nativeResM));
  const naturalH = Math.max(1, Math.round(spanM_Y / nativeResM));
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));

  const outWidth = Math.max(16, Math.round(naturalW * scale));
  const outHeight = Math.max(16, Math.round(naturalH * scale));
  const effectivePixelStepM = Math.max(
    nativeResM,
    Math.round(Math.max(spanM_X / outWidth, spanM_Y / outHeight))
  );

  const stepLng = (east - west) / outWidth;
  const stepLat = (north - south) / outHeight;
  const totalPx = outWidth * outHeight;

  // Precompute AOI polygon mask once on WGS84 grid
  const insideAoi = new Uint8Array(totalPx);
  for (let r = 0; r < outHeight; r++) {
    const lat = north - (r + 0.5) * stepLat;
    for (let c = 0; c < outWidth; c++) {
      const lng = west + (c + 0.5) * stepLng;
      if (turf.booleanPointInPolygon([lng, lat], feature)) {
        insideAoi[r * outWidth + c] = 1;
      }
    }
  }

  // Per-pixel scene stacks for median/mean composite on required bands
  const reqBands = def.requiredBands;
  const sceneBandStacks: Record<SpectralBandName, Float32Array[]> = {
    B2: [],
    B3: [],
    B4: [],
    B8: [],
    B8A: [],
    B11: [],
    B12: [],
  };

  let scenesSucceeded = 0;

  for (let sIdx = 0; sIdx < chosenScenes.length; sIdx++) {
    if (signal?.aborted) {
      throw new DOMException('Operación cancelada', 'AbortError');
    }
    const scene = chosenScenes[sIdx];
    const epsg = scene.properties['proj:epsg']!;
    const baseline = Number.parseFloat(
      scene.properties['s2:processing_baseline'] ?? '04.00'
    );
    const utmProj = getUtmProj4(epsg);
    const dateShort = scene.properties.datetime.slice(0, 10);

    onProgress?.(
      `Leyendo bandas COG (${reqBands.map((b) => b.band).join(', ')}, SCL) de escena ${sIdx + 1}/${chosenScenes.length} (${dateShort})…`
    );

    // Project 4 AOI corners to scene UTM to determine tight read window
    const cornersUtm = [
      proj4('EPSG:4326', utmProj, [west, south]),
      proj4('EPSG:4326', utmProj, [east, south]),
      proj4('EPSG:4326', utmProj, [west, north]),
      proj4('EPSG:4326', utmProj, [east, north]),
    ];
    const utmMinX = Math.min(...cornersUtm.map((p) => p[0]));
    const utmMaxX = Math.max(...cornersUtm.map((p) => p[0]));
    const utmMinY = Math.min(...cornersUtm.map((p) => p[1]));
    const utmMaxY = Math.max(...cornersUtm.map((p) => p[1]));

    const readUtmAssetWindow = async (
      assetKey: string,
      targetMeters: number,
      resample: 'nearest' | 'bilinear'
    ): Promise<{
      data: ArrayLike<number>;
      w: number;
      h: number;
      winMinX: number;
      winMaxX: number;
      winMinY: number;
      winMaxY: number;
    } | null> => {
      const href = scene.assets[assetKey]?.href;
      if (!href) return null;
      const tiff = await fromUrl(`${href}?${sasToken}`);
      const img = await selectCogOverviewMeters(tiff, targetMeters);
      const [ox, oy] = img.getOrigin();
      const [rx, ry] = img.getResolution(); // ry is negative
      const imgW = img.getWidth();
      const imgH = img.getHeight();

      const px0 = Math.max(0, Math.floor((utmMinX - ox) / rx) - 1);
      const px1 = Math.min(imgW, Math.ceil((utmMaxX - ox) / rx) + 1);
      const py0 = Math.max(0, Math.floor((utmMaxY - oy) / ry) - 1);
      const py1 = Math.min(imgH, Math.ceil((utmMinY - oy) / ry) + 1);

      if (px1 <= px0 || py1 <= py0) return null;

      const winW = px1 - px0;
      const winH = py1 - py0;
      const sampleScale = Math.min(1, 360 / Math.max(winW, winH));
      const readW = Math.max(2, Math.round(winW * sampleScale));
      const readH = Math.max(2, Math.round(winH * sampleScale));

      const rasters = await img.readRasters({
        window: [px0, py0, px1, py1],
        width: readW,
        height: readH,
        resampleMethod: resample,
        samples: [0],
      });

      const winMinX = ox + px0 * rx;
      const winMaxX = ox + px1 * rx;
      const winMaxY = oy + py0 * ry;
      const winMinY = oy + py1 * ry;

      return {
        data: rasters[0] as ArrayLike<number>,
        w: readW,
        h: readH,
        winMinX,
        winMaxX,
        winMinY,
        winMaxY,
      };
    };

    try {
      // Read SCL (20m cloud/shadow mask) + required spectral bands in parallel
      const [sclWin, ...bandWins] = await Promise.all([
        readUtmAssetWindow('SCL', Math.max(20, effectivePixelStepM), 'nearest'),
        ...reqBands.map((req) =>
          readUtmAssetWindow(
            req.stacAssetKey,
            Math.max(nativeResM, effectivePixelStepM),
            // If MNDWI resamples 10m B3 to 20m grid, use bilinear aggregation
            req.nativeResolutionM < nativeResM ? 'bilinear' : 'nearest'
          )
        ),
      ]);

      if (bandWins.some((bw) => bw === null)) continue;

      const sceneBuffers: Partial<Record<SpectralBandName, Float32Array>> = {};
      for (const req of reqBands) {
        const arr = new Float32Array(totalPx);
        arr.fill(Number.NaN);
        sceneBuffers[req.band] = arr;
      }

      // Sample onto common WGS84 grid with SCL cloud/shadow masking
      for (let r = 0; r < outHeight; r++) {
        const lat = north - (r + 0.5) * stepLat;
        for (let c = 0; c < outWidth; c++) {
          const idx = r * outWidth + c;
          if (!insideAoi[idx]) continue;
          const lng = west + (c + 0.5) * stepLng;
          const [ux, uy] = proj4('EPSG:4326', utmProj, [lng, lat]);

          // Check SCL mask (0=NoData, 1=Saturated, 3=Cloud shadow, 8=Cloud med, 9=Cloud high, 10=Cirrus)
          if (sclWin) {
            const sc = Math.floor(
              ((ux - sclWin.winMinX) / (sclWin.winMaxX - sclWin.winMinX)) *
                sclWin.w
            );
            const sr = Math.floor(
              ((sclWin.winMaxY - uy) / (sclWin.winMaxY - sclWin.winMinY)) *
                sclWin.h
            );
            if (sc >= 0 && sc < sclWin.w && sr >= 0 && sr < sclWin.h) {
              const sclVal = sclWin.data[sr * sclWin.w + sc];
              if (
                sclVal === 0 ||
                sclVal === 1 ||
                sclVal === 3 ||
                sclVal === 8 ||
                sclVal === 9 ||
                sclVal === 10
              ) {
                continue;
              }
            }
          }

          for (let bIdx = 0; bIdx < reqBands.length; bIdx++) {
            const req = reqBands[bIdx];
            const bw = bandWins[bIdx]!;
            const bc = Math.floor(
              ((ux - bw.winMinX) / (bw.winMaxX - bw.winMinX)) * bw.w
            );
            const br = Math.floor(
              ((bw.winMaxY - uy) / (bw.winMaxY - bw.winMinY)) * bw.h
            );
            if (bc < 0 || bc >= bw.w || br < 0 || br >= bw.h) continue;
            const rawDn = bw.data[br * bw.w + bc];
            const refl = convertS2DnToReflectance(rawDn, baseline);
            if (Number.isFinite(refl)) {
              sceneBuffers[req.band]![idx] = refl;
            }
          }
        }
      }

      for (const req of reqBands) {
        sceneBandStacks[req.band].push(sceneBuffers[req.band]!);
      }
      scenesSucceeded++;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // Continue with remaining scenes if a single tile request fails
    }
  }

  if (scenesSucceeded === 0) {
    throw new Error(
      'No fue posible recuperar píxeles válidos desde las bandas COG de Sentinel-2 L2A para esta área y periodo.'
    );
  }

  // Aggregate per-pixel median or mean reflectance per band, then compute index
  const compositeBands: Partial<Record<SpectralBandName, Float32Array>> = {};
  for (const req of reqBands) {
    const stack = sceneBandStacks[req.band];
    const out = new Float32Array(totalPx);
    out.fill(Number.NaN);
    const scratch: number[] = [];

    for (let i = 0; i < totalPx; i++) {
      if (!insideAoi[i]) continue;
      scratch.length = 0;
      for (let s = 0; s < stack.length; s++) {
        const v = stack[s][i];
        if (Number.isFinite(v)) scratch.push(v);
      }
      if (scratch.length === 0) continue;
      if (reducer === 'mean') {
        let sum = 0;
        for (let k = 0; k < scratch.length; k++) sum += scratch[k];
        out[i] = sum / scratch.length;
      } else {
        scratch.sort((a, b) => a - b);
        const mid = Math.floor(scratch.length / 2);
        out[i] =
          scratch.length % 2 === 1
            ? scratch[mid]
            : (scratch[mid - 1] + scratch[mid]) / 2;
      }
    }
    compositeBands[req.band] = out;
  }

  const indexValues = new Float32Array(totalPx);
  indexValues.fill(Number.NaN);
  let validCount = 0;

  for (let i = 0; i < totalPx; i++) {
    if (!insideAoi[i]) continue;
    const pxBands: Partial<Record<SpectralBandName, number>> = {};
    for (const req of reqBands) {
      pxBands[req.band] = compositeBands[req.band]![i];
    }
    const val = computeSpectralIndexFromReflectance(indexId, pxBands);
    if (Number.isFinite(val)) {
      indexValues[i] = val;
      validCount++;
    }
  }

  if (validCount === 0) {
    throw new Error(
      'Todos los píxeles del área de estudio resultaron enmascarados por nubes/sombras (SCL) o sin datos en el periodo seleccionado.'
    );
  }

  return {
    id: `s2-cog-${indexId}-${startDate}-${endDate}-${Date.now()}`,
    label: `${indexId} · ${periodLabel}`,
    indexId,
    periodStart: startDate,
    periodEnd: endDate,
    dateLabel: periodLabel,
    sourceOrigin: 'stac-s2-cog',
    collectionLabel: 'Sentinel-2 L2A (STAC COG · armonizado PB≥04.00)',
    cloudMaskMethod: `SCL (clases 0, 1, 3, 8, 9, 10 enmascaradas) · ${
      reducer === 'median' ? 'Mediana' : 'Media'
    }`,
    scenesUsedCount: scenesSucceeded,
    effectiveResolutionM: def.effectiveResolutionM,
    resamplingDocumented: `${def.resamplingDocumentation} Muestreo visual/analítico en malla ~${effectivePixelStepM} m (base nativa ${def.effectiveResolutionM} m).`,
    reflectanceConverted: true,
    width: outWidth,
    height: outHeight,
    bbox: aoiBbox,
    values: indexValues,
    reflectanceBands: compositeBands,
    clippedToStudyArea: true,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Authorized GEE Backend client for COPERNICUS/S2_SR_HARMONIZED + Cloud Score+.
 * Ephemeral session token is transmitted only via Authorization header and never persisted.
 */
export async function querySpectralGeeBackendAvailability(params: {
  backendUrl: string;
  sessionToken: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  startDate: string;
  endDate: string;
  periodLabel: string;
  cloudScoreThreshold: number;
  signal?: AbortSignal;
}): Promise<SpectralAvailabilityInfo> {
  const base = validateHttpUrl(params.backendUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.sessionToken.trim()) {
    headers.Authorization = `Bearer ${params.sessionToken.trim()}`;
  }

  const res = await fetchWithTimeout(
    `${base}/spectral-indices/availability`,
    {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        collection: 'COPERNICUS/S2_SR_HARMONIZED',
        cloudMaskProduct: 'GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED',
        cloudScoreThreshold: params.cloudScoreThreshold,
        startDate: params.startDate,
        endDate: params.endDate,
        geometry: params.studyAreaFeature.geometry,
      }),
    },
    {
      timeoutMs: 25_000,
      contextLabel: 'el backend autorizado de Earth Engine (disponibilidad Sentinel-2)',
    }
  );

  if (!res.ok) {
    throw new Error(
      `El backend autorizado de Earth Engine respondió HTTP ${res.status}. Verifique el endpoint y las credenciales de sesión.`
    );
  }

  const data = (await res.json()) as {
    sceneCount?: number;
    firstSceneDate?: string | null;
    lastSceneDate?: string | null;
    note?: string;
  };

  return {
    source: 'gee-backend',
    periodLabel: params.periodLabel,
    startDate: params.startDate,
    endDate: params.endDate,
    sceneCount: Number(data.sceneCount ?? 0),
    minCloudPct: null,
    firstSceneDate: data.firstSceneDate ?? null,
    lastSceneDate: data.lastSceneDate ?? null,
    note:
      data.note ??
      `Disponibilidad real en COPERNICUS/S2_SR_HARMONIZED con máscara Cloud Score+ (cs_cdf ≥ ${params.cloudScoreThreshold.toFixed(2)}).`,
    checkedAt: new Date().toISOString(),
  };
}

export async function requestSpectralGeeBackendComposite(params: {
  backendUrl: string;
  sessionToken: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  indexId: SpectralIndexId;
  startDate: string;
  endDate: string;
  preStartDate?: string;
  preEndDate?: string;
  postStartDate?: string;
  postEndDate?: string;
  periodLabel: string;
  reducer: SpectralCompositeReducer;
  cloudScoreThreshold: number;
  signal?: AbortSignal;
}): Promise<SpectralRasterLayer> {
  const base = validateHttpUrl(params.backendUrl).replace(/\/+$/, '');
  const def = SPECTRAL_INDEX_MAP[params.indexId];
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.sessionToken.trim()) {
    headers.Authorization = `Bearer ${params.sessionToken.trim()}`;
  }

  const res = await fetchWithTimeout(
    `${base}/spectral-indices/composite`,
    {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        collection: 'COPERNICUS/S2_SR_HARMONIZED',
        cloudMaskProduct: 'GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED',
        cloudScoreThreshold: params.cloudScoreThreshold,
        indexId: params.indexId,
        scaleMeters: def.effectiveResolutionM,
        reducer: params.reducer,
        startDate: params.startDate,
        endDate: params.endDate,
        preStartDate: params.preStartDate,
        preEndDate: params.preEndDate,
        postStartDate: params.postStartDate,
        postEndDate: params.postEndDate,
        geometry: params.studyAreaFeature.geometry,
      }),
    },
    {
      timeoutMs: RASTER_HTTP_TIMEOUT_MS,
      contextLabel: 'el backend autorizado de Earth Engine (composición espectral)',
    }
  );

  if (!res.ok) {
    throw new Error(
      `El backend autorizado de Earth Engine respondió HTTP ${res.status} al generar ${params.indexId}.`
    );
  }

  const data = (await res.json()) as {
    geotiffUrl?: string;
    sceneCount?: number | null;
  };
  if (!data.geotiffUrl) {
    throw new Error(
      'El backend autorizado no devolvió una URL GeoTIFF (geotiffUrl) para el índice espectral.'
    );
  }

  const layer = await loadLocalSpectralGeoTiff({
    source: data.geotiffUrl,
    indexId: params.indexId,
    label: `${params.indexId} · ${params.periodLabel}`,
    periodStart: params.startDate,
    periodEnd: params.endDate,
    mode: 'single-index',
    convertDnToReflectanceFlag: false,
    studyAreaFeature: params.studyAreaFeature,
    clipToStudyArea: true,
  });

  return {
    ...layer,
    sourceOrigin: 'gee-backend',
    collectionLabel: 'COPERNICUS/S2_SR_HARMONIZED (GEE autorizado)',
    cloudMaskMethod: `Cloud Score+ (cs_cdf ≥ ${params.cloudScoreThreshold.toFixed(2)}) · ${
      params.reducer === 'median' ? 'Mediana' : 'Media'
    }`,
    scenesUsedCount: data.sceneCount ?? null,
  };
}

/**
 * Loads a local (or public HTTPS) pre-processed GeoTIFF:
 * - 'single-index': pre-computed Float32 or scaled Int16 (÷10000) spectral index
 * - 'multiband-s2': multi-band Sentinel-2 stack (7 bands [B2,B3,B4,B8,B8A,B11,B12] or 4 bands [B2,B3,B4,B8])
 *   with automatic or forced DN → Reflectance (÷10000) scaling before computing the selected index.
 */
export async function loadLocalSpectralGeoTiff(params: {
  source: File | string;
  indexId: SpectralIndexId;
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  mode: 'single-index' | 'multiband-s2';
  convertDnToReflectanceFlag: boolean;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  clipToStudyArea: boolean;
}): Promise<SpectralRasterLayer> {
  const {
    source,
    indexId,
    label,
    periodStart,
    periodEnd,
    mode,
    convertDnToReflectanceFlag,
    studyAreaFeature,
    clipToStudyArea,
  } = params;

  const def = SPECTRAL_INDEX_MAP[indexId];
  const tiff =
    typeof source === 'string' ? await fromUrl(source) : await fromBlob(source);
  const image = await tiff.getImage(0);

  const nativeW = image.getWidth();
  const nativeH = image.getHeight();
  const samplesPerPixel = image.getSamplesPerPixel();
  const gdalNodata = image.getGDALNoData();

  let rawBbox: number[];
  try {
    rawBbox = image.getBoundingBox();
  } catch {
    throw new Error(
      'El GeoTIFF no contiene metadatos espaciales válidos (ModelPixelScale / ModelTiepoint).'
    );
  }

  if (
    rawBbox.length !== 4 ||
    rawBbox.some((v) => !Number.isFinite(v)) ||
    Math.abs(rawBbox[0]) > 180.01 ||
    Math.abs(rawBbox[2]) > 180.01 ||
    Math.abs(rawBbox[1]) > 90.01 ||
    Math.abs(rawBbox[3]) > 90.01
  ) {
    throw new Error(
      'El GeoTIFF no está en coordenadas geográficas WGS84 (EPSG:4326). Reproyéctelo a EPSG:4326 antes de importarlo.'
    );
  }

  const bbox: [number, number, number, number] = [
    Math.max(-180, rawBbox[0]),
    Math.max(-90, rawBbox[1]),
    Math.min(180, rawBbox[2]),
    Math.min(90, rawBbox[3]),
  ];

  const maxDim = def.effectiveResolutionM === 10 ? 360 : 280;
  const scale = Math.min(1, maxDim / Math.max(nativeW, nativeH));
  const outW = Math.max(1, Math.round(nativeW * scale));
  const outH = Math.max(1, Math.round(nativeH * scale));

  const rasters = await image.readRasters({
    width: outW,
    height: outH,
    resampleMethod: 'nearest',
  });

  const [west, south, east, north] = bbox;
  const stepLng = (east - west) / outW;
  const stepLat = (north - south) / outH;
  const totalPx = outW * outH;

  const shouldClip = Boolean(
    clipToStudyArea &&
      studyAreaFeature &&
      turf.booleanIntersects(turf.bboxPolygon(bbox), studyAreaFeature)
  );

  const values = new Float32Array(totalPx);
  values.fill(Number.NaN);

  const isNodataVal = (v: number) =>
    !Number.isFinite(v) ||
    v <= -9000 ||
    (gdalNodata !== null && Math.abs(v - gdalNodata) < 1e-5);

  let reflectanceBands: Partial<Record<SpectralBandName, Float32Array>> | undefined;
  let reflectanceConverted = false;

  if (mode === 'multiband-s2' && samplesPerPixel >= 4 && indexId !== 'dNBR') {
    const bandOrder: SpectralBandName[] =
      samplesPerPixel >= 7
        ? ['B2', 'B3', 'B4', 'B8', 'B8A', 'B11', 'B12']
        : ['B2', 'B3', 'B4', 'B8'];

    const missing = def.requiredBands.filter(
      (req) => !bandOrder.includes(req.band)
    );
    if (missing.length > 0) {
      throw new Error(
        `El GeoTIFF multibanda tiene ${samplesPerPixel} bandas (${bandOrder.join(', ')}), pero ${indexId} requiere ${missing.map((m) => m.band).join(', ')}. Exporte las 7 bandas [B2, B3, B4, B8, B8A, B11, B12].`
      );
    }

    // Detect if DN values > 2.0 (uint16 scaled by 10000)
    const sampleBand = rasters[0] as ArrayLike<number>;
    let maxObserved = 0;
    for (let i = 0; i < Math.min(totalPx, 2000); i++) {
      const v = sampleBand[i];
      if (!isNodataVal(v) && v > maxObserved) maxObserved = v;
    }
    const scaleDivisor =
      convertDnToReflectanceFlag || maxObserved > 2.5 ? 10_000 : 1;
    reflectanceConverted = scaleDivisor > 1 || maxObserved <= 2.5;

    reflectanceBands = {};
    bandOrder.forEach((bName, bIdx) => {
      const src = rasters[bIdx] as ArrayLike<number>;
      const dst = new Float32Array(totalPx);
      dst.fill(Number.NaN);
      for (let i = 0; i < totalPx; i++) {
        const raw = src[i];
        if (isNodataVal(raw) || raw < 0) continue;
        dst[i] = raw / scaleDivisor;
      }
      reflectanceBands![bName] = dst;
    });

    for (let r = 0; r < outH; r++) {
      const lat = north - (r + 0.5) * stepLat;
      for (let c = 0; c < outW; c++) {
        const idx = r * outW + c;
        if (shouldClip && studyAreaFeature) {
          const lng = west + (c + 0.5) * stepLng;
          if (!turf.booleanPointInPolygon([lng, lat], studyAreaFeature)) {
            continue;
          }
        }
        const px: Partial<Record<SpectralBandName, number>> = {};
        for (const req of def.requiredBands) {
          px[req.band] = reflectanceBands[req.band]![idx];
        }
        values[idx] = computeSpectralIndexFromReflectance(indexId, px);
      }
    }
  } else {
    // Single-band pre-computed spectral index GeoTIFF
    const band0 = rasters[0] as ArrayLike<number>;
    let maxAbs = 0;
    for (let i = 0; i < Math.min(totalPx, 3000); i++) {
      const v = band0[i];
      if (!isNodataVal(v) && Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
    }
    const divisor = maxAbs > 5 ? 10_000 : 1;
    reflectanceConverted = true;

    for (let r = 0; r < outH; r++) {
      const lat = north - (r + 0.5) * stepLat;
      for (let c = 0; c < outW; c++) {
        const idx = r * outW + c;
        const raw = band0[idx];
        if (isNodataVal(raw)) continue;
        if (shouldClip && studyAreaFeature) {
          const lng = west + (c + 0.5) * stepLng;
          if (!turf.booleanPointInPolygon([lng, lat], studyAreaFeature)) {
            continue;
          }
        }
        const scaled = raw / divisor;
        if (scaled >= def.physicalRangeMin - 0.5 && scaled <= def.physicalRangeMax + 0.5) {
          values[idx] = scaled;
        }
      }
    }
  }

  let validCount = 0;
  for (let i = 0; i < totalPx; i++) {
    if (Number.isFinite(values[i])) validCount++;
  }
  if (validCount === 0) {
    throw new Error(
      'No se encontraron píxeles válidos del índice espectral dentro de la extensión o área de estudio.'
    );
  }

  return {
    id: `local-spec-${indexId}-${Date.now()}`,
    label,
    indexId,
    periodStart,
    periodEnd,
    dateLabel: periodStart && periodEnd ? `${periodStart} a ${periodEnd}` : label,
    sourceOrigin:
      mode === 'multiband-s2' ? 'local-multiband-geotiff' : 'local-index-geotiff',
    collectionLabel:
      typeof source === 'string'
        ? 'GeoTIFF remoto procesado'
        : `GeoTIFF local (${source.name})`,
    cloudMaskMethod: 'Máscara NoData preservada del archivo importado',
    scenesUsedCount: null,
    effectiveResolutionM: def.effectiveResolutionM,
    resamplingDocumented: `${def.resamplingDocumentation} Archivo importado (${nativeW} × ${nativeH} px).`,
    reflectanceConverted,
    width: outW,
    height: outH,
    bbox,
    values,
    reflectanceBands,
    clippedToStudyArea: shouldClip,
    loadedAt: new Date().toISOString(),
  };
}

function computeQuantilesAndStats(sorted: number[]): {
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
  p10: number;
  p90: number;
} {
  const n = sorted.length;
  if (n === 0) {
    return { mean: 0, median: 0, stdDev: 0, min: 0, max: 0, p10: 0, p90: 0 };
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let sqDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    sqDiff += d * d;
  }
  const stdDev = Math.sqrt(sqDiff / n);
  const quantile = (q: number) => {
    const idx = Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))));
    return sorted[idx];
  };
  return {
    mean,
    median: quantile(0.5),
    stdDev,
    min: sorted[0],
    max: sorted[n - 1],
    p10: quantile(0.1),
    p90: quantile(0.9),
  };
}

/**
 * Computes geodetic area, descriptive statistics, and a 20-bin histogram for a SpectralRasterLayer.
 */
export function computeSpectralAreaStats(
  layer: SpectralRasterLayer,
  totalAoiAreaHa: number | null
): SpectralAreaStats {
  const rowAreasM2 = computeRowGeodeticPixelAreasM2(
    layer.bbox,
    layer.width,
    layer.height
  );

  const validVals: number[] = [];
  let validM2 = 0;
  let nodataM2 = 0;

  for (let r = 0; r < layer.height; r++) {
    const pxArea = rowAreasM2[r];
    const rowOff = r * layer.width;
    for (let c = 0; c < layer.width; c++) {
      const v = layer.values[rowOff + c];
      if (!Number.isFinite(v)) {
        nodataM2 += pxArea;
        continue;
      }
      validVals.push(v);
      validM2 += pxArea;
    }
  }

  validVals.sort((a, b) => a - b);
  const summary = computeQuantilesAndStats(validVals);

  const validAreaHa = validM2 / 10_000;
  const validAreaSqKm = validM2 / 1_000_000;
  const refAoiHa =
    totalAoiAreaHa && totalAoiAreaHa > 0
      ? Math.max(totalAoiAreaHa, validAreaHa)
      : validAreaHa + nodataM2 / 10_000;
  const nodataAreaHa = Math.max(0, refAoiHa - validAreaHa);
  const nodataPctOfAoi =
    refAoiHa > 0 ? Math.min(100, (nodataAreaHa / refAoiHa) * 100) : 0;

  // Build 18-bin histogram across [min..max]
  const binCount = 18;
  const hMin = summary.min;
  const hMax = Math.max(summary.max, summary.min + 1e-4);
  const binWidth = (hMax - hMin) / binCount;

  const binPx = new Uint32Array(binCount);
  const binM2 = new Float64Array(binCount);

  for (let r = 0; r < layer.height; r++) {
    const pxArea = rowAreasM2[r];
    const rowOff = r * layer.width;
    for (let c = 0; c < layer.width; c++) {
      const v = layer.values[rowOff + c];
      if (!Number.isFinite(v)) continue;
      const bIdx = Math.min(
        binCount - 1,
        Math.max(0, Math.floor((v - hMin) / binWidth))
      );
      binPx[bIdx]++;
      binM2[bIdx] += pxArea;
    }
  }

  const histogram: SpectralHistogramBin[] = Array.from(
    { length: binCount },
    (_, i) => {
      const binStart = hMin + i * binWidth;
      const binEnd = binStart + binWidth;
      const binCenter = (binStart + binEnd) / 2;
      const areaHa = binM2[i] / 10_000;
      return {
        binStart,
        binEnd,
        binCenter,
        binLabel: binCenter.toFixed(2),
        pixelCount: binPx[i],
        areaHa,
        pctOfValid: validAreaHa > 0 ? (areaHa / validAreaHa) * 100 : 0,
      };
    }
  );

  return {
    layerId: layer.id,
    indexId: layer.indexId,
    validPixelCount: validVals.length,
    validAreaHa,
    validAreaSqKm,
    nodataAreaHa,
    nodataPctOfAoi,
    ...summary,
    histogram,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Renders a continuous Float32 SpectralRasterLayer through its scientific color ramp
 * strictly for visual cartographic overlay.
 */
export function renderSpectralLayerOverlay(
  layer: SpectralRasterLayer
): SpectralRenderedOverlay {
  const def = SPECTRAL_INDEX_MAP[layer.indexId];
  const { width, height, bbox, values } = layer;
  const bounds: [[number, number], [number, number]] = [
    [bbox[1], bbox[0]],
    [bbox[3], bbox[2]],
  ];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: '',
      bounds,
      displayMin: def.displayMin,
      displayMax: def.displayMax,
      key: `${layer.id}-empty`,
    };
  }

  ctx.imageSmoothingEnabled = false;
  const img = ctx.createImageData(width, height);
  const data = img.data;
  const span = Math.max(1e-6, def.displayMax - def.displayMin);

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const norm = (v - def.displayMin) / span;
    const [r, g, b] = sampleSpectralColorRamp(def.colorStops, norm);
    const off = i * 4;
    data[off] = r;
    data[off + 1] = g;
    data[off + 2] = b;
    data[off + 3] = 245;
  }

  ctx.putImageData(img, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds,
    displayMin: def.displayMin,
    displayMax: def.displayMax,
    key: `${layer.id}-${layer.indexId}`,
  };
}

/**
 * Point query on active SpectralRasterLayer returning exact pixel value and underlying band reflectances when available.
 */
export function inspectSpectralPoint(
  layer: SpectralRasterLayer,
  lat: number,
  lng: number
): SpectralPointQuery {
  const [west, south, east, north] = layer.bbox;
  const col = Math.floor(((lng - west) / (east - west)) * layer.width);
  const row = Math.floor(((north - lat) / (north - south)) * layer.height);

  let value: number | null = null;
  let bandReflectances: Partial<Record<SpectralBandName, number>> | null = null;

  if (col >= 0 && col < layer.width && row >= 0 && row < layer.height) {
    const idx = row * layer.width + col;
    const v = layer.values[idx];
    if (Number.isFinite(v)) {
      value = v;
      if (layer.reflectanceBands) {
        const refl: Partial<Record<SpectralBandName, number>> = {};
        let hasAny = false;
        (Object.keys(layer.reflectanceBands) as SpectralBandName[]).forEach(
          (b) => {
            const bv = layer.reflectanceBands![b]?.[idx];
            if (bv !== undefined && Number.isFinite(bv)) {
              refl[b] = bv;
              hasAny = true;
            }
          }
        );
        if (hasAny) bandReflectances = refl;
      }
    }
  }

  return {
    lat,
    lng,
    indexId: layer.indexId,
    value,
    effectiveResolutionM: layer.effectiveResolutionM,
    dateLabel: layer.dateLabel,
    collectionLabel: layer.collectionLabel,
    bandReflectances,
    queriedAt: new Date().toISOString(),
  };
}

/**
 * Computes two-date spectral difference on an aligned common grid:
 * - When both layers are NBR: dNBR = NBR_anterior - NBR_posterior (strictly 20 m)
 * - For all other indices: ΔÍndice = Posterior - Anterior
 */
export function computeSpectralDateComparison(
  preLayer: SpectralRasterLayer,
  postLayer: SpectralRasterLayer,
  totalAoiAreaHa: number | null
): SpectralComparisonResult {
  const west = Math.max(preLayer.bbox[0], postLayer.bbox[0]);
  const south = Math.max(preLayer.bbox[1], postLayer.bbox[1]);
  const east = Math.min(preLayer.bbox[2], postLayer.bbox[2]);
  const north = Math.min(preLayer.bbox[3], postLayer.bbox[3]);

  if (east <= west || north <= south) {
    throw new Error(
      'Las dos fechas seleccionadas no comparten extensión espacial común.'
    );
  }

  const commonBbox: [number, number, number, number] = [west, south, east, north];
  const stepX = Math.max(
    (preLayer.bbox[2] - preLayer.bbox[0]) / preLayer.width,
    (postLayer.bbox[2] - postLayer.bbox[0]) / postLayer.width
  );
  const stepY = Math.max(
    (preLayer.bbox[3] - preLayer.bbox[1]) / preLayer.height,
    (postLayer.bbox[3] - postLayer.bbox[1]) / postLayer.height
  );

  const w = Math.max(1, Math.min(300, Math.round((east - west) / stepX)));
  const h = Math.max(1, Math.min(300, Math.round((north - south) / stepY)));
  const diffVals = new Float32Array(w * h);
  diffVals.fill(Number.NaN);

  const isDnbr = preLayer.indexId === 'NBR' && postLayer.indexId === 'NBR';
  const outputIndexId: SpectralIndexId = isDnbr ? 'dNBR' : preLayer.indexId;
  const formulaUsed = isDnbr
    ? 'dNBR = NBR anterior − NBR posterior'
    : `Δ${preLayer.indexId} = Posterior − Anterior`;

  const dLng = (east - west) / w;
  const dLat = (north - south) / h;

  let sumPre = 0;
  let sumPost = 0;
  let sumDiff = 0;
  let count = 0;

  for (let r = 0; r < h; r++) {
    const lat = north - (r + 0.5) * dLat;
    const r1 = Math.min(
      preLayer.height - 1,
      Math.max(
        0,
        Math.floor(
          ((preLayer.bbox[3] - lat) / (preLayer.bbox[3] - preLayer.bbox[1])) *
            preLayer.height
        )
      )
    );
    const r2 = Math.min(
      postLayer.height - 1,
      Math.max(
        0,
        Math.floor(
          ((postLayer.bbox[3] - lat) / (postLayer.bbox[3] - postLayer.bbox[1])) *
            postLayer.height
        )
      )
    );
    for (let c = 0; c < w; c++) {
      const lng = west + (c + 0.5) * dLng;
      const c1 = Math.min(
        preLayer.width - 1,
        Math.max(
          0,
          Math.floor(
            ((lng - preLayer.bbox[0]) / (preLayer.bbox[2] - preLayer.bbox[0])) *
              preLayer.width
          )
        )
      );
      const c2 = Math.min(
        postLayer.width - 1,
        Math.max(
          0,
          Math.floor(
            ((lng - postLayer.bbox[0]) / (postLayer.bbox[2] - postLayer.bbox[0])) *
              postLayer.width
          )
        )
      );

      const v1 = preLayer.values[r1 * preLayer.width + c1];
      const v2 = postLayer.values[r2 * postLayer.width + c2];
      if (!Number.isFinite(v1) || !Number.isFinite(v2)) continue;

      const delta = isDnbr ? v1 - v2 : v2 - v1;
      diffVals[r * w + c] = delta;
      sumPre += v1;
      sumPost += v2;
      sumDiff += delta;
      count++;
    }
  }

  if (count === 0) {
    throw new Error(
      'No existen píxeles válidos simultáneos entre la fecha anterior y la posterior.'
    );
  }

  const effectiveRes: 10 | 20 =
    preLayer.effectiveResolutionM === 20 || postLayer.effectiveResolutionM === 20
      ? 20
      : 10;

  const diffLayer: SpectralRasterLayer = {
    id: `diff-${outputIndexId}-${Date.now()}`,
    label: isDnbr
      ? `dNBR (${preLayer.dateLabel} − ${postLayer.dateLabel})`
      : `Δ${preLayer.indexId} (${postLayer.dateLabel} − ${preLayer.dateLabel})`,
    indexId: outputIndexId,
    periodStart: preLayer.periodStart,
    periodEnd: postLayer.periodEnd,
    dateLabel: `${preLayer.dateLabel} vs ${postLayer.dateLabel}`,
    sourceOrigin: 'computed-diff',
    collectionLabel: `${preLayer.collectionLabel} (diferencia multitemporal)`,
    cloudMaskMethod: 'Intersección de píxeles válidos libres de nubes (T1 ∩ T2)',
    scenesUsedCount: null,
    effectiveResolutionM: effectiveRes,
    resamplingDocumented: `Cuadrícula común alineada (${w} × ${h} px) a resolución efectiva ${effectiveRes} m (${formulaUsed}).`,
    reflectanceConverted: true,
    width: w,
    height: h,
    bbox: commonBbox,
    values: diffVals,
    clippedToStudyArea: true,
    loadedAt: new Date().toISOString(),
  };

  const diffStats = computeSpectralAreaStats(diffLayer, totalAoiAreaHa);

  return {
    preLayerId: preLayer.id,
    postLayerId: postLayer.id,
    preLabel: preLayer.label,
    postLabel: postLayer.label,
    sourceIndexId: preLayer.indexId,
    outputIndexId,
    formulaUsed,
    diffLayer,
    diffStats,
    meanPre: sumPre / count,
    meanPost: sumPost / count,
    meanDiff: sumDiff / count,
  };
}

/**
 * Zonal statistics of a spectral index grouped by vegetation/land-cover class
 * from either a categorical RasterSnapshot (Esri S2 / ESA WorldCover / Dynamic World / GeoTIFF)
 * OR active INEGI USyV 1:250 000 vector polygons.
 */
export function computeSpectralZonalStatsFromRaster(
  layer: SpectralRasterLayer,
  snapshot: RasterSnapshot
): SpectralZonalStatsResult {
  const rowAreasM2 = computeRowGeodeticPixelAreasM2(
    layer.bbox,
    layer.width,
    layer.height
  );

  const [lWest, lSouth, lEast, lNorth] = layer.bbox;
  const lStepLng = (lEast - lWest) / layer.width;
  const lStepLat = (lNorth - lSouth) / layer.height;

  const [sWest, sSouth, sEast, sNorth] = snapshot.bbox;
  const sSpanX = sEast - sWest;
  const sSpanY = sNorth - sSouth;

  const classMap = new Map(snapshot.classes.map((c) => [c.code, c]));
  const buckets = new Map<
    number,
    { values: number[]; areaM2: number; name: string; color: string }
  >();

  for (let r = 0; r < layer.height; r++) {
    const lat = lNorth - (r + 0.5) * lStepLat;
    if (lat < sSouth || lat > sNorth) continue;
    const sr = Math.min(
      snapshot.height - 1,
      Math.max(0, Math.floor(((sNorth - lat) / sSpanY) * snapshot.height))
    );
    const pxArea = rowAreasM2[r];
    const rowOff = r * layer.width;

    for (let c = 0; c < layer.width; c++) {
      const v = layer.values[rowOff + c];
      if (!Number.isFinite(v)) continue;
      const lng = lWest + (c + 0.5) * lStepLng;
      if (lng < sWest || lng > sEast) continue;
      const sc = Math.min(
        snapshot.width - 1,
        Math.max(0, Math.floor(((lng - sWest) / sSpanX) * snapshot.width))
      );
      const code = snapshot.values[sr * snapshot.width + sc];
      if (code === RASTER_NODATA) continue;
      const cls = classMap.get(code);
      if (!cls) continue;

      let b = buckets.get(code);
      if (!b) {
        b = { values: [], areaM2: 0, name: cls.nameEs, color: cls.color };
        buckets.set(code, b);
      }
      b.values.push(v);
      b.areaM2 += pxArea;
    }
  }

  const rows: SpectralZonalStatRow[] = Array.from(buckets.entries())
    .map(([code, b]) => {
      b.values.sort((a, x) => a - x);
      const st = computeQuantilesAndStats(b.values);
      return {
        categoryKey: String(code),
        categoryName: b.name,
        color: b.color,
        pixelCount: b.values.length,
        validAreaHa: b.areaM2 / 10_000,
        mean: st.mean,
        median: st.median,
        stdDev: st.stdDev,
        min: st.min,
        max: st.max,
      };
    })
    .sort((a, b) => b.validAreaHa - a.validAreaHa);

  return {
    vegetationSourceLabel: snapshot.label,
    indexId: layer.indexId,
    dateLabel: layer.dateLabel,
    rows,
    computedAt: new Date().toISOString(),
  };
}

export function computeSpectralZonalStatsFromInegi(
  layer: SpectralRasterLayer,
  features: InegiVectorFeature[],
  seriesLabel: string
): SpectralZonalStatsResult {
  const rowAreasM2 = computeRowGeodeticPixelAreasM2(
    layer.bbox,
    layer.width,
    layer.height
  );

  const [lWest, lSouth, lEast, lNorth] = layer.bbox;
  const lStepLng = (lEast - lWest) / layer.width;
  const lStepLat = (lNorth - lSouth) / layer.height;

  // Precompute feature bounding boxes for fast spatial pre-filtering
  const indexedFeatures = features.map((f) => ({
    feature: f,
    bbox: turf.bbox(f) as [number, number, number, number],
  }));

  const buckets = new Map<
    string,
    { values: number[]; areaM2: number; name: string }
  >();

  // Sample stride keeps vector point-in-polygon responsive even on large polygons
  const stride = layer.width * layer.height > 25_000 ? 2 : 1;
  const areaScale = stride * stride;

  for (let r = 0; r < layer.height; r += stride) {
    const lat = lNorth - (r + 0.5) * lStepLat;
    const pxArea = rowAreasM2[r] * areaScale;
    const rowOff = r * layer.width;

    for (let c = 0; c < layer.width; c += stride) {
      const v = layer.values[rowOff + c];
      if (!Number.isFinite(v)) continue;
      const lng = lWest + (c + 0.5) * lStepLng;

      for (let i = 0; i < indexedFeatures.length; i++) {
        const item = indexedFeatures[i];
        const [fw, fs, fe, fn] = item.bbox;
        if (lng < fw || lng > fe || lat < fs || lat > fn) continue;
        if (turf.booleanPointInPolygon([lng, lat], item.feature)) {
          const props = item.feature.properties;
          const key = `${props.originalCode}::${props.originalName}`;
          let b = buckets.get(key);
          if (!b) {
            b = {
              values: [],
              areaM2: 0,
              name: formatCategoryLabelWithCode(
                props.originalName,
                props.originalCode,
                isOfficialThematicCode(props.originalCode),
                'suffix'
              ),
            };
            buckets.set(key, b);
          }
          b.values.push(v);
          b.areaM2 += pxArea;
          break;
        }
      }
    }
  }

  const palette = [
    '#1B4332',
    '#2D6A4F',
    '#40916C',
    '#52B788',
    '#7A542E',
    '#A67C52',
    '#419BDF',
    '#D4A373',
  ];

  const rows: SpectralZonalStatRow[] = Array.from(buckets.entries())
    .map(([key, b], idx) => {
      b.values.sort((a, x) => a - x);
      const st = computeQuantilesAndStats(b.values);
      return {
        categoryKey: key,
        categoryName: b.name,
        color: palette[idx % palette.length],
        pixelCount: b.values.length,
        validAreaHa: b.areaM2 / 10_000,
        mean: st.mean,
        median: st.median,
        stdDev: st.stdDev,
        min: st.min,
        max: st.max,
      };
    })
    .sort((a, b) => b.validAreaHa - a.validAreaHa);

  return {
    vegetationSourceLabel: `INEGI USyV 1:250 000 (${seriesLabel})`,
    indexId: layer.indexId,
    dateLabel: layer.dateLabel,
    rows,
    computedAt: new Date().toISOString(),
  };
}

export function exportSpectralSummaryCsv(
  layer: SpectralRasterLayer,
  stats: SpectralAreaStats
): string {
  const metaRows = [
    ['indice', layer.indexId],
    ['periodo', `"${layer.dateLabel.replace(/"/g, '""')}"`],
    ['coleccion', `"${layer.collectionLabel.replace(/"/g, '""')}"`],
    ['resolucion_efectiva_m', String(layer.effectiveResolutionM)],
    ['mascara_nubes', `"${layer.cloudMaskMethod.replace(/"/g, '""')}"`],
    ['area_valida_ha', stats.validAreaHa.toFixed(4)],
    ['area_sin_datos_ha', stats.nodataAreaHa.toFixed(4)],
    ['media', stats.mean.toFixed(5)],
    ['mediana', stats.median.toFixed(5)],
    ['desviacion_estandar', stats.stdDev.toFixed(5)],
    ['minimo', stats.min.toFixed(5)],
    ['maximo', stats.max.toFixed(5)],
    ['percentil_10', stats.p10.toFixed(5)],
    ['percentil_90', stats.p90.toFixed(5)],
  ];
  const histHeader = [
    '',
    'HISTOGRAMA: bin_inicio,bin_fin,centro,area_ha,pct_valida',
  ];
  const histRows = stats.histogram.map((b) =>
    [
      b.binStart.toFixed(4),
      b.binEnd.toFixed(4),
      b.binCenter.toFixed(4),
      b.areaHa.toFixed(4),
      b.pctOfValid.toFixed(4),
    ].join(',')
  );

  return [
    'parametro,valor',
    ...metaRows.map((r) => r.join(',')),
    ...histHeader,
    ...histRows,
  ].join('\n');
}

export function exportSpectralZonalCsv(zonal: SpectralZonalStatsResult): string {
  const headers = [
    'categoria_vegetacion',
    'area_valida_ha',
    'media',
    'mediana',
    'desviacion_estandar',
    'minimo',
    'maximo',
    'pixeles_validos',
  ];
  const rows = zonal.rows.map((r) => [
    `"${r.categoryName.replace(/"/g, '""')}"`,
    r.validAreaHa.toFixed(4),
    r.mean.toFixed(5),
    r.median.toFixed(5),
    r.stdDev.toFixed(5),
    r.min.toFixed(5),
    r.max.toFixed(5),
    r.pixelCount,
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
