import { fromBlob } from 'geotiff';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  buildGenericClassDefs,
  ESA_WORLDCOVER_CLASSES,
  ESA_WORLDCOVER_CLASS_MAP,
  ESRI_S2_CLASSES,
  ESRI_S2_CLASS_MAP,
} from '../config/landcoverClasses';
import type {
  CategoricalRasterBuffer,
  LandCoverClassDef,
  LandCoverClassStat,
  LandCoverPointQueryResult,
  LandCoverStatsResult,
} from '../types/landcover';
import { MASKED_PIXEL_VALUE } from '../utils/rasterRender';

const MAX_LOCAL_GEOTIFF_BYTES = 180 * 1024 * 1024; // 180 MB local safeguard
const MAX_SAMPLE_DIM = 512;

function detectCategoricalScheme(uniqueCodes: number[]): {
  schemeName: string;
  classes: LandCoverClassDef[];
} {
  const nonZero = uniqueCodes.filter((c) => c > 0);
  if (nonZero.length === 0) {
    return { schemeName: 'Sin clases válidas', classes: [] };
  }

  const allInEsa = nonZero.every((c) => Boolean(ESA_WORLDCOVER_CLASS_MAP[c]));
  if (allInEsa && nonZero.some((c) => c >= 10 && c % 5 === 0)) {
    return {
      schemeName: 'Esquema detectado: ESA WorldCover (10–100)',
      classes: ESA_WORLDCOVER_CLASSES,
    };
  }

  const allInEsri = nonZero.every((c) => Boolean(ESRI_S2_CLASS_MAP[c]));
  if (allInEsri) {
    return {
      schemeName: 'Esquema detectado: Esri Sentinel-2 Land Cover (1–11)',
      classes: ESRI_S2_CLASSES,
    };
  }

  return {
    schemeName: `Esquema categórico personalizado (${nonZero.length} valores)`,
    classes: buildGenericClassDefs(nonZero.slice(0, 32)),
  };
}

/**
 * Loads a local categorical GeoTIFF file (.tif / .tiff) via GeoTIFF.js,
 * validates WGS84 geographic bounds, detects its categorical legend scheme,
 * and builds an in-memory categorical raster buffer without using PNG colors.
 */
