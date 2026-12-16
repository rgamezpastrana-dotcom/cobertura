import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { DynamicWorldTemporalQuery } from '../types/dynamicWorld';

/**
 * Generates a standalone, ready-to-run Google Earth Engine Code Editor script
 * using exclusively GOOGLE/DYNAMICWORLD/V1, pre-configured with the active
 * GeoCOVER Study Area, temporal period, composition method, quality filters,
 * and GeoTIFF/CSV export tasks directly compatible with GeoCOVER import.
 */
export function generateDynamicWorldGeeScript(params: {
  studyAreaFeature: Feature<Polygon | MultiPolygon> | null;
  studyAreaName: string | null;
  query: DynamicWorldTemporalQuery;
  startDate: string;
  endDate: string;
  periodLabel: string;
}): string {
  const { studyAreaFeature, studyAreaName, query, startDate, endDate, periodLabel } =
    params;

  const safePrefix = (studyAreaName || 'area_estudio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);

  const safePeriod = periodLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const geometryBlock = studyAreaFeature
    ? `// Área de estudio importada desde GeoCOVER: ${studyAreaName || 'AOI'}
var aoiGeoJson = ${JSON.stringify(studyAreaFeature.geometry)};
var aoi = ee.Geometry(aoiGeoJson);`
    : `// Defina su polígono en GEE Code Editor o reemplace estas coordenadas (WGS84):
var aoi = ee.Geometry.Rectangle([-99.38, 19.05, -98.94, 19.48]);`;

  return `/**
 * GeoCOVER — Script independiente para Google Earth Engine Code Editor
 * Colección oficial: GOOGLE/DYNAMICWORLD/V1
 * Documentación: https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1
 *
 * Funcionalidades:
 *  1. Define el área de estudio (polígono de GeoCOVER o geometría dibujada en GEE).
 *  2. Consulta la disponibilidad real de escenas Sentinel-2 / Dynamic World V1 en el periodo.
 *  3. Construye la composición mediante:
 *     - 'label-mode': moda temporal de la banda 'label'
 *     - 'max-mean-prob': clase con mayor probabilidad media a partir de las 9 bandas de probabilidad
 *  4. Aplica filtros de umbral de probabilidad mínima y mínimo de observaciones válidas,
 *     preservando las máscaras originales (NoData = 255 en exportación de clase).
 *  5. Calcula superficies reales por clase usando ee.Image.pixelArea() (m² -> ha y km²).
 *  6. Exporta GeoTIFF multibanda ([label, confidence, valid_obs] o 11 bandas con probabilidades)
 *     y CSV de estadísticas directamente importables en GeoCOVER.
 */

// ============================================================================
// 1. PARÁMETROS CONFIGURABLES
// ============================================================================
${geometryBlock}

var CONFIG = {
  startDate: '${startDate}',        // Fecha inicial inclusive (YYYY-MM-DD, >= 2015-06-27)
  endDate: '${endDate}',            // Fecha final inclusive (se suma 1 día para filtro exclusivo)
  compositeMethod: '${query.compositeMethod}', // 'label-mode' | 'max-mean-prob'
  minProbability: ${query.minProbability.toFixed(2)},             // Umbral mínimo de probabilidad [0.0 - 0.95]
  minValidObs: ${query.minValidObs},                   // Número mínimo de observaciones válidas por píxel
  includeNineProbBands: false,      // true = exporta 11 bandas (9 probs + confidence + valid_obs)
  exportFolder: 'GeoCOVER_DynamicWorld',
  exportPrefix: 'dw_${safePrefix || 'aoi'}_${safePeriod || 'periodo'}'
};

var PROB_BANDS = [
  'water', 'trees', 'grass', 'flooded_vegetation',
  'crops', 'shrub_and_scrub', 'built', 'bare', 'snow_and_ice'
];

var DW_PALETTE = [
  '419BDF', '397D49', '88B053', '7A87C6',
  'E49635', 'DFC35A', 'C4281B', 'A59B8F', 'B39FE1'
];

var CLASS_NAMES_ES = [
  'Agua', 'Árboles / Cobertura arbórea', 'Pastizal / Herbazal',
  'Vegetación inundada', 'Cultivos', 'Matorral y arbustos',
  'Zona construida', 'Suelo desnudo', 'Nieve y hielo'
];

// ============================================================================
// 2. CONSULTA DE DISPONIBILIDAD REAL EN GOOGLE/DYNAMICWORLD/V1
// ============================================================================
var endExclusive = ee.Date(CONFIG.endDate).advance(1, 'day');

var dwCollection = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1')
  .filterBounds(aoi)
  .filterDate(CONFIG.startDate, endExclusive);

var imageCount = dwCollection.size();
print('Colección:', 'GOOGLE/DYNAMICWORLD/V1');
print('Periodo:', CONFIG.startDate, 'a', CONFIG.endDate);
print('Número efectivo de imágenes disponibles en el AOI:', imageCount);
print('Fechas disponibles (primeras 20):', dwCollection.limit(20).aggregate_array('system:time_start').map(function(ts) {
  return ee.Date(ts).format('YYYY-MM-dd');
}));

// ============================================================================
// 3. COMPOSICIÓN TEMPORAL, CONFIANZA Y OBSERVACIONES VÁLIDAS
// ============================================================================
function buildDynamicWorldComposite(col, region, method, minProb, minObs) {
  // Conteo de observaciones válidas no enmascaradas por píxel (conserva máscara original)
  var validObs = col.select('label').count().unmask(0).toUint16().rename('valid_obs');
  var hasObsMask = validObs.gte(minObs);

  // Probabilidad media de cada una de las 9 bandas
  var meanProbs = col.select(PROB_BANDS).mean().toFloat();

  var rawLabel;
  var confidence;

  if (method === 'max-mean-prob') {
    // Alternativa: clase con mayor probabilidad media durante el periodo
    var probArray = meanProbs.toArray();
    rawLabel = probArray.arrayArgmax().arrayGet([0]).toUint8().rename('label');
    confidence = meanProbs.reduce(ee.Reducer.max()).toFloat().rename('confidence');
  } else {
    // Moda temporal de la banda 'label' + probabilidad media de la clase ganadora
    rawLabel = col.select('label').reduce(ee.Reducer.mode()).toUint8().rename('label');
    // Probabilidad media correspondiente a la clase modal
    var maxMeanProb = meanProbs.reduce(ee.Reducer.max()).toFloat();
    confidence = maxMeanProb.rename('confidence');
  }

  // Máscara combinada: mínimo de observaciones válidas Y umbral de probabilidad
  var qualityMask = hasObsMask.and(confidence.gte(minProb));

  var maskedLabel = rawLabel.updateMask(qualityMask).rename('label');
  var maskedConfidence = confidence.updateMask(qualityMask).rename('confidence');
  var clippedObs = validObs.updateMask(validObs.gt(0)).clip(region);

  return {
    label: maskedLabel.clip(region),
    confidence: maskedConfidence.clip(region),
    validObs: clippedObs,
    meanProbs: meanProbs.updateMask(qualityMask).clip(region),
    qualityMask: qualityMask.clip(region)
  };
}

var comp = buildDynamicWorldComposite(
  dwCollection,
  aoi,
  CONFIG.compositeMethod,
  CONFIG.minProbability,
  CONFIG.minValidObs
);

// ============================================================================
// 4. VISUALIZACIÓN EN EARTH ENGINE CODE EDITOR
// ============================================================================
Map.centerObject(aoi, 11);
Map.addLayer(aoi, {color: '1B4332'}, 'Área de estudio (AOI)', false);
Map.addLayer(
  comp.label,
  {min: 0, max: 8, palette: DW_PALETTE},
  'Dynamic World — Clasificación (' + CONFIG.compositeMethod + ')'
);
Map.addLayer(
  comp.confidence,
  {min: 0, max: 1, palette: ['440154', '31688E', '35B779', 'FDE725']},
  'Dynamic World — Confianza del modelo',
  false
);
Map.addLayer(
  comp.validObs,
  {min: 1, max: 20, palette: ['E6F0EA', '74C69D', '2D6A4F', '0F291E']},
  'Dynamic World — Observaciones válidas por píxel',
  false
);

// ============================================================================
// 5. SUPERFICIES MEDIANTE ÁREA REAL DE PÍXELES (ee.Image.pixelArea())
// ============================================================================
var areaImgHa = ee.Image.pixelArea().divide(10000).rename('area_ha');
var grouped = areaImgHa.addBands(comp.label).reduceRegion({
  reducer: ee.Reducer.sum().group({
    groupField: 1,
    groupName: 'class_code'
  }),
  geometry: aoi,
  scale: 10,
  maxPixels: 1e10,
  bestEffort: true
});

var groups = ee.List(grouped.get('groups'));
var totalValidHa = ee.Number(groups.map(function(g) {
  return ee.Dictionary(g).getNumber('sum');
}).reduce(ee.Reducer.sum()));

var statsTable = ee.FeatureCollection(groups.map(function(g) {
  var d = ee.Dictionary(g);
  var code = d.getNumber('class_code').int();
  var ha = d.getNumber('sum');
  var km2 = ha.divide(100);
  var pct = ee.Algorithms.If(totalValidHa.gt(0), ha.divide(totalValidHa).multiply(100), 0);
  return ee.Feature(null, {
    class_code: code,
    band_name: ee.List(PROB_BANDS).get(code),
    class_name_es: ee.List(CLASS_NAMES_ES).get(code),
    area_ha: ha,
    area_km2: km2,
    percentage: pct,
    start_date: CONFIG.startDate,
    end_date: CONFIG.endDate,
    composite_method: CONFIG.compositeMethod,
    min_probability: CONFIG.minProbability,
    min_valid_obs: CONFIG.minValidObs,
    scene_count: imageCount
  });
}));

print('Superficies por clase (ha, km², %) — Área real de píxeles:', statsTable);

// ============================================================================
// 6. EXPORTACIÓN COMPATIBLE CON GeoCOVER (GeoTIFF COG + CSV)
// ============================================================================
// Codificación GeoTIFF compatible con GeoCOVER:
//  - Banda 1 (label): 0..8 (NoData = 255)
//  - Banda 2 (confidence): 0..10000 (escala x10000; 65535 = NoData) -> o Float32
//  - Banda 3 (valid_obs): conteo entero de observaciones válidas
var exportRaster = CONFIG.includeNineProbBands
  ? comp.meanProbs
      .addBands(comp.confidence)
      .addBands(comp.validObs.unmask(0).toFloat())
      .toFloat()
  : comp.label.unmask(255).toFloat()
      .addBands(comp.confidence.unmask(-1).toFloat())
      .addBands(comp.validObs.unmask(0).toFloat());

Export.image.toDrive({
  image: exportRaster,
  description: CONFIG.exportPrefix + '_geotiff',
  folder: CONFIG.exportFolder,
  fileNamePrefix: CONFIG.exportPrefix,
  region: aoi,
  scale: 10,
  crs: 'EPSG:4326',
  maxPixels: 1e10,
  formatOptions: {
    cloudOptimized: true
  }
});

Export.table.toDrive({
  collection: statsTable,
  description: CONFIG.exportPrefix + '_stats_csv',
  folder: CONFIG.exportFolder,
  fileNamePrefix: CONFIG.exportPrefix + '_stats',
  fileFormat: 'CSV'
});
`;
}
