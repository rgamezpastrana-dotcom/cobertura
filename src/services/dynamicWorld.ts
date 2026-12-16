import { fromBlob, fromUrl } from 'geotiff';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import * as turf from '@turf/turf';
import {
  confidenceToRgb,
  DW_NODATA_CLASS,
  DYNAMIC_WORLD_BAND_TO_CODE,
  DYNAMIC_WORLD_CLASSES,
  DYNAMIC_WORLD_CLASS_MAP,
  validObsToRgb,
} from '../config/dynamicWorld';
import { fetchWithTimeout, RASTER_HTTP_TIMEOUT_MS } from '../utils/http';
import type {
  DynamicWorldAvailabilityResult,
  DynamicWorldClassStat,
  DynamicWorldComparisonResult,
  DynamicWorldComparisonRow,
  DynamicWorldCompositeMethod,
  DynamicWorldCsvStatsRecord,
  DynamicWorldDisplayLayer,
  DynamicWorldFrameStats,
  DynamicWorldPointInspection,
  DynamicWorldRasterFrame,
  DynamicWorldRenderedOverlay,
  DynamicWorldTransitionCell,
} from '../types/dynamicWorld';

const EARTH_RADIUS_M = 6371008.8; // IUGG mean Earth radius (consistent with WGS84 authalic area)
const MAX_GRID_DIM = 520;
const MAX_LOCAL_GEOTIFF_BYTES = 120 * 1024 * 1024; // 120 MB browser guard

/**
 * Computes true geodetic pixel area (in m²) for each row of a WGS84 geographic grid
 * using exact spherical zone area: A = R² · Δλ · |sin(φ_top) - sin(φ_bottom)|.
 * Never treats degrees as metric units.
 */
export function computeRowGeodeticPixelAreasM2(
  bbox: [number, number, number, number],
  width: number,
  height: number
): Float64Array {
  const [west, south, east, north] = bbox;
  const dLonRad = (((east - west) / width) * Math.PI) / 180;
  const stepLat = (north - south) / height;
  const areas = new Float64Array(height);

  for (let r = 0; r < height; r++) {
    const latTopRad = ((north - r * stepLat) * Math.PI) / 180;
    const latBotRad = ((north - (r + 1) * stepLat) * Math.PI) / 180;
    const area =
      EARTH_RADIUS_M *
      EARTH_RADIUS_M *
      Math.abs(dLonRad) *
      Math.abs(Math.sin(latTopRad) - Math.sin(latBotRad));
    areas[r] = area;
  }

  return areas;
}

function validateHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL proporcionada no es válida.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Solo se permiten URLs con protocolo https:// o http://.');
  }
  return parsed.toString();
}

