/**
 * GeoCOVER — Script independiente para Google Earth Engine Code Editor
 * Colección oficial: GOOGLE/DYNAMICWORLD/V1
 * Documentación: https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1
 *
 * Uso:
 *  1. Pegue este script en https://code.earthengine.google.com/
 *  2. Dibuje un polígono en el mapa (o pegue su GeoJSON en USER_AOI_GEOJSON).
 *  3. Ajuste periodo, método de composición ('label-mode' o 'max-mean-prob')
 *     y filtros de calidad (umbral de probabilidad y mínimo de observaciones válidas).
 *  4. Ejecute (Run) para visualizar clasificación, confianza, observaciones válidas,
 *     disponibilidad de imágenes y áreas reales por clase, y lance las tareas en Tasks
 *     para exportar GeoTIFF (EPSG:4326 COG) y CSV listos para importar en GeoCOVER.
 */

// ============================================================================
// 1. ÁREA DE ESTUDIO (dibujada en GEE o pegada como GeoJSON)
// ============================================================================
var USER_AOI_GEOJSON = null; // Opcional: pegue aquí el objeto geometry de GeoCOVER
var DEFAULT_AOI = ee.Geometry.Rectangle([-99.38, 19.05, -98.94, 19.48]);

function getActiveAoi() {
  var drawn = Map.drawingTools().layers();
  if (drawn.length() > 0 && drawn.get(0).geometries().length() > 0) {
    return drawn.get(0).toGeometry();
  }
  if (USER_AOI_GEOJSON) {
    return ee.Geometry(USER_AOI_GEOJSON);
  }
  return DEFAULT_AOI;
}

// ============================================================================
// 2. CONFIGURACIÓN TEMPORAL Y DE PROCESAMIENTO
// ============================================================================
var CONFIG = {
  startDate: '2024-01-01',          // YYYY-MM-DD (>= 2015-06-27)
  endDate: '2024-12-31',            // YYYY-MM-DD (inclusive)
  compositeMethod: 'label-mode',    // 'label-mode' | 'max-mean-prob'
  minProbability: 0.50,             // Umbral mínimo de probabilidad [0.0 - 0.95]
  minValidObs: 3,                   // Mínimo de observaciones válidas por píxel
  includeNineProbBands: false,      // true = 11 bandas (9 probs + confidence + valid_obs)
  exportMonthlySeries: false,       // true = encola un GeoTIFF mensual por cada mes del año
  exportFolder: 'GeoCOVER_DynamicWorld',
  exportPrefix: 'dw_geocover_2024'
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
// 3. FUNCIÓN DE COMPOSICIÓN, MÁSCARAS Y ESTADÍSTICAS REALES
// ============================================================================
function processDynamicWorldPeriod(aoi, startDate, endDate, method, minProb, minObs) {
  var endExclusive = ee.Date(endDate).advance(1, 'day');
  var col = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1')
    .filterBounds(aoi)
    .filterDate(startDate, endExclusive);

  var imageCount = col.size();

  // Conserva máscaras originales; píxeles sin observaciones quedan con valid_obs = 0
  var validObs = col.select('label').count().unmask(0).toUint16().rename('valid_obs');
  var meanProbs = col.select(PROB_BANDS).mean().toFloat();

  var rawLabel;
  var confidence;

  if (method === 'max-mean-prob') {
    rawLabel = meanProbs.toArray().arrayArgmax().arrayGet([0]).toUint8().rename('label');
    confidence = meanProbs.reduce(ee.Reducer.max()).toFloat().rename('confidence');
  } else {
    rawLabel = col.select('label').reduce(ee.Reducer.mode()).toUint8().rename('label');
    confidence = meanProbs.reduce(ee.Reducer.max()).toFloat().rename('confidence');
  }

  var qualityMask = validObs.gte(minObs).and(confidence.gte(minProb));
  var maskedLabel = rawLabel.updateMask(qualityMask).clip(aoi).rename('label');
  var maskedConf = confidence.updateMask(qualityMask).clip(aoi).rename('confidence');
  var maskedObs = validObs.updateMask(validObs.gt(0)).clip(aoi).rename('valid_obs');
  var maskedProbs = meanProbs.updateMask(qualityMask).clip(aoi);

  // Cálculo de superficies mediante área real de píxeles (ee.Image.pixelArea())
  var areaImgHa = ee.Image.pixelArea().divide(10000).rename('area_ha');
  var grouped = areaImgHa.addBands(maskedLabel).reduceRegion({
    reducer: ee.Reducer.sum().group({ groupField: 1, groupName: 'class_code' }),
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
    var pct = ee.Algorithms.If(totalValidHa.gt(0), ha.divide(totalValidHa).multiply(100), 0);
    return ee.Feature(null, {
      class_code: code,
      band_name: ee.List(PROB_BANDS).get(code),
      class_name_es: ee.List(CLASS_NAMES_ES).get(code),
      area_ha: ha,
      area_km2: ha.divide(100),
      percentage: pct,
      start_date: startDate,
      end_date: endDate,
      composite_method: method,
      min_probability: minProb,
      min_valid_obs: minObs,
      scene_count: imageCount
    });
  }));

  return {
    collection: col,
    imageCount: imageCount,
    label: maskedLabel,
    confidence: maskedConf,
    validObs: maskedObs,
    meanProbs: maskedProbs,
    statsTable: statsTable
  };
}

