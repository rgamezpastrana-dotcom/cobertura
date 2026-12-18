import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_HOMOLOGATION_RULES,
  INEGI_ARCGIS_VECTOR_SOURCES,
  inferInegiConditionAndPhase,
  resolveGeneralizedGroup,
} from '../src/config/inegiCatalog.ts';
import { esriPolygonToGeoJson } from '../src/services/inegiArcgisRest.ts';
import {
  buildDefaultCrossProductMappings,
  COMMON_CROSS_PRODUCT_CLASSES,
  computeIndividualStatsFromRaster,
  RASTER_NODATA,
} from '../src/services/analysisService.ts';
import type { RasterSnapshot } from '../src/types/analysis.ts';
import {
  CHANGE_NODATA,
  computeChangeAnalysisGrid,
  computeGeodeticRowPixelAreasM2,
} from '../src/utils/changeAnalysisCore.ts';
import {
  computeStudyAreaMetrics,
  createGeodesicCircularBuffer,
} from '../src/utils/geometry.ts';
import {
  createFloat32GeoTiffBlob,
  createUint16GeoTiffBlob,
} from '../src/utils/geotiffWriter.ts';
import { validateHttpUrl } from '../src/utils/http.ts';

function assertAlmostEqual(actual: number, expected: number, relTol = 0.01, msg?: string) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1e-9, Math.abs(expected));
  assert.ok(
    diff / scale <= relTol,
    `${msg ?? 'Mismatch'}: expected ~${expected}, got ${actual} (relDiff=${(diff / scale).toFixed(6)})`
  );
}

describe('GeoCOVER — 1. Cálculos geodésicos de superficies', () => {
  it('calcula correctamente la superficie de un buffer circular geodésico de 10 km sin usar grados como metros', () => {
    const buffer = createGeodesicCircularBuffer(19.4326, -99.1332, 10, 'CDMX 10 km');
    assert.ok(buffer, 'El buffer circular geodésico debe generarse');
    const metrics = computeStudyAreaMetrics(buffer);

    // Área teórica de círculo r = 10 km: π * 10² ≈ 314.159 km² (31,415.9 ha)
    const expectedSqKm = Math.PI * 100;
    const expectedHa = expectedSqKm * 100;
    const expectedPerimeterKm = 2 * Math.PI * 10;

    assertAlmostEqual(metrics.areaSqKm, expectedSqKm, 0.015, 'Superficie en km²');
    assertAlmostEqual(metrics.areaHectares, expectedHa, 0.015, 'Superficie en ha');
    assertAlmostEqual(metrics.perimeterKm, expectedPerimeterKm, 0.015, 'Perímetro en km');
  });

  it('refleja la variación geodésica real por latitud en el área de píxeles WGS84', () => {
    const eqAreas = computeGeodeticRowPixelAreasM2([0, 0, 1, 1], 10, 10);
    const highLatAreas = computeGeodeticRowPixelAreasM2([0, 60, 1, 61], 10, 10);

    const eqTotalSqKm =
      eqAreas.reduce((sum, rowM2) => sum + rowM2 * 10, 0) / 1_000_000;
    const highLatTotalSqKm =
      highLatAreas.reduce((sum, rowM2) => sum + rowM2 * 10, 0) / 1_000_000;

    // 1° × 1° en el ecuador ≈ 12,309 km²; entre 60°–61° N ≈ cos(60.5°) ≈ 0.4924 del ecuador
    assertAlmostEqual(eqTotalSqKm, 12308.8, 0.01, 'Área 1°×1° en el ecuador');
    assertAlmostEqual(
      highLatTotalSqKm / eqTotalSqKm,
      Math.cos((60.5 * Math.PI) / 180),
      0.01,
      'Relación coseno latitudinal a 60° N'
    );
  });

  it('calcula estadísticas individuales desde códigos categóricos originales y separa área NoData', () => {
    const width = 4;
    const height = 2;
    // 8 píxeles: 4 de Bosque (2), 2 de Cultivos (5), 2 NoData (65535)
    const values = new Uint16Array([
      2, 2, 5, RASTER_NODATA,
      2, 2, 5, RASTER_NODATA,
    ]);
    const bbox: [number, number, number, number] = [-99.2, 19.3, -99.1, 19.4];
    const rowAreas = computeGeodeticRowPixelAreasM2(bbox, width, height);
    const totalHa =
      (rowAreas[0] * width + rowAreas[1] * width) / 10_000;

    const snap: RasterSnapshot = {
      id: 'snap-test',
      label: 'Esri 2024',
      productId: 'esri-s2',
      productLabel: 'Esri Sentinel-2 10m Land Cover',
      year: 2024,
      dateLabel: '2024',
      width,
      height,
      bbox,
      values,
      classes: [
        { code: 2, nameEs: 'Árboles', color: '#397D49', rgb: [57, 125, 73] },
        { code: 5, nameEs: 'Cultivos', color: '#E49635', rgb: [228, 150, 53] },
      ],
      resolutionLabel: '10 m',
      attribution: 'Esri',
    };

    const stats = computeIndividualStatsFromRaster(snap, totalHa);
    assert.equal(stats.categoriesPresentCount, 2);
    assert.equal(stats.dominantCategory?.code, 2);

    const trees = stats.categories.find((c) => c.code === 2);
    const crops = stats.categories.find((c) => c.code === 5);
    assert.ok(trees && crops);

    // Sobre los 6 píxeles válidos: 4/6 = 66.67% árboles, 2/6 = 33.33% cultivos
    assertAlmostEqual(trees.pctOfValidArea, (4 / 6) * 100, 0.01, '% árboles sobre área válida');
    assertAlmostEqual(crops.pctOfValidArea, (2 / 6) * 100, 0.01, '% cultivos sobre área válida');
    // Sobre los 8 píxeles totales: 2/8 = 25% NoData
    assertAlmostEqual(stats.nodataPctOfTotal, 25, 0.01, '% NoData sobre total AOI');
    assertAlmostEqual(
      stats.validAreaHa + stats.nodataAreaHa,
      stats.totalAoiAreaHa,
      0.001,
      'Conservación de área total = válida + NoData'
    );
  });
});