function normalizeGeoTiffRasters(params: {
  rasters: ArrayLike<number>[];
  width: number;
  height: number;
  bbox: [number, number, number, number];
  nodataVal: number | null;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  clipToStudyArea: boolean;
}): {
  bandLayout: DynamicWorldRasterFrame['bandLayout'];
  labelData: Uint8Array;
  confidenceData: Float32Array | null;
  validObsData: Uint16Array | null;
  probBands: Float32Array[] | null;
  clipped: boolean;
} {
  const {
    rasters,
    width,
    height,
    bbox,
    nodataVal,
    studyAreaFeature,
    clipToStudyArea,
  } = params;

  const numBands = rasters.length;
  const totalPx = width * height;
  const labelData = new Uint8Array(totalPx);
  labelData.fill(DW_NODATA_CLASS);

  let confidenceData: Float32Array | null = null;
  let validObsData: Uint16Array | null = null;
  let probBands: Float32Array[] | null = null;
  let bandLayout: DynamicWorldRasterFrame['bandLayout'] = 'label-only';

  const isNoDataNumber = (v: number): boolean =>
    !Number.isFinite(v) ||
    (nodataVal !== null && Math.abs(v - nodataVal) < 1e-6);

  if (numBands >= 9) {
    // 9 probability bands (+ optional confidence & valid_obs)
    probBands = Array.from({ length: 9 }, () => new Float32Array(totalPx));
    confidenceData = new Float32Array(totalPx);
    confidenceData.fill(Number.NaN);

    const hasExplicitConf = numBands >= 10;
    const hasExplicitObs = numBands >= 11;
    if (hasExplicitObs) {
      validObsData = new Uint16Array(totalPx);
    }
    bandLayout = hasExplicitObs ? 'nine-probs-confidence-obs' : 'nine-probs';

    for (let i = 0; i < totalPx; i++) {
      let bestCode = DW_NODATA_CLASS;
      let bestProb = -1;
      let probSum = 0;
      let anyValid = false;

      for (let b = 0; b < 9; b++) {
        const raw = Number(rasters[b][i]);
        if (isNoDataNumber(raw) || raw < 0) {
          probBands[b][i] = Number.NaN;
        } else {
          const p = raw > 1.01 && raw <= 10000 ? raw / 10000 : raw;
          probBands[b][i] = p;
          probSum += p;
          anyValid = true;
          if (p > bestProb) {
            bestProb = p;
            bestCode = b;
          }
        }
      }

      if (hasExplicitObs && validObsData) {
        const obsRaw = Number(rasters[10][i]);
        validObsData[i] =
          Number.isFinite(obsRaw) && obsRaw > 0 ? Math.round(obsRaw) : 0;
      }

      if (anyValid && probSum > 0 && bestCode <= 8) {
        if (validObsData && validObsData[i] === 0) {
          labelData[i] = DW_NODATA_CLASS;
        } else {
          labelData[i] = bestCode;
          if (hasExplicitConf) {
            const cRaw = Number(rasters[9][i]);
            confidenceData[i] =
              !isNoDataNumber(cRaw) && cRaw >= 0
                ? cRaw > 1.01 && cRaw <= 10000
                  ? cRaw / 10000
                  : cRaw
                : bestProb;
          } else {
            confidenceData[i] = bestProb;
          }
        }
      }
    }
  } else if (numBands >= 3) {
    // GeoCOVER GEE script standard 3-band export: [label, confidence, valid_obs]
    bandLayout = 'label-confidence-obs';
    confidenceData = new Float32Array(totalPx);
    confidenceData.fill(Number.NaN);
    validObsData = new Uint16Array(totalPx);

    const b0 = rasters[0];
    const b1 = rasters[1];
    const b2 = rasters[2];

    for (let i = 0; i < totalPx; i++) {
      const lRaw = Number(b0[i]);
      const cRaw = Number(b1[i]);
      const oRaw = Number(b2[i]);

      const obsCount = Number.isFinite(oRaw) && oRaw > 0 ? Math.round(oRaw) : 0;
      validObsData[i] = obsCount;

      const roundedLabel = Math.round(lRaw);
      const labelValid =
        !isNoDataNumber(lRaw) && roundedLabel >= 0 && roundedLabel <= 8;

      if (labelValid && obsCount > 0) {
        labelData[i] = roundedLabel;
        if (!isNoDataNumber(cRaw) && cRaw >= 0) {
          confidenceData[i] =
            cRaw > 1.01 && cRaw <= 10000 ? cRaw / 10000 : Math.min(1, cRaw);
        }
      }
    }
  } else {
    // Single-band label GeoTIFF (or 2-band [label, confidence])
    bandLayout = 'label-only';
    const b0 = rasters[0];
    if (numBands === 2) {
      confidenceData = new Float32Array(totalPx);
      confidenceData.fill(Number.NaN);
    }

    for (let i = 0; i < totalPx; i++) {
      const lRaw = Number(b0[i]);
      const rounded = Math.round(lRaw);
      if (!isNoDataNumber(lRaw) && rounded >= 0 && rounded <= 8) {
        labelData[i] = rounded;
        if (confidenceData) {
          const cRaw = Number(rasters[1][i]);
          if (!isNoDataNumber(cRaw) && cRaw >= 0) {
            confidenceData[i] =
              cRaw > 1.01 && cRaw <= 10000 ? cRaw / 10000 : Math.min(1, cRaw);
          }
        }
      }
    }
  }

  // Optional precise AOI polygon clipping (preserves NoData outside Study Area)
  let clipped = false;
  if (clipToStudyArea && studyAreaFeature) {
    const [west, south, east, north] = bbox;
    const stepLng = (east - west) / width;
    const stepLat = (north - south) / height;

    for (let r = 0; r < height; r++) {
      const lat = north - (r + 0.5) * stepLat;
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        if (labelData[idx] === DW_NODATA_CLASS) continue;
        const lng = west + (c + 0.5) * stepLng;
        if (!turf.booleanPointInPolygon([lng, lat], studyAreaFeature)) {
          labelData[idx] = DW_NODATA_CLASS;
          if (confidenceData) confidenceData[idx] = Number.NaN;
          if (validObsData) validObsData[idx] = 0;
        }
      }
    }
    clipped = true;
  }

  return {
    bandLayout,
    labelData,
    confidenceData,
    validObsData,
    probBands,
    clipped,
  };
}

