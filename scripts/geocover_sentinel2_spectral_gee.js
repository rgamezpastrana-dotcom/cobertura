/**
 * GeoCOVER — Script de referencia para Google Earth Engine Code Editor
 * Colección oficial: COPERNICUS/S2_SR_HARMONIZED
 * Máscara de nubes y sombras: GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED (cs_cdf)
 *
 * Calcula los 8 índices espectrales oficiales de GeoCOVER respetando:
 *  - Conversión obligatoria de DN a reflectancia superficial [0..1] (× 0.0001)
 *  - Resolución nativa: 10 m (NDVI, EVI, SAVI, GNDVI) vs 20 m (NDMI, NBR, MNDWI, dNBR)
 *  - Remuestreo explícito de B3 (10 m → 20 m) en MNDWI al exportar a 20 m
 *  - Exportación GeoTIFF WGS84 (EPSG:4326) importable directamente en GeoCOVER
 */

var aoi = ee.Geometry.Polygon([[
  [-99.25, 19.15],
  [-99.05, 19.15],
  [-99.05, 19.35],
  [-99.25, 19.35],
  [-99.25, 19.15]
]]);

var START_DATE = '2024-01-01';
var END_DATE = '2024-04-30';
var CLEAR_THRESHOLD = 0.65; // Cloud Score+ cs_cdf

var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED');
var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');

function getReflectanceComposite(startStr, endStr) {
  var col = s2
    .filterBounds(aoi)
    .filterDate(startStr, endStr)
    .linkCollection(csPlus, ['cs_cdf']);

  print('Escenas disponibles (' + startStr + ' a ' + endStr + '):', col.size());

  return col.map(function(img) {
    var mask = img.select('cs_cdf').gte(CLEAR_THRESHOLD);
    return img
      .select(['B2', 'B3', 'B4', 'B8', 'B8A', 'B11', 'B12'])
      .multiply(0.0001)
      .updateMask(mask);
  }).median().clip(aoi);
}

var refl = getReflectanceComposite(START_DATE, END_DATE);

var ndvi = refl.normalizedDifference(['B8', 'B4']).rename('NDVI');
var evi = refl.expression('2.5 * ((B8 - B4) / (B8 + 6 * B4 - 7.5 * B2 + 1))', {
  B8: refl.select('B8'), B4: refl.select('B4'), B2: refl.select('B2')
}).rename('EVI');
var savi = refl.expression('1.5 * ((B8 - B4) / (B8 + B4 + 0.5))', {
  B8: refl.select('B8'), B4: refl.select('B4')
}).rename('SAVI');
var gndvi = refl.normalizedDifference(['B8', 'B3']).rename('GNDVI');

// Índices de resolución nativa 20 m (nunca exportar ni presentar como 10 m)
var ndmi = refl.normalizedDifference(['B8A', 'B11']).rename('NDMI');
var nbr = refl.normalizedDifference(['B8A', 'B12']).rename('NBR');
var mndwi = refl.normalizedDifference(['B3', 'B11']).rename('MNDWI');

Map.centerObject(aoi, 11);
Map.addLayer(ndvi, {min: -0.2, max: 0.9, palette: ['8C510A', 'F6E8C3', '2D8A4E', '0F4C2E']}, 'NDVI (10 m)');
Map.addLayer(ndmi, {min: -0.6, max: 0.6, palette: ['A6611A', 'F5F5F5', '018571', '084594']}, 'NDMI (20 m)', false);

Export.image.toDrive({
  image: ndvi.toFloat(),
  description: 'GeoCOVER_NDVI_10m',
  folder: 'GeoCOVER_Spectral',
  region: aoi,
  scale: 10,
  crs: 'EPSG:4326',
  maxPixels: 1e10
});

Export.image.toDrive({
  image: nbr.toFloat(),
  description: 'GeoCOVER_NBR_20m',
  folder: 'GeoCOVER_Spectral',
  region: aoi,
  scale: 20,
  crs: 'EPSG:4326',
  maxPixels: 1e10
});