describe('GeoCOVER — 2. Matriz de transición, remuestreo y métricas temporales', () => {
  it('conserva áreas en la matriz N×N y calcula persistencia, pérdida, ganancia, cambio neto y tasa anual', () => {
    const classes = [
      { code: 1, nameEs: 'Agua', color: '#419BDF', rgb: [65, 155, 223] as [number, number, number] },
      { code: 2, nameEs: 'Bosque', color: '#2D6A4F', rgb: [45, 106, 79] as [number, number, number] },
      { code: 5, nameEs: 'Cultivos', color: '#E49635', rgb: [228, 150, 53] as [number, number, number] },
    ];
    // Cuadrícula 4×2 sobre el ecuador (filas simétricas -> misma área por píxel)
    const bbox: [number, number, number, number] = [0, -0.05, 0.2, 0.05];

    // T1: 4 Bosque (2), 2 Cultivos (5), 2 Agua (1)
    const t1 = new Uint16Array([
      2, 2, 5, 1,
      2, 2, 5, 1,
    ]);
    // T2 (5 años después): 2 Bosque persisten, 2 Bosque -> Cultivos, 1 Cultivo -> Bosque, 1 Cultivo persiste, 2 Agua persisten
    const t2 = new Uint16Array([
      2, 5, 5, 1,
      2, 5, 2, 1,
    ]);

    const res = computeChangeAnalysisGrid({
      t1: { width: 4, height: 2, bbox, values: t1 },
      t2: { width: 4, height: 2, bbox, values: t2 },
      remapT1: null,
      remapT2: null,
      commonClasses: classes,
      aoiRings: null,
      totalAoiAreaHa: 0,
      yearsElapsed: 5,
    });

    assert.ok(!('error' in res), 'El análisis de cambios debe completarse sin error');

    // Suma de toda la matriz == área válida de intersección
    const matrixSum = res.matrixHa.flat().reduce((a, b) => a + b, 0);
    assertAlmostEqual(matrixSum, res.validIntersectionAreaHa, 1e-6, 'Suma de matriz');

    // Persistencia: 2 Agua + 2 Bosque + 1 Cultivo = 5 de 8 píxeles (62.5%)
    assertAlmostEqual(res.persistencePct, 62.5, 1e-3, 'Porcentaje de persistencia');
    assertAlmostEqual(res.changedPct, 37.5, 1e-3, 'Porcentaje de cambio');
    assertAlmostEqual(res.persistencePct + res.changedPct, 100, 1e-6, 'Suma 100%');

    // Bosque (código 2): T1=4 px, T2=3 px, persistencia=2 px, pérdida=2 px, ganancia=1 px, neto=-1 px
    const forest = res.categoryMetrics.find((m) => m.code === 2);
    assert.ok(forest);
    assertAlmostEqual(
      forest.areaT1Ha,
      forest.persistenceHa + forest.grossLossHa,
      1e-6,
      'T1 = Persistencia + Pérdida bruta'
    );
    assertAlmostEqual(
      forest.areaT2Ha,
      forest.persistenceHa + forest.grossGainHa,
      1e-6,
      'T2 = Persistencia + Ganancia bruta'
    );
    assertAlmostEqual(
      forest.netChangeHa,
      forest.areaT2Ha - forest.areaT1Ha,
      1e-6,
      'Cambio neto'
    );
    assertAlmostEqual(
      forest.totalChangeHa,
      forest.grossLossHa + forest.grossGainHa,
      1e-6,
      'Cambio total'
    );

    const expectedAnnualRate = (Math.pow(3 / 4, 1 / 5) - 1) * 100;
    assert.ok(forest.annualRatePct !== null);
    assertAlmostEqual(
      forest.annualRatePct,
      expectedAnnualRate,
      1e-3,
      'Tasa anual compuesta FAO/Puyravaud'
    );
    assert.equal(res.hasTreeLossTransition, true, 'Debe marcar pérdida de cobertura arbórea');
  });

  it('utiliza estrictamente vecino más cercano al alinear resoluciones distintas (nunca interpola códigos)', () => {
    const bbox: [number, number, number, number] = [-99.1, 19.1, -99.0, 19.2];
    const classes = [
      { code: 10, nameEs: 'Bosque', color: '#2D6A4F', rgb: [45, 106, 79] as [number, number, number] },
      { code: 50, nameEs: 'Urbano', color: '#C4281B', rgb: [196, 40, 27] as [number, number, number] },
    ];
    // T1 (4×4) vs T2 (2×2) con códigos 10 y 50 únicamente
    const t1 = new Uint16Array(16).fill(10);
    t1[10] = 50;
    t1[15] = 50;
    const t2 = new Uint16Array([10, 50, 10, 50]);

    const res = computeChangeAnalysisGrid({
      t1: { width: 4, height: 4, bbox, values: t1 },
      t2: { width: 2, height: 2, bbox, values: t2 },
      remapT1: null,
      remapT2: null,
      commonClasses: classes,
      aoiRings: null,
      totalAoiAreaHa: 0,
      yearsElapsed: 1,
    });

    assert.ok(!('error' in res));
    for (const v of res.alignedT1) {
      assert.ok(v === 10 || v === 50 || v === CHANGE_NODATA, `Código interpolado inválido en T1: ${v}`);
    }
    for (const v of res.alignedT2) {
      assert.ok(v === 10 || v === 50 || v === CHANGE_NODATA, `Código interpolado inválido en T2: ${v}`);
    }
  });
});