export async function loadLocalCategoricalGeoTiff(
  file: File
): Promise<{
  buffer: CategoricalRasterBuffer;
  schemeLabel: string;
  nativeWidth: number;
  nativeHeight: number;
}> {
  if (!file) {
    throw new Error('No se seleccionó ningún archivo GeoTIFF.');
  }

  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.tif') && !lower.endsWith('.tiff')) {
    throw new Error('Formato no compatible. Seleccione un archivo GeoTIFF (.tif o .tiff).');
  }

  if (file.size > MAX_LOCAL_GEOTIFF_BYTES) {
    throw new Error(
      'El archivo GeoTIFF excede el límite recomendado de 180 MB para lectura directa en navegador.'
    );
  }

  const tiff = await fromBlob(file);
  const image = await tiff.getImage(0);
  const nativeWidth = image.getWidth();
  const nativeHeight = image.getHeight();

  let rawBbox: number[];
  try {
    rawBbox = image.getBoundingBox();
  } catch {
    throw new Error(
      'El archivo TIFF no contiene etiquetas geoespaciales GeoTIFF (ModelPixelScale / ModelTiepoint).'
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
      `El GeoTIFF tiene extensión fuera del rango geográfico WGS84 (${rawBbox
        .map((n) => n.toFixed(1))
        .join(', ')}). Reproyéctelo a EPSG:4326 antes de importarlo (p. ej. con gdalwarp -t_srs EPSG:4326 -r near).`
    );
  }

  const bbox: [number, number, number, number] = [
    Math.max(-180, rawBbox[0]),
    Math.max(-90, rawBbox[1]),
    Math.min(180, rawBbox[2]),
    Math.min(90, rawBbox[3]),
  ];

  // Downsample proportionally with nearest-neighbor if larger than MAX_SAMPLE_DIM
  const scale = Math.min(1, MAX_SAMPLE_DIM / Math.max(nativeWidth, nativeHeight));
  const outWidth = Math.max(1, Math.round(nativeWidth * scale));
  const outHeight = Math.max(1, Math.round(nativeHeight * scale));

  const nodata = image.getGDALNoData();

  const rasters = await image.readRasters({
    width: outWidth,
    height: outHeight,
    resampleMethod: 'nearest',
    samples: [0],
  });

  const band = rasters[0] as ArrayLike<number>;
  const values = new Uint16Array(outWidth * outHeight);
  const uniqueSet = new Set<number>();

  for (let i = 0; i < values.length; i++) {
    const raw = band[i];
    if (
      !Number.isFinite(raw) ||
      (nodata !== null && raw === nodata) ||
      raw <= 0 ||
      raw > 65000
    ) {
      values[i] = MASKED_PIXEL_VALUE;
      continue;
    }
    const intVal = Math.round(raw);
    values[i] = intVal;
    if (uniqueSet.size < 64) {
      uniqueSet.add(intVal);
    }
  }

  if (uniqueSet.size === 0) {
    throw new Error(
      'El GeoTIFF no contiene valores categóricos positivos válidos en la banda 1.'
    );
  }

  const { schemeName, classes } = detectCategoricalScheme(Array.from(uniqueSet));

  return {
    buffer: {
      source: 'local-geotiff',
      label: file.name,
      yearLabel: 'GeoTIFF local',
      width: outWidth,
      height: outHeight,
      bbox,
      values,
      classes,
      crsLabel: 'EPSG:4326 (WGS84 · GeoTIFF local)',
      tilesUsed: [file.name],
      attribution: `Archivo GeoTIFF local (${file.name})`,
    },
    schemeLabel: schemeName,
    nativeWidth,
    nativeHeight,
  };
}

/**
 * Queries the exact categorical code at (lat, lng) inside a loaded Local GeoTIFF buffer.
 */
export function identifyLocalGeoTiffPoint(
  buffer: CategoricalRasterBuffer,
  lat: number,
  lng: number
): LandCoverPointQueryResult {
  const [west, south, east, north] = buffer.bbox;
  const col = Math.floor(((lng - west) / (east - west)) * buffer.width);
  const row = Math.floor(((north - lat) / (north - south)) * buffer.height);

  let rawCode: number | null = null;
  if (col >= 0 && col < buffer.width && row >= 0 && row < buffer.height) {
    const val = buffer.values[row * buffer.width + col];
    if (val !== MASKED_PIXEL_VALUE) {
      rawCode = val;
    }
  }

  const classDef =
    rawCode !== null
      ? buffer.classes.find((c) => c.code === rawCode) ?? null
      : null;

  return {
    lat,
    lng,
    source: 'local-geotiff',
    requestedYearLabel: buffer.label,
    verifiedYear: null,
    verifiedYearMatch: null,
    verifiedRasterName: buffer.label,
    rawCode,
    classDef,
    tileId: buffer.label,
    method: 'Lectura directa de matriz categórica GeoTIFF.js (banda 1)',
    attribution: buffer.attribution,
    queriedAt: new Date().toISOString(),
  };
}

/**
 * Computes categorical statistics from a loaded Local GeoTIFF buffer,
 * clipping to the active Study Area polygon if provided and intersecting,
 * or using the full GeoTIFF geodetic extent otherwise.
 */