/**
 * Loads a real Dynamic World GeoTIFF (local File or public HTTPS URL) exported from GEE.
 */
export async function loadDynamicWorldGeoTiff(params: {
  source: File | string;
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  clipToStudyArea: boolean;
  sourceOrigin?: DynamicWorldRasterFrame['sourceOrigin'];
}): Promise<DynamicWorldRasterFrame> {
  const {
    source,
    label,
    periodStart,
    periodEnd,
    studyAreaFeature,
    clipToStudyArea,
    sourceOrigin,
  } = params;

  let tiff;
  let sourceRef: string;
  let origin: DynamicWorldRasterFrame['sourceOrigin'];

  if (typeof source === 'string') {
    const safeUrl = validateHttpUrl(source);
    sourceRef = safeUrl;
    origin = sourceOrigin ?? 'public-url';
    tiff = await fromUrl(safeUrl);
  } else {
    if (source.size === 0) throw new Error('El archivo GeoTIFF está vacío.');
    if (source.size > MAX_LOCAL_GEOTIFF_BYTES) {
      throw new Error(
        `El GeoTIFF excede el límite de 120 MB en navegador (${(
          source.size /
          (1024 * 1024)
        ).toFixed(1)} MB).`
      );
    }
    sourceRef = source.name;
    origin = 'local-file';
    tiff = await fromBlob(source);
  }

  const image = await tiff.getImage(0);
  const nativeWidth = image.getWidth();
  const nativeHeight = image.getHeight();
  const rawBbox = image.getBoundingBox();

  if (
    !rawBbox ||
    rawBbox.length < 4 ||
    Math.abs(rawBbox[0]) > 180.01 ||
    Math.abs(rawBbox[2]) > 180.01 ||
    Math.abs(rawBbox[1]) > 90.01 ||
    Math.abs(rawBbox[3]) > 90.01
  ) {
    throw new Error(
      'El GeoTIFF de Dynamic World debe estar georreferenciado en WGS84 (EPSG:4326). Use el script de Earth Engine de GeoCOVER (crs: "EPSG:4326") para exportarlo.'
    );
  }

  const bbox: [number, number, number, number] = [
    rawBbox[0],
    rawBbox[1],
    rawBbox[2],
    rawBbox[3],
  ];

  // Downsample with nearest-neighbor if larger than interactive display grid
  const scale = Math.min(
    1,
    MAX_GRID_DIM / Math.max(nativeWidth, nativeHeight)
  );
  const width = Math.max(1, Math.round(nativeWidth * scale));
  const height = Math.max(1, Math.round(nativeHeight * scale));

  const rasters = (await image.readRasters({
    width,
    height,
    resampleMethod: 'nearest',
  })) as unknown as ArrayLike<number>[];

  const nodataVal = image.getGDALNoData();

  const normalized = normalizeGeoTiffRasters({
    rasters,
    width,
    height,
    bbox,
    nodataVal: nodataVal !== null && Number.isFinite(nodataVal) ? nodataVal : null,
    studyAreaFeature,
    clipToStudyArea,
  });

  const rowPixelAreaM2 = computeRowGeodeticPixelAreasM2(bbox, width, height);

  return {
    id: `dw-frame-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: label.trim() || sourceRef,
    periodStart,
    periodEnd,
    sourceOrigin: origin,
    sourceReference: sourceRef,
    bandLayout: normalized.bandLayout,
    width,
    height,
    nativeWidth,
    nativeHeight,
    bbox,
    labelData: normalized.labelData,
    confidenceData: normalized.confidenceData,
    validObsData: normalized.validObsData,
    probBands: normalized.probBands,
    rowPixelAreaM2,
    clippedToStudyArea: normalized.clipped,
    sceneCountMetadata: null,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Evaluates whether pixel `idx` passes both quality filters (minProbability and minValidObs).
 */
export function evaluatePixelQuality(
  frame: DynamicWorldRasterFrame,
  idx: number,
  minProbability: number,
  minValidObs: number
): { valid: boolean; code: number; reason: string | null } {
  const rawCode = frame.labelData[idx];
  if (rawCode === DW_NODATA_CLASS || rawCode > 8) {
    return { valid: false, code: DW_NODATA_CLASS, reason: 'Sin observaciones válidas (NoData original)' };
  }

  if (frame.validObsData) {
    const obs = frame.validObsData[idx];
    if (obs < minValidObs) {
      return {
        valid: false,
        code: DW_NODATA_CLASS,
        reason: `Enmascarado: ${obs} obs. < mínimo (${minValidObs})`,
      };
    }
  }

  if (frame.confidenceData) {
    const conf = frame.confidenceData[idx];
    if (!Number.isFinite(conf) || conf < minProbability) {
      return {
        valid: false,
        code: DW_NODATA_CLASS,
        reason: `Enmascarado: confianza ${
          Number.isFinite(conf) ? (conf * 100).toFixed(0) + '%' : 'N/D'
        } < umbral (${(minProbability * 100).toFixed(0)}%)`,
      };
    }
  }

  return { valid: true, code: rawCode, reason: null };
}

/**
 * Computes real pixel-area statistics strictly from the categorical integer values
 * and quality masks (NEVER from rendered PNG/JPEG colors).
 */
export function computeDynamicWorldFrameStats(params: {
  frame: DynamicWorldRasterFrame;
  minProbability: number;
  minValidObs: number;
  compositeMethod: DynamicWorldCompositeMethod;
}): DynamicWorldFrameStats {
  const { frame, minProbability, minValidObs, compositeMethod } = params;

  const counts = new Uint32Array(9);
  const areaM2 = new Float64Array(9);
  const confSum = new Float64Array(9);
  const confCount = new Uint32Array(9);

  let totalValidPixels = 0;
  let maskedByQualityPixels = 0;
  let originalNodataPixels = 0;
  let totalValidAreaM2 = 0;
  let overallConfSum = 0;
  let overallConfCount = 0;
  let overallObsSum = 0;
  let overallObsCount = 0;
  let maxValidObs = 0;

  const { width, height, rowPixelAreaM2 } = frame;

  for (let r = 0; r < height; r++) {
    const pxArea = rowPixelAreaM2[r];
    const rowOffset = r * width;

    for (let c = 0; c < width; c++) {
      const idx = rowOffset + c;
      const rawCode = frame.labelData[idx];

      if (frame.validObsData) {
        const obs = frame.validObsData[idx];
        if (obs > maxValidObs) maxValidObs = obs;
      }

      if (rawCode === DW_NODATA_CLASS || rawCode > 8) {
        originalNodataPixels++;
        continue;
      }

      const q = evaluatePixelQuality(frame, idx, minProbability, minValidObs);
      if (!q.valid) {
        maskedByQualityPixels++;
        continue;
      }

      const code = q.code;
      counts[code]++;
      areaM2[code] += pxArea;
      totalValidPixels++;
      totalValidAreaM2 += pxArea;

      if (frame.confidenceData) {
        const conf = frame.confidenceData[idx];
        if (Number.isFinite(conf)) {
          confSum[code] += conf;
          confCount[code]++;
          overallConfSum += conf;
          overallConfCount++;
        }
      }

      if (frame.validObsData) {
        overallObsSum += frame.validObsData[idx];
        overallObsCount++;
      }
    }
  }

  const totalValidAreaHa = totalValidAreaM2 / 10_000;
  const totalValidAreaSqKm = totalValidAreaM2 / 1_000_000;

  const classes: DynamicWorldClassStat[] = DYNAMIC_WORLD_CLASSES.map((def) => {
    const ha = areaM2[def.code] / 10_000;
    const km2 = areaM2[def.code] / 1_000_000;
    const pct = totalValidAreaHa > 0 ? (ha / totalValidAreaHa) * 100 : 0;
    const meanConf =
      confCount[def.code] > 0 ? confSum[def.code] / confCount[def.code] : null;
    return {
      code: def.code,
      bandName: def.bandName,
      nameEs: def.nameEs,
      nameEn: def.nameEn,
      color: def.color,
      pixelCount: counts[def.code],
      areaHectares: ha,
      areaSqKm: km2,
      percentage: pct,
      meanConfidence: meanConf,
    };
  })
    .filter((c) => c.pixelCount > 0)
    .sort((a, b) => b.areaHectares - a.areaHectares);

  const methodNote =
    frame.bandLayout === 'nine-probs' ||
    frame.bandLayout === 'nine-probs-confidence-obs'
      ? 'Clase con mayor probabilidad media derivada de las 9 bandas de probabilidad (área real por latitud WGS84).'
      : compositeMethod === 'max-mean-prob'
        ? 'Composición GEE por mayor probabilidad media (área geodésica real por fila WGS84).'
        : 'Composición GEE por moda temporal de banda label (área geodésica real por fila WGS84).';

  return {
    frameId: frame.id,
    frameLabel: frame.label,
    sourceReference: frame.sourceReference,
    compositeMethodNote: methodNote,
    minProbabilityApplied: minProbability,
    minValidObsApplied: minValidObs,
    totalValidPixels,
    maskedByQualityPixels,
    originalNodataPixels,
    totalValidAreaHa,
    totalValidAreaSqKm,
    meanConfidenceOverall:
      overallConfCount > 0 ? overallConfSum / overallConfCount : null,
    meanValidObsOverall:
      overallObsCount > 0 ? overallObsSum / overallObsCount : null,
    maxValidObs: frame.validObsData ? maxValidObs : null,
    clippedToStudyArea: frame.clippedToStudyArea,
    classes,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Renders classification, model confidence, or valid observation count into
 * a transparent PNG data URL for Leaflet visualization only.
 */
export function renderDynamicWorldOverlay(params: {
  frame: DynamicWorldRasterFrame;
  displayLayer: DynamicWorldDisplayLayer;
  selectedClassCodes: number[];
  minProbability: number;
  minValidObs: number;
  maxValidObs: number;
}): DynamicWorldRenderedOverlay | null {
  const {
    frame,
    displayLayer,
    selectedClassCodes,
    minProbability,
    minValidObs,
    maxValidObs,
  } = params;

  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(frame.width, frame.height);
  const out = imgData.data;
  const allowed = new Set(selectedClassCodes);
  const totalPx = frame.width * frame.height;

  for (let i = 0; i < totalPx; i++) {
    const pIdx = i * 4;

    if (displayLayer === 'valid_obs') {
      if (!frame.validObsData) continue;
      const obs = frame.validObsData[i];
      if (obs === 0) continue;
      const [r, g, b] = validObsToRgb(obs, maxValidObs);
      out[pIdx] = r;
      out[pIdx + 1] = g;
      out[pIdx + 2] = b;
      out[pIdx + 3] = 255;
      continue;
    }

    const q = evaluatePixelQuality(frame, i, minProbability, minValidObs);
    if (!q.valid) continue;

    if (displayLayer === 'confidence') {
      if (!frame.confidenceData) continue;
      const conf = frame.confidenceData[i];
      if (!Number.isFinite(conf)) continue;
      const [r, g, b] = confidenceToRgb(conf);
      out[pIdx] = r;
      out[pIdx + 1] = g;
      out[pIdx + 2] = b;
      out[pIdx + 3] = 255;
      continue;
    }

    // Classification (9 official Dynamic World classes)
    if (!allowed.has(q.code)) continue;
    const def = DYNAMIC_WORLD_CLASS_MAP[q.code];
    if (!def) continue;
    out[pIdx] = def.rgb[0];
    out[pIdx + 1] = def.rgb[1];
    out[pIdx + 2] = def.rgb[2];
    out[pIdx + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  const [west, south, east, north] = frame.bbox;

  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds: [
      [south, west],
      [north, east],
    ],
    layerType: displayLayer,
    key: `${frame.id}-${displayLayer}-${minProbability.toFixed(2)}-${minValidObs}-${selectedClassCodes.join(',')}`,
  };
}

/**
 * Inspects exact pixel values (class, confidence, valid observations, and 9 probabilities)
 * at a clicked WGS84 coordinate on the active Dynamic World raster frame.
 */
export function inspectDynamicWorldPoint(params: {
  frame: DynamicWorldRasterFrame;
  lat: number;
  lng: number;
  minProbability: number;
  minValidObs: number;
}): DynamicWorldPointInspection {
  const { frame, lat, lng, minProbability, minValidObs } = params;
  const [west, south, east, north] = frame.bbox;

  if (lng < west || lng > east || lat < south || lat > north) {
    return {
      lat,
      lng,
      frameLabel: frame.label,
      classCode: null,
      classDef: null,
      maskedReason: 'Coordenada fuera de la extensión del ráster cargado.',
      confidence: null,
      validObs: null,
      probabilities: null,
    };
  }

  const col = Math.min(
    frame.width - 1,
    Math.max(0, Math.floor(((lng - west) / (east - west)) * frame.width))
  );
  const row = Math.min(
    frame.height - 1,
    Math.max(0, Math.floor(((north - lat) / (north - south)) * frame.height))
  );
  const idx = row * frame.width + col;

  const q = evaluatePixelQuality(frame, idx, minProbability, minValidObs);
  const conf =
    frame.confidenceData && Number.isFinite(frame.confidenceData[idx])
      ? frame.confidenceData[idx]
      : null;
  const obs = frame.validObsData ? frame.validObsData[idx] : null;

  let probabilities: DynamicWorldPointInspection['probabilities'] = null;
  if (frame.probBands) {
    probabilities = DYNAMIC_WORLD_CLASSES.map((def) => ({
      code: def.code,
      nameEs: def.nameEs,
      color: def.color,
      probability: Number.isFinite(frame.probBands![def.code][idx])
        ? frame.probBands![def.code][idx]
        : 0,
    })).sort((a, b) => b.probability - a.probability);
  }

  return {
    lat,
    lng,
    frameLabel: frame.label,
    classCode: q.valid ? q.code : null,
    classDef: q.valid ? DYNAMIC_WORLD_CLASS_MAP[q.code] ?? null : null,
    maskedReason: q.valid ? null : q.reason,
    confidence: conf,
    validObs: obs,
    probabilities,
  };
}

/**
 * Parses a real CSV statistics table exported from Google Earth Engine
 * (either from GeoCOVER's GEE script or standard GEE Export.table.toDrive).
 */
export function parseDynamicWorldCsv(
  csvText: string,
  label: string,
  sourceReference: string
): DynamicWorldCsvStatsRecord {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('El archivo CSV no contiene encabezado y filas de datos.');
  }

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());

  const findCol = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.includes(h));

  const codeCol = findCol(['class_code', 'label', 'code', 'codigo', 'clase']);
  const bandCol = findCol(['band_name', 'band', 'class_name', 'name']);
  const haCol = findCol(['area_ha', 'superficie_ha', 'hectares', 'ha']);
  const km2Col = findCol(['area_km2', 'superficie_km2', 'km2']);
  const m2Col = findCol(['area_m2', 'sum', 'area']);
  const startCol = findCol(['start_date', 'fecha_inicio']);
  const endCol = findCol(['end_date', 'fecha_fin']);
  const sceneCol = findCol(['scene_count', 'image_count', 'escenas']);

  if (codeCol === -1 && bandCol === -1) {
    throw new Error(
      'El CSV no contiene una columna de clase compatible (class_code, label o band_name).'
    );
  }
  if (haCol === -1 && km2Col === -1 && m2Col === -1) {
    throw new Error(
      'El CSV no contiene una columna de superficie compatible (area_ha, area_km2 o area_m2).'
    );
  }

  const areaByCode = new Map<number, number>();
  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  let sceneCount: number | null = null;

  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    let code: number | null = null;

    if (codeCol !== -1 && cols[codeCol] !== undefined) {
      const parsed = Number(cols[codeCol]);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 8) {
        code = parsed;
      }
    }
    if (code === null && bandCol !== -1 && cols[bandCol]) {
      const key = cols[bandCol].toLowerCase().trim();
      if (key in DYNAMIC_WORLD_BAND_TO_CODE) {
        code = DYNAMIC_WORLD_BAND_TO_CODE[key];
      }
    }
    if (code === null) continue;

    let ha = 0;
    if (haCol !== -1 && cols[haCol]) {
      ha = Number(cols[haCol]);
    } else if (km2Col !== -1 && cols[km2Col]) {
      ha = Number(cols[km2Col]) * 100;
    } else if (m2Col !== -1 && cols[m2Col]) {
      ha = Number(cols[m2Col]) / 10_000;
    }
    if (!Number.isFinite(ha) || ha < 0) continue;

    areaByCode.set(code, (areaByCode.get(code) ?? 0) + ha);

    if (!periodStart && startCol !== -1 && cols[startCol]) {
      periodStart = cols[startCol];
    }
    if (!periodEnd && endCol !== -1 && cols[endCol]) {
      periodEnd = cols[endCol];
    }
    if (sceneCount === null && sceneCol !== -1 && cols[sceneCol]) {
      const sc = Number(cols[sceneCol]);
      if (Number.isFinite(sc)) sceneCount = Math.round(sc);
    }
  }

  const totalAreaHa = Array.from(areaByCode.values()).reduce((a, b) => a + b, 0);
  if (totalAreaHa <= 0) {
    throw new Error(
      'No se encontraron superficies válidas para las 9 clases de Dynamic World (0–8) en el CSV.'
    );
  }

  const classes: DynamicWorldClassStat[] = DYNAMIC_WORLD_CLASSES.map((def) => {
    const ha = areaByCode.get(def.code) ?? 0;
    return {
      code: def.code,
      bandName: def.bandName,
      nameEs: def.nameEs,
      nameEn: def.nameEn,
      color: def.color,
      pixelCount: 0,
      areaHectares: ha,
      areaSqKm: ha / 100,
      percentage: (ha / totalAreaHa) * 100,
      meanConfidence: null,
    };
  })
    .filter((c) => c.areaHectares > 0)
    .sort((a, b) => b.areaHectares - a.areaHectares);

  return {
    id: `dw-csv-${Date.now()}`,
    label: label.trim() || sourceReference,
    sourceReference,
    periodStart,
    periodEnd,
    sceneCount,
    totalAreaHa,
    totalAreaSqKm: totalAreaHa / 100,
    classes,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Compares two temporal periods (Period A vs Period B) from raster frames or CSV records,
 * including pixel-by-pixel transition flows when both periods are aligned raster frames.
 */
export function compareDynamicWorldPeriods(params: {
  statsA: { label: string; totalAreaHa: number; classes: DynamicWorldClassStat[] };
  statsB: { label: string; totalAreaHa: number; classes: DynamicWorldClassStat[] };
  frameA?: DynamicWorldRasterFrame | null;
  frameB?: DynamicWorldRasterFrame | null;
  minProbability: number;
  minValidObs: number;
}): DynamicWorldComparisonResult {
  const { statsA, statsB, frameA, frameB, minProbability, minValidObs } = params;

  const mapA = new Map(statsA.classes.map((c) => [c.code, c]));
  const mapB = new Map(statsB.classes.map((c) => [c.code, c]));

  const rows: DynamicWorldComparisonRow[] = DYNAMIC_WORLD_CLASSES.map((def) => {
    const a = mapA.get(def.code);
    const b = mapB.get(def.code);
    const areaAHa = a?.areaHectares ?? 0;
    const areaBHa = b?.areaHectares ?? 0;
    const pctA = a?.percentage ?? 0;
    const pctB = b?.percentage ?? 0;
    const deltaHa = areaBHa - areaAHa;

    return {
      code: def.code,
      nameEs: def.nameEs,
      color: def.color,
      areaAHa,
      areaBHa,
      deltaHa,
      deltaSqKm: deltaHa / 100,
      pctA,
      pctB,
      deltaPctPoints: pctB - pctA,
    };
  }).filter((r) => r.areaAHa > 0 || r.areaBHa > 0);

  // Pixel-level transition matrix when both are loaded rasters with overlapping extent
  const topTransitions: DynamicWorldTransitionCell[] = [];
  let hasPixelTransitions = false;

  if (frameA && frameB) {
    const [wA, sA, eA, nA] = frameA.bbox;
    const [wB, sB, eB, nB] = frameB.bbox;
    const overlapW = Math.max(wA, wB);
    const overlapS = Math.max(sA, sB);
    const overlapE = Math.min(eA, eB);
    const overlapN = Math.min(nA, nB);

    if (overlapE > overlapW && overlapN > overlapS) {
      const transitionM2 = new Float64Array(81); // 9 x 9
      let totalComparedM2 = 0;

      const stepLngA = (eA - wA) / frameA.width;
      const stepLatA = (nA - sA) / frameA.height;

      for (let rA = 0; rA < frameA.height; rA++) {
        const lat = nA - (rA + 0.5) * stepLatA;
        if (lat < overlapS || lat > overlapN) continue;
        const rB = Math.min(
          frameB.height - 1,
          Math.max(0, Math.floor(((nB - lat) / (nB - sB)) * frameB.height))
        );
        const pxArea = frameA.rowPixelAreaM2[rA];

        for (let cA = 0; cA < frameA.width; cA++) {
          const lng = wA + (cA + 0.5) * stepLngA;
          if (lng < overlapW || lng > overlapE) continue;
          const cB = Math.min(
            frameB.width - 1,
            Math.max(0, Math.floor(((lng - wB) / (eB - wB)) * frameB.width))
          );

          const qA = evaluatePixelQuality(
            frameA,
            rA * frameA.width + cA,
            minProbability,
            minValidObs
          );
          if (!qA.valid) continue;

          const qB = evaluatePixelQuality(
            frameB,
            rB * frameB.width + cB,
            minProbability,
            minValidObs
          );
          if (!qB.valid) continue;

          transitionM2[qA.code * 9 + qB.code] += pxArea;
          totalComparedM2 += pxArea;
        }
      }

      if (totalComparedM2 > 0) {
        hasPixelTransitions = true;
        for (let from = 0; from < 9; from++) {
          for (let to = 0; to < 9; to++) {
            if (from === to) continue; // Highlight actual class changes
            const m2 = transitionM2[from * 9 + to];
            if (m2 <= 0) continue;
            topTransitions.push({
              fromCode: from,
              toCode: to,
              areaHa: m2 / 10_000,
              percentage: (m2 / totalComparedM2) * 100,
            });
          }
        }
        topTransitions.sort((a, b) => b.areaHa - a.areaHa);
      }
    }
  }

  return {
    labelA: statsA.label,
    labelB: statsB.label,
    totalAreaAHa: statsA.totalAreaHa,
    totalAreaBHa: statsB.totalAreaHa,
    rows,
    topTransitions: topTransitions.slice(0, 8),
    hasPixelTransitions,
  };
}

/**
 * Authorized GEE Backend Client (Modalidad 1)
 * Never stores private keys, service accounts, or permanent tokens in the frontend.
 */
export async function queryGeeBackendAvailability(params: {
  backendUrl: string;
  sessionToken?: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  startDate: string;
  endDate: string;
  periodLabel: string;
  signal?: AbortSignal;
}): Promise<DynamicWorldAvailabilityResult> {
  const base = validateHttpUrl(params.backendUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.sessionToken?.trim()) {
    headers.Authorization = `Bearer ${params.sessionToken.trim()}`;
  }

  const res = await fetchWithTimeout(
    `${base}/api/dynamic-world/availability`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        collection: 'GOOGLE/DYNAMICWORLD/V1',
        geometry: params.studyAreaFeature.geometry,
        startDate: params.startDate,
        endDate: params.endDate,
      }),
      signal: params.signal,
    },
    {
      timeoutMs: 25_000,
      contextLabel: 'el backend autorizado de Dynamic World (disponibilidad)',
    }
  );

  if (!res.ok) {
    throw new Error(
      `El backend autorizado respondió HTTP ${res.status} al consultar disponibilidad de GOOGLE/DYNAMICWORLD/V1.`
    );
  }

  const json = (await res.json()) as {
    imageCount?: number;
    firstImageDate?: string | null;
    lastImageDate?: string | null;
    note?: string;
  };

  return {
    source: 'backend',
    periodLabel: params.periodLabel,
    startDate: params.startDate,
    endDate: params.endDate,
    imageCount: typeof json.imageCount === 'number' ? json.imageCount : 0,
    firstImageDate: json.firstImageDate ?? null,
    lastImageDate: json.lastImageDate ?? null,
    note:
      json.note ??
      'Disponibilidad real verificada en GOOGLE/DYNAMICWORLD/V1 vía backend autorizado.',
    checkedAt: new Date().toISOString(),
  };
}

export async function requestGeeBackendComposite(params: {
  backendUrl: string;
  sessionToken?: string;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  startDate: string;
  endDate: string;
  periodLabel: string;
  compositeMethod: DynamicWorldCompositeMethod;
  minProbability: number;
  minValidObs: number;
  signal?: AbortSignal;
}): Promise<{
  geotiffUrl: string | null;
  csvText: string | null;
  sceneCount: number | null;
}> {
  const base = validateHttpUrl(params.backendUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.sessionToken?.trim()) {
    headers.Authorization = `Bearer ${params.sessionToken.trim()}`;
  }

  const res = await fetchWithTimeout(
    `${base}/api/dynamic-world/composite`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        collection: 'GOOGLE/DYNAMICWORLD/V1',
        geometry: params.studyAreaFeature.geometry,
        startDate: params.startDate,
        endDate: params.endDate,
        compositeMethod: params.compositeMethod,
        minProbability: params.minProbability,
        minValidObs: params.minValidObs,
      }),
      signal: params.signal,
    },
    {
      timeoutMs: RASTER_HTTP_TIMEOUT_MS,
      contextLabel: 'el backend autorizado de Dynamic World (composición)',
    }
  );

  if (!res.ok) {
    throw new Error(
      `El backend autorizado respondió HTTP ${res.status} al generar la composición de Dynamic World.`
    );
  }

  const json = (await res.json()) as {
    geotiffUrl?: string;
    csvText?: string;
    sceneCount?: number;
  };

  return {
    geotiffUrl: typeof json.geotiffUrl === 'string' ? json.geotiffUrl : null,
    csvText: typeof json.csvText === 'string' ? json.csvText : null,
    sceneCount: typeof json.sceneCount === 'number' ? json.sceneCount : null,
  };
}