describe('GeoCOVER — 3. Manejo estricto de máscaras NoData', () => {
  it('excluye píxeles NoData en T1, T2 o ambos de la matriz y reporta cada categoría de exclusión', () => {
    const bbox: [number, number, number, number] = [0, -0.05, 0.2, 0.05];
    const classes = [
      { code: 1, nameEs: 'Agua', color: '#419BDF', rgb: [65, 155, 223] as [number, number, number] },
      { code: 2, nameEs: 'Bosque', color: '#2D6A4F', rgb: [45, 106, 79] as [number, number, number] },
    ];
    // 4 píxeles: [0] válido en ambos, [1] NoData solo en T1, [2] NoData solo en T2, [3] NoData en ambos
    const t1 = new Uint16Array([2, CHANGE_NODATA, 2, CHANGE_NODATA]);
    const t2 = new Uint16Array([1, 2, CHANGE_NODATA, CHANGE_NODATA]);

    const res = computeChangeAnalysisGrid({
      t1: { width: 4, height: 1, bbox, values: t1 },
      t2: { width: 4, height: 1, bbox, values: t2 },
      remapT1: null,
      remapT2: null,
      commonClasses: classes,
      aoiRings: null,
      totalAoiAreaHa: 0,
      yearsElapsed: 2,
    });

    assert.ok(!('error' in res));

    // Exactamente 1 de 4 píxeles (25%) es válido en ambos; 75% excluido (25% T1, 25% T2, 25% ambos)
    assertAlmostEqual(res.excludedPctOfAoi, 75, 1e-3, 'Porcentaje excluido total');
    assertAlmostEqual(res.excludedOnlyT1InvalidHa, res.validIntersectionAreaHa, 1e-6, 'Solo T1 NoData');
    assertAlmostEqual(res.excludedOnlyT2InvalidHa, res.validIntersectionAreaHa, 1e-6, 'Solo T2 NoData');
    assertAlmostEqual(res.excludedBothInvalidHa, res.validIntersectionAreaHa, 1e-6, 'Ambos NoData');

    const matrixSum = res.matrixHa.flat().reduce((a, b) => a + b, 0);
    assertAlmostEqual(matrixSum, res.validIntersectionAreaHa, 1e-6, 'Ningún NoData entra en la matriz');
  });

  it('preserva códigos originales, NoData y referencia EPSG:4326 al escribir GeoTIFF Uint16 y Float32', async () => {
    const bbox: [number, number, number, number] = [-99.2, 19.3, -99.1, 19.4];
    const catBlob = createUint16GeoTiffBlob({
      values: new Uint16Array([10, 20, 65535, 80]),
      width: 2,
      height: 2,
      bbox,
      nodata: 65535,
    });
    const catBytes = new Uint8Array(await catBlob.arrayBuffer());
    const catAscii = new TextDecoder('ascii').decode(catBytes);
    assert.equal(catBytes[0], 0x49); // 'I'
    assert.equal(catBytes[1], 0x49); // 'I'
    assert.ok(catAscii.includes('65535'), 'GDAL_NODATA=65535 debe estar embebido en Uint16 GeoTIFF');

    const specBlob = createFloat32GeoTiffBlob({
      values: new Float32Array([0.45, Number.NaN, -0.12, 0.78]),
      width: 2,
      height: 2,
      bbox,
      nodata: -9999,
    });
    const specBytes = new Uint8Array(await specBlob.arrayBuffer());
    const specAscii = new TextDecoder('ascii').decode(specBytes);
    assert.ok(specAscii.includes('-9999'), 'GDAL_NODATA=-9999 debe estar embebido en Float32 GeoTIFF');
  });
});