export function computeLocalGeoTiffStatistics(params: {
  buffer: CategoricalRasterBuffer;
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string;
  studyAreaHa: number | null;
  studyAreaSqKm: number | null;
}): LandCoverStatsResult {
  const {
    buffer,
    studyAreaFeature,
    studyAreaName,
    studyAreaHa,
    studyAreaSqKm,
  } = params;

  const [west, south, east, north] = buffer.bbox;
  const stepLng = (east - west) / buffer.width;
  const stepLat = (north - south) / buffer.height;

  const rasterPoly = turf.bboxPolygon(buffer.bbox);
  const clipToAoi = Boolean(
    studyAreaFeature && turf.booleanIntersects(rasterPoly, studyAreaFeature)
  );

  const counts = new Map<number, number>();
  let totalValidPixels = 0;
  let nodataPixels = 0;

  for (let r = 0; r < buffer.height; r++) {
    const lat = north - (r + 0.5) * stepLat;
    for (let c = 0; c < buffer.width; c++) {
      const code = buffer.values[r * buffer.width + c];
      if (code === MASKED_PIXEL_VALUE) {
        nodataPixels++;
        continue;
      }

      if (clipToAoi && studyAreaFeature) {
        const lng = west + (c + 0.5) * stepLng;
        if (!turf.booleanPointInPolygon([lng, lat], studyAreaFeature)) {
          continue;
        }
      }

      counts.set(code, (counts.get(code) ?? 0) + 1);
      totalValidPixels++;
    }
  }

  if (totalValidPixels === 0) {
    throw new Error(
      clipToAoi
        ? 'No se encontraron píxeles clasificados del GeoTIFF dentro del área de estudio activa.'
        : 'El GeoTIFF no contiene píxeles válidos para calcular estadísticas.'
    );
  }

  let referenceAreaSqKm: number;
  let referenceAreaHa: number;
  let targetName: string;

  if (clipToAoi && studyAreaFeature && studyAreaHa && studyAreaSqKm) {
    // Compute actual intersection geodetic area in case AOI extends outside raster
    const intersection = turf.intersect(
      turf.featureCollection([rasterPoly, studyAreaFeature])
    );
    const areaSqM = intersection ? turf.area(intersection) : studyAreaSqKm * 1_000_000;
    referenceAreaSqKm = areaSqM / 1_000_000;
    referenceAreaHa = areaSqM / 10_000;
    targetName = `${studyAreaName} (recorte GeoTIFF)`;
  } else {
    const fullSqM = turf.area(rasterPoly);
    referenceAreaSqKm = fullSqM / 1_000_000;
    referenceAreaHa = fullSqM / 10_000;
    targetName = buffer.label;
  }

  const classMap = new Map(buffer.classes.map((c) => [c.code, c]));
  const classes: LandCoverClassStat[] = Array.from(counts.entries())
    .map(([code, count]) => {
      const def = classMap.get(code) ?? {
        code,
        nameEs: `Clase ${code}`,
        nameEn: `Class ${code}`,
        color: '#6C7D72',
      };
      const fraction = count / totalValidPixels;
      return {
        code,
        nameEs: def.nameEs,
        nameEn: def.nameEn,
        color: def.color,
        pixelCount: count,
        percentage: fraction * 100,
        areaHectares: fraction * referenceAreaHa,
        areaSqKm: fraction * referenceAreaSqKm,
      };
    })
    .sort((a, b) => b.areaHectares - a.areaHectares);

  return {
    source: 'local-geotiff',
    requestedYearLabel: buffer.label,
    verifiedYear: null,
    verifiedYearMatch: null,
    verifiedRasterName: buffer.label,
    studyAreaName: targetName,
    totalValidPixels,
    nodataPixels,
    effectiveResolutionLabel: `${buffer.width} × ${buffer.height} px (muestreo vecino más cercano)`,
    totalGeodeticHa: referenceAreaHa,
    totalGeodeticSqKm: referenceAreaSqKm,
    calculationMethod:
      'Conteo directo de valores categóricos originales del GeoTIFF local (GeoTIFF.js), normalizado a superficie geodésica WGS84',
    attribution: buffer.attribution,
    tilesUsed: [buffer.label],
    classes,
    computedAt: new Date().toISOString(),
  };
}