// ============================================================================
// 4. EJECUCIÓN PRINCIPAL Y EXPORTACIÓN
// ============================================================================
var aoi = getActiveAoi();
var result = processDynamicWorldPeriod(
  aoi,
  CONFIG.startDate,
  CONFIG.endDate,
  CONFIG.compositeMethod,
  CONFIG.minProbability,
  CONFIG.minValidObs
);

print('Colección oficial:', 'GOOGLE/DYNAMICWORLD/V1');
print('Periodo analizado:', CONFIG.startDate, 'a', CONFIG.endDate);
print('Disponibilidad efectiva de imágenes:', result.imageCount);
print('Superficies reales por clase (ha, km², %):', result.statsTable);

Map.centerObject(aoi, 11);
Map.addLayer(aoi, {color: '1B4332'}, 'Área de estudio (AOI)', false);
Map.addLayer(result.label, {min: 0, max: 8, palette: DW_PALETTE}, 'Dynamic World — Clasificación');
Map.addLayer(result.confidence, {min: 0, max: 1, palette: ['440154', '31688E', '35B779', 'FDE725']}, 'Dynamic World — Confianza', false);
Map.addLayer(result.validObs, {min: 1, max: 20, palette: ['E6F0EA', '74C69D', '2D6A4F', '0F291E']}, 'Dynamic World — Observaciones válidas', false);

var exportImage = CONFIG.includeNineProbBands
  ? result.meanProbs.addBands(result.confidence).addBands(result.validObs.unmask(0).toFloat()).toFloat()
  : result.label.unmask(255).toFloat().addBands(result.confidence.unmask(-1).toFloat()).addBands(result.validObs.unmask(0).toFloat());

Export.image.toDrive({
  image: exportImage,
  description: CONFIG.exportPrefix + '_geotiff',
  folder: CONFIG.exportFolder,
  fileNamePrefix: CONFIG.exportPrefix,
  region: aoi,
  scale: 10,
  crs: 'EPSG:4326',
  maxPixels: 1e10,
  formatOptions: { cloudOptimized: true }
});

Export.table.toDrive({
  collection: result.statsTable,
  description: CONFIG.exportPrefix + '_stats_csv',
  folder: CONFIG.exportFolder,
  fileNamePrefix: CONFIG.exportPrefix + '_stats',
  fileFormat: 'CSV'
});

// Exportación opcional de serie mensual para animaciones temporales en GeoCOVER
if (CONFIG.exportMonthlySeries) {
  var targetYear = Number(CONFIG.startDate.slice(0, 4));
  for (var m = 1; m <= 12; m++) {
    var mStr = (m < 10 ? '0' : '') + m;
    var mStart = ee.Date.fromYMD(targetYear, m, 1);
    var mEnd = mStart.advance(1, 'month').advance(-1, 'day');
    var monthly = processDynamicWorldPeriod(
      aoi,
      mStart.format('YYYY-MM-dd').getInfo(),
      mEnd.format('YYYY-MM-dd').getInfo(),
      CONFIG.compositeMethod,
      CONFIG.minProbability,
      CONFIG.minValidObs
    );
    var mImg = monthly.label.unmask(255).toFloat()
      .addBands(monthly.confidence.unmask(-1).toFloat())
      .addBands(monthly.validObs.unmask(0).toFloat());
    Export.image.toDrive({
      image: mImg,
      description: CONFIG.exportPrefix + '_' + targetYear + '_' + mStr,
      folder: CONFIG.exportFolder,
      fileNamePrefix: CONFIG.exportPrefix + '_' + targetYear + '_' + mStr,
      region: aoi,
      scale: 10,
      crs: 'EPSG:4326',
      maxPixels: 1e10,
      formatOptions: { cloudOptimized: true }
    });
  }
}