describe('GeoCOVER — 4. Recodificación de categorías y homologación', () => {
  it('homologa correctamente Esri Sentinel-2 (2=Trees) y ESA WorldCover (10=Tree cover) sin cambios falsos', () => {
    const bbox: [number, number, number, number] = [0, -0.05, 0.1, 0.05];
    const esriSnap: RasterSnapshot = {
      id: 'esri-2020',
      label: 'Esri 2020',
      productId: 'esri-s2',
      productLabel: 'Esri Sentinel-2 10m',
      year: 2020,
      dateLabel: '2020',
      width: 2,
      height: 2,
      bbox,
      values: new Uint16Array([2, 2, 5, 1]), // Trees, Trees, Crops, Water
      classes: [
        { code: 1, nameEs: 'Agua', color: '#419BDF', rgb: [65, 155, 223] },
        { code: 2, nameEs: 'Árboles', color: '#397D49', rgb: [57, 125, 73] },
        { code: 5, nameEs: 'Cultivos', color: '#E49635', rgb: [228, 150, 53] },
      ],
      resolutionLabel: '10 m',
      attribution: 'Esri',
    };

    const esaSnap: RasterSnapshot = {
      id: 'esa-2021',
      label: 'ESA 2021',
      productId: 'esa-worldcover',
      productLabel: 'ESA WorldCover 10m',
      year: 2021,
      dateLabel: '2021',
      width: 2,
      height: 2,
      bbox,
      values: new Uint16Array([10, 40, 40, 80]), // Tree, Crop (change!), Crop, Water
      classes: [
        { code: 10, nameEs: 'Cobertura arbórea', color: '#006400', rgb: [0, 100, 0] },
        { code: 40, nameEs: 'Cultivos', color: '#F096FF', rgb: [240, 150, 255] },
        { code: 80, nameEs: 'Agua permanente', color: '#0064C8', rgb: [0, 100, 200] },
      ],
      resolutionLabel: '10 m',
      attribution: 'ESA',
    };

    const mappings = buildDefaultCrossProductMappings(esriSnap, esaSnap);
    const remapT1: Record<number, number> = {};
    const remapT2: Record<number, number> = {};
    for (const row of mappings) {
      if (row.sourceProduct === 'esri-s2') remapT1[row.sourceCode] = row.targetCode;
      if (row.sourceProduct === 'esa-worldcover') remapT2[row.sourceCode] = row.targetCode;
    }

    assert.equal(remapT1[2], 2, 'Esri Trees (2) -> Común 2');
    assert.equal(remapT2[10], 2, 'ESA Tree cover (10) -> Común 2');
    assert.equal(remapT1[5], 6, 'Esri Crops (5) -> Común 6');
    assert.equal(remapT2[40], 6, 'ESA Cropland (40) -> Común 6');
    assert.equal(remapT1[1], 1, 'Esri Water (1) -> Común 1');
    assert.equal(remapT2[80], 1, 'ESA Permanent water (80) -> Común 1');

    const res = computeChangeAnalysisGrid({
      t1: { width: 2, height: 2, bbox, values: esriSnap.values },
      t2: { width: 2, height: 2, bbox, values: esaSnap.values },
      remapT1,
      remapT2,
      commonClasses: COMMON_CROSS_PRODUCT_CLASSES,
      aoiRings: null,
      totalAoiAreaHa: 0,
      yearsElapsed: 1,
    });

    assert.ok(!('error' in res));
    // 3 de 4 píxeles persisten (75%), 1 píxel cambia de Bosque (2) a Cultivos (6) (25%)
    assertAlmostEqual(res.persistencePct, 75, 1e-3, 'Persistencia homologada');
    assertAlmostEqual(res.changedPct, 25, 1e-3, 'Cambio real homologado');
  });

  it('conserva claves INEGI, infiere condición y fase sucesional y aplica reglas de homologación editables', () => {
    const inferred = inferInegiConditionAndPhase(
      'Vegetación secundaria arbórea de bosque de pino',
      'VSa/BP'
    );
    assert.equal(inferred.condition, 'Secundaria');
    assert.equal(inferred.successionPhase, 'Arbórea (VSa)');

    const group = resolveGeneralizedGroup(
      'Vegetación secundaria arbórea de bosque de pino',
      'VSa/BP',
      DEFAULT_HOMOLOGATION_RULES
    );
    assert.equal(group, 'bosques-templados');

    // Regla personalizada del usuario tiene prioridad
    const customRules = [
      {
        id: 'custom-1',
        originalCode: 'VSa/BP',
        originalName: 'Vegetación secundaria arbórea de bosque de pino',
        generalizedGroupId: 'plantacion-forestal' as const,
        seriesEquivalenceNote: 'Prueba de recodificación manual',
        isCustom: true,
      },
      ...DEFAULT_HOMOLOGATION_RULES,
    ];
    const overriddenGroup = resolveGeneralizedGroup(
      'Vegetación secundaria arbórea de bosque de pino',
      'VSa/BP',
      customRules
    );
    assert.equal(overriddenGroup, 'plantacion-forestal');
  });

  it('valida protocolos HTTP/HTTPS y rechaza esquemas inseguros', () => {
    assert.equal(
      validateHttpUrl('https://ic.imagery1.arcgis.com/arcgis/rest/services'),
      'https://ic.imagery1.arcgis.com/arcgis/rest/services'
    );
    assert.throws(() => validateHttpUrl('javascript:alert(1)'));
    assert.throws(() => validateHttpUrl('not-a-valid-url'));
  });
});

