import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { SPECTRAL_INDEX_MAP } from '../config/spectralIndices';
import type { SpectralQueryConfig } from '../types/spectral';

export function generateSentinel2SpectralGeeScript(params: {
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string;
  query: SpectralQueryConfig;
  startDate: string;
  endDate: string;
  periodLabel: string;
}): string {
  const {
    studyAreaFeature,
    studyAreaName,
    query,
    startDate,
    endDate,
    periodLabel,
  } = params;

  const def = SPECTRAL_INDEX_MAP[query.indexId];
  const geomJson = studyAreaFeature
    ? JSON.stringify(studyAreaFeature.geometry)
    : JSON.stringify({
        type: 'Polygon',
        coordinates: [
          [
            [-99.25, 19.15],
            [-99.05, 19.15],
            [-99.05, 19.35],
            [-99.25, 19.35],
            [-99.25, 19.15],
          ],
        ],
      });

  const safeName =
    (studyAreaName || 'area_estudio')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 36) || 'area_estudio';

  const isDnbr = query.indexId === 'dNBR';

  return `/**
 * GeoCOVER — Script reproducible para Google Earth Engine Code Editor
 * Colección: COPERNICUS/S2_SR_HARMONIZED
 * Máscara de nubes y sombras: GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED (cs_cdf)
 *
 * Índice configurado: ${query.indexId} (${def.nameEs})
 * Fórmula: ${def.formula}
 * Resolución efectiva respetada: ${def.effectiveResolutionM} m
 * Documentación de bandas: ${def.resamplingDocumentation}
 *
 * Nota científica: los valores numéricos de índices espectrales no representan
 * categorías universales de calidad ecológica; interprétense en contexto local.
 */

var aoi = ee.Geometry(${geomJson});
Map.centerObject(aoi, 11);
Map.addLayer(aoi, {color: '1B4332'}, 'Área de estudio (${studyAreaName || 'AOI'})');

var CLEAR_THRESHOLD = ${query.cloudScoreThreshold.toFixed(2)}; // Umbral Cloud Score+ (cs_cdf)
var REDUCER_MODE = '${query.compositeReducer}'; // 'median' | 'mean'
var TARGET_INDEX = '${query.indexId}';
var EXPORT_SCALE = ${def.effectiveResolutionM}; // Respeta estrictamente 10 m o 20 m

var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED');
var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');

function buildMaskedReflectanceComposite(startStr, endStr) {
  var filtered = s2
    .filterBounds(aoi)
    .filterDate(startStr, endStr)
    .linkCollection(csPlus, ['cs_cdf']);

  print('Escenas COPERNICUS/S2_SR_HARMONIZED (' + startStr + ' a ' + endStr + '):', filtered.size());

  var maskedRefl = filtered.map(function(img) {
    var clearMask = img.select('cs_cdf').gte(CLEAR_THRESHOLD);
    // Conversión obligatoria de DN a reflectancia superficial [0..1] (÷ 10000)
    return img
      .select(['B2', 'B3', 'B4', 'B8', 'B8A', 'B11', 'B12'])
      .multiply(0.0001)
      .updateMask(clearMask);
  });

  return REDUCER_MODE === 'mean'
    ? maskedRefl.mean().clip(aoi)
    : maskedRefl.median().clip(aoi);
}

function computeIndex(reflImg, idxName) {
  if (idxName === 'NDVI') {
    return reflImg.normalizedDifference(['B8', 'B4']).rename('NDVI');
  }
  if (idxName === 'EVI') {
    return reflImg.expression(
      '2.5 * ((B8 - B4) / (B8 + 6.0 * B4 - 7.5 * B2 + 1.0))',
      { B8: reflImg.select('B8'), B4: reflImg.select('B4'), B2: reflImg.select('B2') }
    ).rename('EVI');
  }
  if (idxName === 'SAVI') {
    return reflImg.expression(
      '1.5 * ((B8 - B4) / (B8 + B4 + 0.5))',
      { B8: reflImg.select('B8'), B4: reflImg.select('B4') }
    ).rename('SAVI');
  }
  if (idxName === 'GNDVI') {
    return reflImg.normalizedDifference(['B8', 'B3']).rename('GNDVI');
  }
  if (idxName === 'NDMI') {
    return reflImg.normalizedDifference(['B8A', 'B11']).rename('NDMI');
  }
  if (idxName === 'NBR') {
    return reflImg.normalizedDifference(['B8A', 'B12']).rename('NBR');
  }
  if (idxName === 'MNDWI') {
    // B3 (10 m) se remuestrea a la cuadrícula de 20 m de B11 al exportar con scale = 20
    return reflImg.normalizedDifference(['B3', 'B11']).rename('MNDWI');
  }
  return reflImg.normalizedDifference(['B8', 'B4']).rename('NDVI');
}

${
  isDnbr
    ? `// Cálculo de dNBR = NBR anterior - NBR posterior (resolución nativa 20 m)
var preRefl = buildMaskedReflectanceComposite('${query.prePeriod.startDate}', '${query.prePeriod.endDate}');
var postRefl = buildMaskedReflectanceComposite('${query.postPeriod.startDate}', '${query.postPeriod.endDate}');
var nbrPre = computeIndex(preRefl, 'NBR');
var nbrPost = computeIndex(postRefl, 'NBR');
var resultImg = nbrPre.subtract(nbrPost).rename('dNBR').toFloat();`
    : `var reflComposite = buildMaskedReflectanceComposite('${startDate}', '${endDate}');
var resultImg = computeIndex(reflComposite, TARGET_INDEX).toFloat();`
}

var visParams = {
  min: ${def.displayMin},
  max: ${def.displayMax},
  palette: [${def.colorStops.map((s) => `'${s.hex.replace('#', '')}'`).join(', ')}]
};

Map.addLayer(resultImg, visParams, '${query.indexId} (${periodLabel}) · ${def.effectiveResolutionM} m');

// Estadísticas descriptivas sobre el área de estudio (escala nativa ${def.effectiveResolutionM} m)
var stats = resultImg.reduceRegion({
  reducer: ee.Reducer.mean()
    .combine({reducer2: ee.Reducer.median(), sharedInputs: true})
    .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true})
    .combine({reducer2: ee.Reducer.minMax(), sharedInputs: true}),
  geometry: aoi,
  scale: EXPORT_SCALE,
  maxPixels: 1e10
});
print('Estadísticas ${query.indexId}:', stats);

// Exportación GeoTIFF (EPSG:4326) compatible para importación directa en GeoCOVER
Export.image.toDrive({
  image: resultImg,
  description: 'GeoCOVER_${query.indexId}_${safeName}_${def.effectiveResolutionM}m',
  folder: 'GeoCOVER_Spectral',
  region: aoi,
  scale: EXPORT_SCALE,
  crs: 'EPSG:4326',
  maxPixels: 1e10,
  fileFormat: 'GeoTIFF'
});
`;
}