describe('GeoCOVER — 5. Acceso vectorial ArcGIS REST del INEGI (Módulo 2)', () => {
  it('convierte rings Esri JSON (polígono con hueco y MultiPolygon) a GeoJSON válido RFC 7946', () => {
    // Esri outer ring = horario (clockwise), hueco = antihorario (counterclockwise)
    const outerCW = [
      [-97.2, 18.8],
      [-97.2, 18.9],
      [-97.1, 18.9],
      [-97.1, 18.8],
      [-97.2, 18.8],
    ];
    const holeCCW = [
      [-97.17, 18.83],
      [-97.13, 18.83],
      [-97.13, 18.87],
      [-97.17, 18.87],
      [-97.17, 18.83],
    ];
    const polyWithHole = esriPolygonToGeoJson({ rings: [outerCW, holeCCW] });
    assert.ok(polyWithHole);
    assert.equal(polyWithHole.type, 'Polygon');
    assert.equal(polyWithHole.coordinates.length, 2, 'Debe conservar 1 anillo exterior y 1 hueco');

    const secondOuterCW = [
      [-97.05, 18.8],
      [-97.05, 18.85],
      [-97.0, 18.85],
      [-97.0, 18.8],
      [-97.05, 18.8],
    ];
    const multiPoly = esriPolygonToGeoJson({
      rings: [outerCW, holeCCW, secondOuterCW],
    });
    assert.ok(multiPoly);
    assert.equal(multiPoly.type, 'MultiPolygon');
    assert.equal(multiPoly.coordinates.length, 2, 'Debe separar dos polígonos exteriores');
    assert.equal(multiPoly.coordinates[0].length, 2, 'El hueco debe asignarse al shell envolvente');
    assert.equal(multiPoly.coordinates[1].length, 1, 'El segundo shell no tiene huecos');
  });

  it('distingue correctamente claves oficiales INEGI VSA (arbórea) vs VSa (arbustiva) y campos DES_VEG/FASE_VS', () => {
    const arborea = inferInegiConditionAndPhase(
      'VEGETACIÓN SECUNDARIA ARBÓREA DE SELVA ALTA PERENNIFOLIA',
      'VSA/SAP',
      'Secundaria',
      'Arbórea'
    );
    assert.equal(arborea.condition, 'Secundaria');
    assert.equal(arborea.successionPhase, 'Arbórea (VSa)');

    const arbustiva = inferInegiConditionAndPhase(
      'VEGETACIÓN SECUNDARIA ARBUSTIVA DE SELVA ALTA PERENNIFOLIA',
      'VSa/SAP',
      'Secundaria',
      'Arbustiva'
    );
    assert.equal(arbustiva.condition, 'Secundaria');
    assert.equal(arbustiva.successionPhase, 'Arbustiva (VSs)');

    // Incluso sin nombre explícito, respeta la convención INEGI de mayúscula/minúscula
    const codeOnlyArbustiva = inferInegiConditionAndPhase('', 'VSa/BM');
    assert.equal(codeOnlyArbustiva.successionPhase, 'Arbustiva (VSs)');

    const agro = inferInegiConditionAndPhase(
      'AGRICULTURA DE TEMPORAL SEMIPERMANENTE Y PERMANENTE',
      'TSP',
      'No aplica'
    );
    assert.equal(agro.condition, 'Uso antrópico');
    assert.equal(agro.successionPhase, 'No aplica');
  });

  it('mantiene aislamiento estricto por serie con servicios independientes para Series I–VII', () => {
    const allSeries = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'] as const;
    const seenPrimaryUrls = new Set<string>();

    for (const s of allSeries) {
      const sources = INEGI_ARCGIS_VECTOR_SOURCES[s];
      assert.ok(
        sources.length >= 1,
        `La Serie ${s} debe contar con al menos un servicio vectorial configurado`
      );
      assert.ok(
        sources.every((src) => src.seriesId === s),
        `La Serie ${s} no debe asignar servicios vectoriales de otras series`
      );
      const primaryUrl = sources[0].url;
      assert.ok(
        !seenPrimaryUrls.has(primaryUrl),
        `La URL primaria de la Serie ${s} no debe repetirse en otra serie`
      );
      seenPrimaryUrls.add(primaryUrl);
    }
  });
});

