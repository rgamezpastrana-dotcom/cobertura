import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  DEFAULT_HOMOLOGATION_RULES,
  INEGI_SERIES_MAP,
} from '../src/config/inegiCatalog';
import {
  INEGI_MGEE_2025_METADATA,
  INEGI_MGEE_2025_STATES,
} from '../src/data/inegiMexicoStates';
import {
  ADMINISTRATIVE_BOUNDARY_SYMBOLOGY,
  createMexicoNationalEquirectangularProjection,
  dissolveMunicipalitiesIntoStateBoundaries,
  findOfficialIntersectingStates,
  getNationalMexicoOuterContour,
  PT_TO_MM,
  type InegiMunicipalityFeature,
} from '../src/services/aoiReportCartography';
import {
  computeSafeMapCanvasDimensions,
  formatScaleDistance,
  pickNiceScaleMeters,
} from '../src/services/aoiReportMapRenderer';
import { generateAoiScientificPdfReport } from '../src/services/aoiReportPdf';
import {
  buildAoiReportFilename,
  buildInegiAoiReportSnapshot,
  formatReportNumber,
  generateDeterministicInterpretation,
} from '../src/services/aoiReportSnapshot';
import {
  DEFAULT_AOI_REPORT_CONFIG,
  type AoiReportConfig,
} from '../src/types/aoiReport';
import type { StudyAreaState } from '../src/types/geospatial';
import type {
  InegiCondition,
  InegiSeriesId,
  InegiSuccessionPhase,
  InegiVectorDataset,
  InegiVectorFeature,
} from '../src/types/mexicoVegetation';
import { computeInegiStatistics } from '../src/services/inegiVegetation';
import { computeStudyAreaMetrics } from '../src/utils/geometry';
import {
  MISSING_THEMATIC_CODE_LABEL,
  NO_THEMATIC_CODES_METADATA_NOTE,
  pickOfficialThematicCodeFromProps,
} from '../src/utils/thematicCode';

function makeRectPolygon(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

function makeStudyArea(
  name: string,
  feature: Feature<Polygon | MultiPolygon>
): StudyAreaState {
  return {
    name,
    source: 'draw-polygon',
    sourceAttribution: 'Delimitación de prueba GeoCOVER',
    bufferRadiusKm: null,
    feature,
    metrics: computeStudyAreaMetrics(feature),
    validation: {
      isValid: true,
      crsDetected: 'EPSG:4326',
      wasReprojected: false,
      selfIntersectionCount: 0,
      warnings: [],
    },
    updatedAt: '2026-12-17T10:00:00.000Z',
  };
}

function makeInegiFeature(params: {
  id: string;
  geometry: Polygon | MultiPolygon;
  code: string;
  name: string;
  seriesId: InegiSeriesId;
  condition?: InegiCondition;
  successionPhase?: InegiSuccessionPhase;
  formation?: string;
  rawAttributes?: Record<string, unknown>;
}): InegiVectorFeature {
  const areaSqM = turf.area({
    type: 'Feature',
    properties: {},
    geometry: params.geometry,
  });
  const seriesMeta = INEGI_SERIES_MAP[params.seriesId];
  return {
    type: 'Feature',
    geometry: params.geometry,
    properties: {
      __id: params.id,
      originalCode: params.code,
      originalName: params.name,
      condition: params.condition ?? 'Primaria',
      successionPhase: params.successionPhase ?? 'No aplica',
      seriesId: params.seriesId,
      referenceYear: seriesMeta.referenceYear,
      areaHectares: areaSqM / 10_000,
      areaSqKm: areaSqM / 1_000_000,
      sourceLabel: `INEGI USyV ${seriesMeta.label} (${seriesMeta.referenceYear})`,
      rawAttributes: params.rawAttributes ?? {
        CVE_UNION: params.code,
        DESCRIPCIO: params.name,
        ...(params.formation ? { FORM_VEG: params.formation } : {}),
      },
    },
  };
}

function makeDataset(
  seriesId: InegiSeriesId,
  features: InegiVectorFeature[]
): InegiVectorDataset {
  const seriesMeta = INEGI_SERIES_MAP[seriesId];
  const serviceUrl =
    seriesId === 'VII'
      ? 'https://geomaticasig1.semarnat.gob.mx/arcgis/rest/services/siatsa/Ambiental_Ecosistemas_Biodiversidad/MapServer/1'
      : 'https://geomaticasig1.semarnat.gob.mx/arcgis/rest/services/siatsa/Ambiental_Ecosistemas_Biodiversidad/MapServer/2';
  return {
    id: `ds-${seriesId}`,
    seriesId,
    referenceYear: seriesMeta.referenceYear,
    scopeLabel: 'Área de estudio AOI',
    accessMethod: 'arcgis-rest',
    sourceUrlOrFile: serviceUrl,
    crsDetected: 'EPSG:4326 (WGS 84)',
    wasReprojected: false,
    totalSourceFeatures: features.length,
    label: `SEMARNAT SIATSA · INEGI USyV ${seriesMeta.label}`,
    loadedAt: '2026-12-17T10:00:00.000Z',
    features,
    clippedToStudyArea: true,
    studyAreaName: 'Prueba AOI',
    arcgisMeta: {
      serviceName: `Vegetación y uso del suelo ${seriesMeta.label}`,
      serviceUrl,
      provider: 'SEMARNAT / INEGI USyV 1:250 000',
      responseFormat: 'geojson',
      geometryQueryType: 'esriGeometryPolygon',
      pagesFetched: 1,
      usedObjectIdPaging: false,
      exceededLimitHandled: false,
      truncatedAtSafetyCap: false,
      fieldsReturned: ['CVE_UNION', 'DESCRIPCIO', 'FORM_VEG'],
    },
  };
}

async function pdfBlobToLatin1Text(blob: Blob): Promise<string> {
  const buf = Buffer.from(await blob.arrayBuffer());
  assert.ok(buf.length > 1500, `PDF demasiado pequeño (${buf.length} bytes)`);
  assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-');

  const parts: string[] = [];

  // Replace FlateDecode compressed binary payloads with their decompressed PDF streams
  // so assertions inspect real PDF dictionaries, text, and drawing operators (not random zlib bytes)
  const streamToken = Buffer.from('stream');
  const endStreamToken = Buffer.from('endstream');
  let cursor = 0;
  while (cursor < buf.length) {
    const startIdx = buf.indexOf(streamToken, cursor);
    if (startIdx === -1) {
      parts.push(buf.subarray(cursor).toString('latin1'));
      break;
    }
    let dataStart = startIdx + streamToken.length;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (buf[dataStart] === 0x0a) {
      dataStart += 1;
    } else {
      parts.push(buf.subarray(cursor, dataStart).toString('latin1'));
      cursor = dataStart;
      continue;
    }
    const endIdx = buf.indexOf(endStreamToken, dataStart);
    if (endIdx === -1) {
      parts.push(buf.subarray(cursor).toString('latin1'));
      break;
    }
    parts.push(buf.subarray(cursor, dataStart).toString('latin1'));
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (buf[dataEnd - 1] === 0x0a || buf[dataEnd - 1] === 0x0d)) {
      dataEnd -= 1;
    }
    const slice = buf.subarray(dataStart, dataEnd);
    try {
      parts.push(inflateSync(slice).toString('latin1'));
    } catch {
      parts.push(slice.toString('latin1'));
    }
    cursor = endIdx + endStreamToken.length;
    parts.push('\nendstream');
  }

  return parts.join('');
}

function makeReportConfig(
  overrides: Partial<AoiReportConfig> = {}
): AoiReportConfig {
  return {
    ...DEFAULT_AOI_REPORT_CONFIG,
    title: 'Informe de vegetación y uso del suelo — Prueba AOI',
    studyAreaName: 'Orizaba Veracruz',
    author: 'Dra. Elena Ríos',
    institution: 'Laboratorio de Geomática Aplicada',
    ...overrides,
  };
}

test('0. Validación WMS-only / sin polígonos devuelve snapshot null', () => {
  const aoi = makeStudyArea(
    'Sin vectores',
    makeRectPolygon(-97.12, 18.84, -97.1, 18.86)
  );
  const snapNoDataset = buildInegiAoiReportSnapshot({
    studyArea: aoi,
    dataset: null,
    features: [],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.equal(snapNoDataset, null);

  const emptyStudyArea: StudyAreaState = {
    name: 'Sin AOI',
    source: 'draw-polygon',
    sourceAttribution: '',
    bufferRadiusKm: null,
    feature: null,
    metrics: null,
    validation: null,
    updatedAt: null,
  };
  const f = makeInegiFeature({
    id: 'f1',
    geometry: makeRectPolygon(-97.12, 18.84, -97.1, 18.86).geometry,
    code: 'BM',
    name: 'Bosque mesófilo de montaña',
    seriesId: 'VII',
  });
  const snapNoAoi = buildInegiAoiReportSnapshot({
    studyArea: emptyStudyArea,
    dataset: makeDataset('VII', [f]),
    features: [f],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.equal(snapNoAoi, null);
});

test('1. AOI pequeño (~250 ha) genera PDF válido, nombre estandarizado y texto nativo seleccionable', async () => {
  // ~0.015 deg x 0.015 deg near Orizaba, Veracruz (~260 ha)
  const aoiPoly = makeRectPolygon(-97.115, 18.845, -97.1, 18.86);
  const studyArea = makeStudyArea('Orizaba Veracruz', aoiPoly);
  assert.ok(
    studyArea.metrics!.areaHectares > 150 &&
      studyArea.metrics!.areaHectares < 400
  );

  const f1 = makeInegiFeature({
    id: 'p1',
    geometry: makeRectPolygon(-97.115, 18.845, -97.106, 18.86).geometry,
    code: 'BM',
    name: 'Bosque mesófilo de montaña',
    seriesId: 'VII',
    formation: 'Bosque mesófilo',
  });
  const f2 = makeInegiFeature({
    id: 'p2',
    geometry: makeRectPolygon(-97.106, 18.845, -97.1, 18.86).geometry,
    code: 'TA',
    name: 'Agricultura de temporal anual',
    seriesId: 'VII',
    condition: 'Uso antrópico',
    formation: 'Agricultura',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1, f2]),
    features: [f1, f2],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.categories.length, 2);
  assert.equal(snapshot.polygonCount, 2);
  assert.equal(snapshot.overlap.hasOverlap, false);
  assert.ok(
    snapshot.categories[0].areaHectares >= snapshot.categories[1].areaHectares,
    'Categorías deben ordenarse de mayor a menor superficie'
  );
  assert.ok(
    snapshot.intersectedEntities.some((e) => e.includes('Veracruz')),
    'Debe identificar Veracruz en el AOI de Orizaba'
  );

  const expectedFilename = buildAoiReportFilename(
    'Orizaba Veracruz',
    snapshot.datasetFilenameTag,
    new Date(2026, 11, 17)
  );
  assert.equal(
    expectedFilename,
    'GeoCOVER_AOI_Orizaba_Veracruz_INEGI_SerieVII_2026-12-17.pdf'
  );

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig(),
    disableExternalBasemap: true,
  });

  assert.ok(result.pageCount >= 2);
  assert.match(
    result.filename,
    /^GeoCOVER_AOI_Orizaba_Veracruz_INEGI_SerieVII_\d{4}-\d{2}-\d{2}\.pdf$/
  );
  assert.equal(result.mapAssets.basemapIncluded, false);
  assert.equal(result.mapAssets.mapMode, 'boundaries-toponymy');
  assert.equal(result.mapAssets.renderFormat, 'pdf-vector');
  assert.ok(result.mapAssets.nationalMapCrs.includes('Equirectangular'));
  assert.ok(result.mapAssets.thematicMapCrs.includes('EPSG:32614'));

  const pdfText = await pdfBlobToLatin1Text(result.pdfBlob);
  assert.ok(pdfText.includes('GeoCOVER'));
  assert.ok(pdfText.includes('Bosque mes'));
  assert.ok(pdfText.includes('BM'));
  assert.ok(pdfText.includes('TA'));
  assert.ok(pdfText.includes('1:250 000'));
  assert.ok(!pdfText.includes('API KEY REQUIRED'));
  assert.ok(!pdfText.includes('cartocdn'));
  assert.ok(!pdfText.includes('EPSG:4326 / Web Mercator'));
});

test('2. AOI grande (~65,000 ha) genera PDF y escala gráfica en km con separador de miles', async () => {
  // ~0.25 deg x 0.24 deg in Oaxaca (~65,000 ha)
  const aoiPoly = makeRectPolygon(-96.75, 17.15, -96.5, 17.39);
  const studyArea = makeStudyArea('Sierra Norte Oaxaca', aoiPoly);
  assert.ok(studyArea.metrics!.areaHectares > 50_000);

  const f1 = makeInegiFeature({
    id: 'big1',
    geometry: makeRectPolygon(-96.75, 17.15, -96.6, 17.39).geometry,
    code: 'BPQ',
    name: 'Bosque de pino-encino',
    seriesId: 'VII',
  });
  const f2 = makeInegiFeature({
    id: 'big2',
    geometry: makeRectPolygon(-96.6, 17.15, -96.5, 17.39).geometry,
    code: 'VSa/BQ',
    name: 'Vegetación secundaria arbórea de bosque de encino',
    seriesId: 'VII',
    condition: 'Secundaria',
    successionPhase: 'Arbórea (VSa)',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1, f2]),
    features: [f1, f2],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.ok(formatReportNumber(snapshot.aoiAreaHectares, 2).includes(','));
  assert.equal(formatScaleDistance(pickNiceScaleMeters(9500)), '5 km');

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({ studyAreaName: 'Sierra Norte Oaxaca' }),
    disableExternalBasemap: true,
  });
  await pdfBlobToLatin1Text(result.pdfBlob);
  assert.ok(result.pageCount >= 2);
});

test('3. AOI irregular cóncavo (polígono en L) genera PDF correctamente', async () => {
  const lShape: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-99.2, 19.2],
          [-99.1, 19.2],
          [-99.1, 19.25],
          [-99.16, 19.25],
          [-99.16, 19.32],
          [-99.2, 19.32],
          [-99.2, 19.2],
        ],
      ],
    },
  };
  const studyArea = makeStudyArea('Corredor Sur CDMX', lShape);
  const f1 = makeInegiFeature({
    id: 'irr1',
    geometry: lShape.geometry,
    code: 'BA',
    name: 'Bosque de oyamel',
    seriesId: 'VII',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({ studyAreaName: 'Corredor Sur CDMX' }),
    disableExternalBasemap: true,
  });
  await pdfBlobToLatin1Text(result.pdfBlob);
});

test('4. AOI MultiPolygon (dos polígonos disjuntos) genera PDF sin errores', async () => {
  const multi: Feature<MultiPolygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-97.3, 19.1],
            [-97.26, 19.1],
            [-97.26, 19.14],
            [-97.3, 19.14],
            [-97.3, 19.1],
          ],
        ],
        [
          [
            [-97.2, 19.18],
            [-97.16, 19.18],
            [-97.16, 19.22],
            [-97.2, 19.22],
            [-97.2, 19.18],
          ],
        ],
      ],
    },
  };
  const studyArea = makeStudyArea('Sitios Disjuntos Cofre', multi);
  const f1 = makeInegiFeature({
    id: 'mp1',
    geometry: makeRectPolygon(-97.3, 19.1, -97.26, 19.14).geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const f2 = makeInegiFeature({
    id: 'mp2',
    geometry: makeRectPolygon(-97.2, 19.18, -97.16, 19.22).geometry,
    code: 'PI',
    name: 'Pastizal inducido',
    seriesId: 'VII',
    condition: 'Uso antrópico',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1, f2]),
    features: [f1, f2],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.studyAreaFeature.geometry.type, 'MultiPolygon');
  assert.equal(snapshot.vectorPolygons.length, 2);

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({ studyAreaName: 'Sitios Disjuntos Cofre' }),
    disableExternalBasemap: true,
  });
  await pdfBlobToLatin1Text(result.pdfBlob);
});

test('5. AOI con numerosas categorías (28 clases) genera tabla multipágina y gráficas sin error', async () => {
  const aoiPoly = makeRectPolygon(-98.0, 19.0, -97.72, 19.2);
  const studyArea = makeStudyArea('Cuenca Diversa Puebla', aoiPoly);

  const features: InegiVectorFeature[] = [];
  const step = 0.28 / 28;
  for (let i = 0; i < 28; i++) {
    const x0 = -98.0 + i * step;
    const x1 = x0 + step;
    // Vary latitude height so each category has distinct descending area
    const y1 = 19.04 + ((28 - i) / 28) * 0.16;
    features.push(
      makeInegiFeature({
        id: `cat-${i}`,
        geometry: makeRectPolygon(x0, 19.0, x1, y1).geometry,
        code: `C${String(i + 1).padStart(2, '0')}`,
        name: `Tipo de vegetación de prueba número ${i + 1}`,
        seriesId: 'VII',
        formation: i % 2 === 0 ? 'Bosque templado' : 'Matorral xerófilo',
      })
    );
  }

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', features),
    features,
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.categories.length, 28);
  // Check strict descending sort
  for (let i = 1; i < snapshot.categories.length; i++) {
    assert.ok(
      snapshot.categories[i - 1].areaHectares >=
        snapshot.categories[i].areaHectares
    );
  }

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      studyAreaName: 'Cuenca Diversa Puebla',
      chartSelection: 'both',
    }),
    disableExternalBasemap: true,
  });
  assert.ok(
    result.pageCount >= 4,
    `Con 28 categorías el PDF debe paginarse en ≥4 páginas (obtuvo ${result.pageCount})`
  );
  const pdfText = await pdfBlobToLatin1Text(result.pdfBlob);
  assert.ok(pdfText.includes('C01'));
  assert.ok(pdfText.includes('C28'));
});

test('6. AOI con área sin información (NoData) la cuantifica e incluye en tabla y PDF', async () => {
  const aoiPoly = makeRectPolygon(-97.5, 19.0, -97.4, 19.1);
  const studyArea = makeStudyArea('Sitio Parcial NoData', aoiPoly);

  // Only cover half of the AOI
  const halfPoly = makeRectPolygon(-97.5, 19.0, -97.45, 19.1);
  const f1 = makeInegiFeature({
    id: 'nd1',
    geometry: halfPoly.geometry,
    code: 'SBC',
    name: 'Selva baja caducifolia',
    seriesId: 'VII',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  const noDataPct =
    (snapshot.noDataAreaHectares / snapshot.aoiAreaHectares) * 100;
  assert.ok(
    noDataPct > 45 && noDataPct < 55,
    `Esperado ~50% sin información, obtenido ${noDataPct.toFixed(2)}%`
  );
  assert.ok(snapshot.noDataAreaHectares > 0);
  assert.equal(snapshot.overlap.hasOverlap, false);

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({ studyAreaName: 'Sitio Parcial NoData' }),
    disableExternalBasemap: true,
  });
  const pdfText = await pdfBlobToLatin1Text(result.pdfBlob);
  assert.ok(pdfText.includes('Superficie sin informaci'));
});

test('7. AOI con superposición geométrica (>100%) detecta anomalía sin reescalar artificialmente', async () => {
  const aoiPoly = makeRectPolygon(-97.5, 19.0, -97.4, 19.1);
  const studyArea = makeStudyArea('Sitio Con Traslape', aoiPoly);

  // Two overlapping polygons covering 75% each -> 150% sum!
  const f1 = makeInegiFeature({
    id: 'ov1',
    geometry: makeRectPolygon(-97.5, 19.0, -97.425, 19.1).geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const f2 = makeInegiFeature({
    id: 'ov2',
    geometry: makeRectPolygon(-97.475, 19.0, -97.4, 19.1).geometry,
    code: 'BQ',
    name: 'Bosque de encino',
    seriesId: 'VII',
  });

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1, f2]),
    features: [f1, f2],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.overlap.hasOverlap, true);
  assert.ok(snapshot.overlap.sumCategoryPctOfAoi > 140);
  assert.ok(snapshot.overlap.excessAreaHectares > 0);
  assert.ok(snapshot.overlap.note);

  // Verify percentages are NOT rescaled to 100%
  const rawPctSum = snapshot.categories.reduce(
    (acc, c) => acc + c.pctOfAoi,
    0
  );
  assert.ok(
    rawPctSum > 140,
    `No debe reescalar artificialmente los porcentajes (suma=${rawPctSum.toFixed(2)}%)`
  );

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({ studyAreaName: 'Sitio Con Traslape' }),
    disableExternalBasemap: true,
  });
  const pdfText = await pdfBlobToLatin1Text(result.pdfBlob);
  assert.ok(pdfText.includes('superposici'));
});

test('8. Cambio de serie INEGI (Serie VI vs Serie VII) conserva trazabilidad sin mezclar periodos', async () => {
  const aoiPoly = makeRectPolygon(-97.12, 18.84, -97.08, 18.88);
  const studyArea = makeStudyArea('Orizaba Series', aoiPoly);

  const f6 = makeInegiFeature({
    id: 's6',
    geometry: aoiPoly.geometry,
    code: 'BM',
    name: 'Bosque mesófilo de montaña',
    seriesId: 'VI',
  });
  const f7 = makeInegiFeature({
    id: 's7',
    geometry: aoiPoly.geometry,
    code: 'VSa/BM',
    name: 'Vegetación secundaria arbórea de bosque mesófilo de montaña',
    seriesId: 'VII',
    condition: 'Secundaria',
    successionPhase: 'Arbórea (VSa)',
  });

  const snap6 = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VI', [f6]),
    features: [f6],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  const snap7 = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f7]),
    features: [f7],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });

  assert.ok(snap6 && snap7);
  assert.equal(snap6.datasetFilenameTag, 'INEGI_SerieVI');
  assert.equal(snap7.datasetFilenameTag, 'INEGI_SerieVII');
  assert.equal(snap6.referenceYearOrDate, '2014');
  assert.equal(snap7.referenceYearOrDate, '2018');

  const res6 = await generateAoiScientificPdfReport({
    snapshot: snap6,
    config: makeReportConfig({ studyAreaName: 'Orizaba Series' }),
    disableExternalBasemap: true,
  });
  const res7 = await generateAoiScientificPdfReport({
    snapshot: snap7,
    config: makeReportConfig({ studyAreaName: 'Orizaba Series' }),
    disableExternalBasemap: true,
  });

  assert.ok(res6.filename.includes('INEGI_SerieVI'));
  assert.ok(res7.filename.includes('INEGI_SerieVII'));
  const text6 = await pdfBlobToLatin1Text(res6.pdfBlob);
  const text7 = await pdfBlobToLatin1Text(res7.pdfBlob);
  assert.ok(text6.includes('Serie VI'));
  assert.ok(text6.includes('2014'));
  assert.ok(text7.includes('Serie VII'));
  assert.ok(text7.includes('2018'));
});

test('9 & 10. Exportación a 150, 300 y 600 dpi + A4/Carta/A3 + Vertical/Horizontal y límites seguros de lienzo', async () => {
  // Check safe canvas dimensions for 150, 300, 600 dpi
  const d150 = computeSafeMapCanvasDimensions(182, 108, 150);
  const d300 = computeSafeMapCanvasDimensions(182, 108, 300);
  const d600 = computeSafeMapCanvasDimensions(182, 108, 600);
  assert.ok(d150.widthPx < d300.widthPx);
  assert.ok(d300.widthPx <= d600.widthPx);
  assert.ok(d600.widthPx <= 4096 && d600.heightPx <= 4096);
  assert.ok(d600.widthPx * d600.heightPx <= 14_000_000);

  // Even on large A3 landscape at 600 dpi, safety cap clamps effectiveDpi to prevent canvas crash
  const dA3_600 = computeSafeMapCanvasDimensions(390, 220, 600);
  assert.ok(dA3_600.effectiveDpi < 600);
  assert.ok(dA3_600.widthPx <= 4096 && dA3_600.heightPx <= 4096);
  assert.ok(dA3_600.widthPx * dA3_600.heightPx <= 14_000_000);

  const aoiPoly = makeRectPolygon(-97.12, 18.84, -97.08, 18.88);
  const studyArea = makeStudyArea('Prueba DPI', aoiPoly);
  const f1 = makeInegiFeature({
    id: 'dpi1',
    geometry: aoiPoly.geometry,
    code: 'BM',
    name: 'Bosque mesófilo de montaña',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  for (const [dpi, paperSize, orientation] of [
    [150, 'a4', 'portrait'],
    [300, 'letter', 'landscape'],
    [600, 'a3', 'landscape'],
  ] as const) {
    const res = await generateAoiScientificPdfReport({
      snapshot,
      config: makeReportConfig({
        dpi,
        paperSize,
        orientation,
        includeLocatorMap: true,
        includeMethodology: true,
        includeInterpretation: true,
      }),
      disableExternalBasemap: true,
    });
    const textLower = (await pdfBlobToLatin1Text(res.pdfBlob)).toLowerCase();
    assert.ok(res.pdfBlob.size > 12_000);
    assert.ok(res.pageCount >= 4);
    assert.ok(
      !/\b(150|300|600)\s*dpi\b/.test(textLower),
      'El PDF no debe incluir texto de resolución en DPI'
    );
    assert.ok(
      !/\b\d+\s*[×x]\s*\d+\s*px\b/.test(textLower),
      'El PDF no debe incluir dimensiones de renderizado en píxeles'
    );
    assert.ok(
      !textLower.includes('salida mapa:') &&
        !textLower.includes('resoluci\u00f3n de exportaci\u00f3n (dpi)'),
      'El PDF no debe incluir parámetros técnicos internos de renderizado'
    );
    assert.ok(
      textLower.includes('inegi') && textLower.includes('marco geoestad'),
      'El PDF debe conservar los metadatos cartográficos oficiales'
    );
  }
});

test('11. Interpretación determinista incluye advertencias de rigor científico (biodiversidad y serie única)', () => {
  const aoiPoly = makeRectPolygon(-97.12, 18.84, -97.08, 18.88);
  const studyArea = makeStudyArea('Rigor Científico', aoiPoly);
  const f1 = makeInegiFeature({
    id: 'r1',
    geometry: aoiPoly.geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  const interpretation = generateDeterministicInterpretation(snapshot);
  const allCaveats = interpretation.scientificCaveats.join(' ').toLowerCase();
  assert.ok(allCaveats.includes('biodiversidad'));
  assert.ok(
    allCaveats.includes('cambio temporal') ||
      allCaveats.includes('estado de conservaci')
  );
});

test('12. Cancelación mediante AbortSignal aborta la generación limpiamente', async () => {
  const aoiPoly = makeRectPolygon(-97.12, 18.84, -97.08, 18.88);
  const studyArea = makeStudyArea('Prueba Abort', aoiPoly);
  const f1 = makeInegiFeature({
    id: 'ab1',
    geometry: aoiPoly.geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    async () => {
      await generateAoiScientificPdfReport({
        snapshot,
        config: makeReportConfig(),
        signal: controller.signal,
        disableExternalBasemap: true,
      });
    },
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );
});

test('13. Marco Geoestadístico INEGI 2025 contiene las 32 entidades oficiales y geometrías detalladas (sin silueta esquemática)', () => {
  assert.equal(INEGI_MGEE_2025_STATES.length, 32);
  assert.ok(
    INEGI_MGEE_2025_METADATA.source.includes('Marco Geoestadístico'),
    'Debe citar oficialmente el Marco Geoestadístico del INEGI'
  );
  const totalVertices = INEGI_MGEE_2025_STATES.reduce(
    (sum, st) =>
      sum +
      st.geometry.coordinates.reduce(
        (ps, poly) => ps + (poly[0]?.length ?? 0),
        0
      ),
    0
  );
  assert.ok(
    totalVertices > 7000,
    `Las geometrías oficiales de México deben tener alta fidelidad (actual: ${totalVertices} vértices)`
  );

  // Verify key entities & peninsulas / islands
  const bajaNorte = INEGI_MGEE_2025_STATES.find(
    (s) => s.properties.cve_ent === '02'
  );
  const qRoo = INEGI_MGEE_2025_STATES.find(
    (s) => s.properties.cve_ent === '23'
  );
  const puebla = INEGI_MGEE_2025_STATES.find(
    (s) => s.properties.cve_ent === '21'
  );
  const veracruz = INEGI_MGEE_2025_STATES.find(
    (s) => s.properties.cve_ent === '30'
  );
  assert.ok(bajaNorte && bajaNorte.geometry.coordinates.length >= 2);
  assert.ok(qRoo && qRoo.geometry.coordinates.length >= 2);
  assert.ok(puebla && puebla.properties.nomgeo === 'Puebla');
  assert.ok(
    veracruz && veracruz.properties.nomgeo.includes('Veracruz')
  );
});

test('14. Detección de entidades federativas en UBICACIÓN EN MÉXICO es dinámica para cualquier AOI (Puebla+Veracruz vs Yucatán+Quintana Roo)', () => {
  const picoAoi = makeRectPolygon(-97.35, 18.95, -97.02, 19.55);
  const picoStates = findOfficialIntersectingStates(picoAoi)
    .map((s) => s.properties.cve_ent)
    .sort();
  assert.deepEqual(picoStates, ['21', '30']);

  const peninsulaAoi = makeRectPolygon(-88.2, 20.5, -87.4, 21.1);
  const penStates = findOfficialIntersectingStates(peninsulaAoi)
    .map((s) => s.properties.cve_ent)
    .sort();
  assert.ok(penStates.includes('23'), 'Debe detectar Quintana Roo dinámicamente');
  assert.ok(penStates.includes('31'), 'Debe detectar Yucatán dinámicamente');
  assert.ok(!penStates.includes('21'), 'No debe fijar Puebla en un AOI de la península');
  assert.ok(!penStates.includes('30'), 'No debe fijar Veracruz en un AOI de la península');
});

test('15. Pico de Orizaba–Cofre de Perote valida modalidades A/B/C, proyecciones separadas, 300/600 DPI y cero CARTO / cero localización regional', async () => {
  const picoAoi = makeRectPolygon(-97.35, 18.95, -97.02, 19.55);
  const studyArea = makeStudyArea('Pico de Orizaba–Cofre de Perote', picoAoi);

  const feats = [
    makeInegiFeature({
      id: 'po1',
      geometry: makeRectPolygon(-97.35, 18.95, -97.2, 19.25).geometry,
      code: 'BP',
      name: 'Bosque de pino',
      seriesId: 'VII',
    }),
    makeInegiFeature({
      id: 'po2',
      geometry: makeRectPolygon(-97.2, 18.95, -97.02, 19.25).geometry,
      code: 'BM',
      name: 'Bosque mesófilo de montaña',
      seriesId: 'VII',
    }),
    makeInegiFeature({
      id: 'po3',
      geometry: makeRectPolygon(-97.35, 19.25, -97.16, 19.55).geometry,
      code: 'BA',
      name: 'Bosque de oyamel',
      seriesId: 'VII',
    }),
    makeInegiFeature({
      id: 'po4',
      geometry: makeRectPolygon(-97.16, 19.25, -97.02, 19.55).geometry,
      code: 'TA',
      name: 'Agricultura de temporal anual',
      seriesId: 'VII',
    }),
  ];

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', feats),
    features: feats,
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  for (const [mode, dpi] of [
    ['white-background', 300],
    ['boundaries-toponymy', 300],
    ['boundaries-toponymy', 600],
    ['full-basemap', 300],
  ] as const) {
    const res = await generateAoiScientificPdfReport({
      snapshot,
      config: makeReportConfig({
        title: 'Evaluación cartográfica — Pico de Orizaba–Cofre de Perote',
        studyAreaName: 'Pico de Orizaba–Cofre de Perote',
        mapMode: mode,
        dpi,
        includeStateBoundaries: true,
        includeMunicipalBoundaries: true,
        includeGeographicLabels: true,
        includeLocatorMap: true,
      }),
      disableExternalBasemap: true,
    });

    assert.ok(res.pdfBlob.size > 15_000);
    assert.ok(res.pageCount >= 4);
    assert.deepEqual(
      res.mapAssets.intersectedEntityClaves.slice().sort(),
      ['21', '30']
    );
    assert.ok(res.mapAssets.nationalMapCrs.includes('Equirectangular'));
    assert.ok(res.mapAssets.thematicMapCrs.includes('EPSG:32614'));
    assert.ok(res.mapAssets.originalDataCrs.includes('EPSG:4326'));
    assert.ok(res.mapAssets.thematicRepresentativeScale.startsWith('1:'));
    assert.equal(res.mapAssets.basemapIncluded, false);
    // Sin límites municipales cargados, debe omitir límites estatales generalizados del mapa principal
    assert.equal(res.mapAssets.stateBoundariesIncluded, false);
    assert.equal(res.mapAssets.stateBoundariesDerivedFromMunicipalities, false);

    if (mode === 'full-basemap') {
      assert.ok(
        res.mapAssets.basemapFallbackReason,
        'Modalidad C sin red debe informar respaldo automático'
      );
    }

    const pdfText = await pdfBlobToLatin1Text(res.pdfBlob);
    assert.ok(!pdfText.includes('API KEY REQUIRED'));
    assert.ok(!/\bCARTO\b/.test(pdfText));
    assert.ok(!pdfText.toLowerCase().includes('cartodb'));
    assert.ok(!pdfText.toLowerCase().includes('cartocdn'));
    assert.ok(!pdfText.includes('EPSG:4326 / Web Mercator'));
    assert.ok(!pdfText.toLowerCase().includes('localizaci\u00f3n regional'));
    assert.ok(!pdfText.toLowerCase().includes('mapa regional'));
    assert.ok(pdfText.includes('UBICACI'));
    assert.ok(pdfText.includes('Equirectangular'));
    assert.ok(pdfText.includes('EPSG:32614'));
    assert.ok(pdfText.includes('Marco Geoestad'));
    assert.ok(pdfText.includes('Puebla'));
    assert.ok(pdfText.includes('Veracruz'));
  }
});

test('16. Adaptación dinámica de CLAVE: omite columna y agrega nota cuando la fuente carece de claves temáticas oficiales (Serie I)', async () => {
  // OBJECTID / FID / GID nunca deben usarse como clave temática
  assert.equal(
    pickOfficialThematicCodeFromProps({
      OBJECTID: 42,
      FID: 7,
      ID: 99,
      S1ENTIDAD: 'VERACRUZ',
      S1TIPO: 'BOSQUE DE PINO',
    }),
    ''
  );
  // Clave oficial válida sí se extrae
  assert.equal(
    pickOfficialThematicCodeFromProps({
      OBJECTID: 42,
      CVE_UNION: 'BP',
      DESCRIPCIO: 'BOSQUE DE PINO',
    }),
    'BP'
  );

  const aoiPoly = makeRectPolygon(-97.25, 19.0, -97.15, 19.1);
  const studyArea = makeStudyArea('AOI Serie I sin claves', aoiPoly);
  const halfLeft = makeRectPolygon(-97.25, 19.0, -97.2, 19.1);
  const halfRight = makeRectPolygon(-97.2, 19.0, -97.15, 19.1);

  const f1 = makeInegiFeature({
    id: 's1_1',
    geometry: halfLeft.geometry,
    code: 'S/C',
    name: 'Bosque de pino',
    seriesId: 'I',
    rawAttributes: { OBJECTID: 101, S1TIPO: 'BOSQUE DE PINO' },
  });
  const f2 = makeInegiFeature({
    id: 's1_2',
    geometry: halfRight.geometry,
    code: 'S/C',
    name: 'Agricultura de temporal',
    seriesId: 'I',
    rawAttributes: { OBJECTID: 102, S1TIPO: 'AGRICULTURA DE TEMPORAL' },
  });

  const dataset = makeDataset('I', [f1, f2]);
  const stats = computeInegiStatistics({
    dataset,
    mode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
    studyAreaTotalHectares: studyArea.metrics?.areaHectares ?? null,
  });
  assert.equal(stats.hasThematicCodes, false);
  assert.equal(stats.thematicCodeNote, NO_THEMATIC_CODES_METADATA_NOTE);
  assert.ok(Math.abs(stats.totalAreaHectares - (f1.properties.areaHectares + f2.properties.areaHectares)) < 0.01);

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset,
    features: [f1, f2],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.hasThematicCodes, false);
  assert.equal(snapshot.thematicCodeNote, NO_THEMATIC_CODES_METADATA_NOTE);

  const res = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      title: 'Informe Serie I sin claves temáticas',
      studyAreaName: 'AOI Serie I sin claves',
      dpi: 300,
    }),
    disableExternalBasemap: true,
  });

  const pdfText = await pdfBlobToLatin1Text(res.pdfBlob);
  // No debe contener la columna Clave ni marcadores [S/C] ni OBJECTID como clave
  assert.ok(!pdfText.includes('[S/C]'), 'No debe aparecer [S/C] en leyendas o gráficas');
  assert.ok(!pdfText.includes('(Clave)'), 'La columna Clave debe omitirse completamente');
  assert.ok(
    pdfText.includes('La fuente vectorial utilizada no proporciona claves'),
    'Debe incluir la nota oficial en metadatos cuando no hay claves temáticas'
  );
  assert.ok(pdfText.includes('Bosque de pino'));
  assert.ok(pdfText.includes('Agricultura de temporal'));
});

test('17. Adaptación dinámica de CLAVE: disponibilidad parcial muestra columna Clave y «No disponible» en faltantes', async () => {
  const aoiPoly = makeRectPolygon(-97.25, 19.0, -97.15, 19.1);
  const studyArea = makeStudyArea('AOI Claves Parciales', aoiPoly);
  const halfLeft = makeRectPolygon(-97.25, 19.0, -97.2, 19.1);
  const halfRight = makeRectPolygon(-97.2, 19.0, -97.15, 19.1);

  const fWithCode = makeInegiFeature({
    id: 'p1',
    geometry: halfLeft.geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'V',
    rawAttributes: { CLAVEFOT: 'BP', DESCRIPCIO: 'BOSQUE DE PINO' },
  });
  const fWithoutCode = makeInegiFeature({
    id: 'p2',
    geometry: halfRight.geometry,
    code: 'S/C',
    name: 'Agricultura de riego',
    seriesId: 'V',
    rawAttributes: { OBJECTID: 55, DESCRIPCIO: 'AGRICULTURA DE RIEGO' },
  });

  const dataset = makeDataset('V', [fWithCode, fWithoutCode]);
  const stats = computeInegiStatistics({
    dataset,
    mode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
    studyAreaTotalHectares: studyArea.metrics?.areaHectares ?? null,
  });
  assert.equal(stats.hasThematicCodes, true);
  assert.equal(stats.thematicCodeNote, null);

  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset,
    features: [fWithCode, fWithoutCode],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.hasThematicCodes, true);
  assert.equal(snapshot.thematicCodeNote, null);

  const res = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      title: 'Informe con claves temáticas parciales',
      studyAreaName: 'AOI Claves Parciales',
      dpi: 300,
    }),
    disableExternalBasemap: true,
  });

  const pdfText = await pdfBlobToLatin1Text(res.pdfBlob);
  assert.ok(pdfText.includes('Clave'), 'Debe mostrar la columna Clave cuando existen claves oficiales');
  assert.ok(pdfText.includes('BP'), 'Debe conservar la clave temática oficial BP');
  assert.ok(
    pdfText.includes(MISSING_THEMATIC_CODE_LABEL),
    'Debe indicar «No disponible» en categorías sin clave temática'
  );
  assert.ok(!pdfText.includes('[S/C]'), 'Nunca debe mostrar [S/C] en el PDF');
});

test('18. Metadatos cartográficos del PDF: elimina DPI/px/canvas y conserva metadatos científicos requeridos', async () => {
  const aoiPoly = makeRectPolygon(-97.25, 19.0, -97.15, 19.1);
  const studyArea = makeStudyArea('AOI Metadatos Limpios', aoiPoly);
  const f1 = makeInegiFeature({
    id: 'm1',
    geometry: aoiPoly.geometry,
    code: 'BM',
    name: 'Bosque mesófilo de montaña',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  const res = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      title: 'Validación de metadatos cartográficos',
      studyAreaName: 'AOI Metadatos Limpios',
      dpi: 300,
      mapMode: 'boundaries-toponymy',
      includeMethodology: true,
    }),
    disableExternalBasemap: true,
  });

  const pdfText = await pdfBlobToLatin1Text(res.pdfBlob);
  const lower = pdfText.toLowerCase();

  // Prohibidos en el documento PDF (parámetros técnicos de renderizado)
  assert.ok(!/\bdpi\b/.test(lower), 'No debe mencionar DPI en el documento PDF');
  assert.ok(!/\b\d+\s*[×x]\s*\d+\s*px\b/.test(lower), 'No debe mencionar píxeles de renderizado');
  assert.ok(!lower.includes('salida mapa:'), 'No debe incluir Salida mapa:');
  assert.ok(!lower.includes('vectorial pdf'), 'No debe incluir jerga interna vectorial PDF');
  assert.ok(!lower.includes('canvas'), 'No debe mencionar canvas en el documento PDF');
  assert.ok(
    !lower.includes('fuente del mapa base'),
    'No debe listar fuente del mapa base cuando no se utilizó mapa base externo'
  );

  // Metadatos cartográficos obligatorios que deben conservarse
  assert.ok(pdfText.includes('INEGI'), 'Debe conservar fuente cartográfica');
  assert.ok(pdfText.includes('Serie VII'), 'Debe conservar serie seleccionada');
  assert.ok(pdfText.includes('2018'), 'Debe conservar año de referencia');
  assert.ok(pdfText.includes('EPSG:4326'), 'Debe conservar CRS de datos originales');
  assert.ok(pdfText.includes('EPSG:32614'), 'Debe conservar proyección cartográfica del mapa temático');
  assert.ok(pdfText.includes('Equirectangular'), 'Debe actualizar automáticamente la proyección del mapa nacional');
  assert.ok(lower.includes('geod'), 'Debe conservar método de cálculo de superficies');
  assert.ok(pdfText.includes('Marco Geoestad'), 'Debe conservar fuente del mapa de localización');
  assert.ok(pdfText.includes('Fecha de elaboraci'), 'Debe conservar fecha de elaboración');
  assert.ok(!lower.includes('mapa regional'), 'No debe contener referencias al mapa regional eliminado');
});

test('19. Disolución de municipios por entidad federativa garantiza coincidencia exacta entre límites estatales y municipales', async () => {
  // Dos municipios contiguos de Puebla ('21') y dos municipios contiguos de Veracruz ('30') compartiendo una frontera sinuosa exacta
  const sharedBorderPts: Array<[number, number]> = [
    [-97.20, 18.90],
    [-97.18, 19.05],
    [-97.21, 19.20],
    [-97.17, 19.35],
    [-97.19, 19.55],
  ];

  const makeMun = (
    cve_ent: string,
    cve_mun: string,
    nomgeo: string,
    ring: Array<[number, number]>
  ): InegiMunicipalityFeature => {
    const geom: Polygon = { type: 'Polygon', coordinates: [ring] };
    const b = turf.bbox(geom);
    const c = turf.centerOfMass({ type: 'Feature', properties: {}, geometry: geom })
      .geometry.coordinates;
    return {
      cvegeo: `${cve_ent}${cve_mun}`,
      cve_ent,
      cve_mun,
      nomgeo,
      pobTotal: 25000,
      centroid: [c[0], c[1]],
      bbox: [b[0], b[1], b[2], b[3]],
      geometry: geom,
    };
  };

  // Puebla sur & norte (comparten límite interno en lat 19.20)
  const pueSur = makeMun('21', '001', 'Puebla Sur', [
    [-97.45, 18.90],
    sharedBorderPts[0],
    sharedBorderPts[1],
    sharedBorderPts[2],
    [-97.45, 19.20],
    [-97.45, 18.90],
  ]);
  const pueNorte = makeMun('21', '002', 'Puebla Norte', [
    [-97.45, 19.20],
    sharedBorderPts[2],
    sharedBorderPts[3],
    sharedBorderPts[4],
    [-97.45, 19.55],
    [-97.45, 19.20],
  ]);

  // Veracruz sur & norte (comparten la MISMA frontera sinuosa con Puebla y límite interno en lat 19.20)
  const verSur = makeMun('30', '001', 'Veracruz Sur', [
    sharedBorderPts[0],
    [-96.95, 18.90],
    [-96.95, 19.20],
    sharedBorderPts[2],
    sharedBorderPts[1],
    sharedBorderPts[0],
  ]);
  const verNorte = makeMun('30', '002', 'Veracruz Norte', [
    sharedBorderPts[2],
    [-96.95, 19.20],
    [-96.95, 19.55],
    sharedBorderPts[4],
    sharedBorderPts[3],
    sharedBorderPts[2],
  ]);

  const muns = [pueSur, pueNorte, verSur, verNorte];
  const dissolved = dissolveMunicipalitiesIntoStateBoundaries(muns);
  assert.equal(dissolved.length, 2, 'Debe disolver exactamente en 2 entidades federativas');

  const pueState = dissolved.find((d) => d.cve_ent === '21');
  const verState = dissolved.find((d) => d.cve_ent === '30');
  assert.ok(pueState && pueState.coincidentWithMunicipalities);
  assert.ok(verState && verState.coincidentWithMunicipalities);

  // El área disuelta de cada estado debe coincidir exactamente con la suma de sus municipios (<0.01% diferencia)
  const pueSumArea = turf.area(pueSur.geometry) + turf.area(pueNorte.geometry);
  const pueDissolvedArea = turf.area(pueState.geometry);
  assert.ok(
    Math.abs(pueDissolvedArea - pueSumArea) / pueSumArea < 1e-4,
    'El límite estatal disuelto de Puebla debe coincidir exactamente con sus municipios'
  );

  // Todos los vértices de la frontera interestatal sinuosa deben conservarse exactamente en el límite disuelto
  const pueCoords = JSON.stringify(pueState.geometry);
  const verCoords = JSON.stringify(verState.geometry);
  for (const [lng, lat] of sharedBorderPts) {
    assert.ok(
      pueCoords.includes(`${lng},${lat}`),
      `El límite disuelto de Puebla debe conservar el vértice exacto (${lng}, ${lat})`
    );
    assert.ok(
      verCoords.includes(`${lng},${lat}`),
      `El límite disuelto de Veracruz debe conservar el vértice exacto (${lng}, ${lat})`
    );
  }

  // Verificar integración completa en el PDF con municipios coincidentes
  const aoi = makeRectPolygon(-97.32, 19.0, -97.06, 19.45);
  const studyArea = makeStudyArea('Corredor Puebla–Veracruz', aoi);
  const f1 = makeInegiFeature({
    id: 'pv1',
    geometry: aoi.geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  const res = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      studyAreaName: 'Corredor Puebla–Veracruz',
      includeStateBoundaries: true,
      includeMunicipalBoundaries: true,
    }),
    disableExternalBasemap: true,
    overrideMunicipalities: muns,
  });

  assert.equal(res.mapAssets.stateBoundariesIncluded, true);
  assert.equal(res.mapAssets.stateBoundariesDerivedFromMunicipalities, true);
  assert.equal(res.mapAssets.municipalBoundariesIncluded, true);
});

test('20. Rediseño de UBICACIÓN EN MÉXICO: cuadrícula regular equirectangular, contorno nacional, toponimia oceánica y marcador dinámico en cualquier AOI', async () => {
  // Verifica que la proyección Equirectangular produce paralelos y meridianos ortogonales rectos
  const eqc = createMexicoNationalEquirectangularProjection();
  const [xA, yA] = eqc.forward(-105, 15);
  const [xB, yB] = eqc.forward(-105, 30);
  const [xC, yC] = eqc.forward(-95, 20);
  const [xD, yD] = eqc.forward(-110, 20);
  assert.ok(Math.abs(xA - xB) < 1e-6, 'Los meridianos deben ser perfectamente verticales');
  assert.ok(Math.abs(yC - yD) < 1e-6, 'Los paralelos deben ser perfectamente horizontales');
  assert.ok(yB > yA && xC > xD);

  // Verifica contorno nacional exterior (unión de las 32 entidades)
  const outerContour = getNationalMexicoOuterContour();
  assert.ok(
    outerContour &&
      (outerContour.type === 'Polygon' || outerContour.type === 'MultiPolygon'),
    'Debe existir el contorno nacional exterior de México'
  );

  // Verifica comportamiento dinámico en dos AOIs distantes: Península de Yucatán (Q. Roo / Yucatán) en horizontal y vertical
  const penAoi = makeRectPolygon(-88.1, 20.6, -87.5, 21.05);
  const studyArea = makeStudyArea('Selvas de Yucatán–Quintana Roo', penAoi);
  const f1 = makeInegiFeature({
    id: 'yq1',
    geometry: penAoi.geometry,
    code: 'SMQ',
    name: 'Selva mediana subperennifolia',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  for (const orientation of ['portrait', 'landscape'] as const) {
    const res = await generateAoiScientificPdfReport({
      snapshot,
      config: makeReportConfig({
        title: 'Informe peninsular',
        studyAreaName: 'Selvas de Yucatán–Quintana Roo',
        orientation,
        includeLocatorMap: true,
      }),
      disableExternalBasemap: true,
    });

    assert.ok(res.mapAssets.intersectedEntityClaves.includes('23'));
    assert.ok(res.mapAssets.intersectedEntityClaves.includes('31'));
    assert.ok(!res.mapAssets.intersectedEntityClaves.includes('21'));
    assert.ok(res.mapAssets.nationalMapCrs.includes('Equirectangular'));

    const pdfText = await pdfBlobToLatin1Text(res.pdfBlob);
    assert.ok(pdfText.includes('UBICACI'), 'Debe mostrar título UBICACIÓN EN MÉXICO');
    assert.ok(pdfText.includes('GOLFO DE'), 'Debe mostrar toponimia GOLFO DE MÉXICO');
    assert.ok(pdfText.includes('PAC'), 'Debe mostrar toponimia OCÉANO PACÍFICO');
    assert.ok(pdfText.includes('CARIBE'), 'Debe mostrar toponimia MAR CARIBE');
    assert.ok(pdfText.includes('INEGI, Marco Geoestad'), 'Debe citar fuente oficial INEGI');
    assert.ok(
      !pdfText.toLowerCase().includes('localizaci\u00f3n regional'),
      'No debe mostrar el bloque eliminado de Localización regional'
    );
    assert.ok(!/\bdpi\b/i.test(pdfText), 'No debe incluir DPI en los metadatos del PDF');
  }
});

test('21. Restauración de límites administrativos: simbología municipal (#8C969C, 0.6 pt, 100%), estatal (#475A60, 1.2 pt, 100%), orden encima de polígonos temáticos, personalización y aviso explícito', async () => {
  // 1. Verificar constantes predeterminadas compartidas
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.hex, '#8C969C');
  assert.deepEqual(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.rgb, [140, 150, 156]);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.widthPt, 0.6);
  assert.ok(
    Math.abs(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.widthMm - 0.6 * PT_TO_MM) < 1e-9
  );
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.opacity, 1.0);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.dashed, false);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.municipal.fill, null);

  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.hex, '#475A60');
  assert.deepEqual(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.rgb, [71, 90, 96]);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.widthPt, 1.2);
  assert.ok(
    Math.abs(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.widthMm - 1.2 * PT_TO_MM) < 1e-9
  );
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.opacity, 1.0);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.dashed, false);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.state.fill, null);

  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.hex, '#B52B27');
  assert.deepEqual(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.rgb, [181, 43, 39]);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.widthPt, 1.2);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.opacity, 1.0);
  assert.equal(ADMINISTRATIVE_BOUNDARY_SYMBOLOGY.aoi.dashed, false);

  // Ambos tipos de límites deben estar activos por defecto
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.includeMunicipalBoundaries, true);
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.includeStateBoundaries, true);
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.municipalBoundaryColor, '#8C969C');
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.municipalBoundaryWidthPt, 0.6);
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.stateBoundaryColor, '#475A60');
  assert.equal(DEFAULT_AOI_REPORT_CONFIG.stateBoundaryWidthPt, 1.2);

  // 2. Generar PDF con municipios coincidentes y verificar operadores PDF exactos + orden de capas
  const muns: InegiMunicipalityFeature[] = [
    {
      cvegeo: '21001',
      cve_ent: '21',
      cve_mun: '001',
      nomgeo: 'Municipio Puebla A',
      pobTotal: 14000,
      centroid: [-97.35, 19.2],
      bbox: [-97.5, 19.0, -97.2, 19.4],
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-97.5, 19.0],
            [-97.2, 19.0],
            [-97.2, 19.4],
            [-97.5, 19.4],
            [-97.5, 19.0],
          ],
        ],
      },
    },
    {
      cvegeo: '30001',
      cve_ent: '30',
      cve_mun: '001',
      nomgeo: 'Municipio Veracruz A',
      pobTotal: 19000,
      centroid: [-97.05, 19.2],
      bbox: [-97.2, 19.0, -96.9, 19.4],
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-97.2, 19.0],
            [-96.9, 19.0],
            [-96.9, 19.4],
            [-97.2, 19.4],
            [-97.2, 19.0],
          ],
        ],
      },
    },
  ];

  const aoi = makeRectPolygon(-97.35, 19.05, -97.05, 19.35);
  const studyArea = makeStudyArea('Verificación Simbología', aoi);
  const f1 = makeInegiFeature({
    id: 'sym1',
    geometry: aoi.geometry,
    code: 'BP',
    name: 'Bosque de pino',
    seriesId: 'VII',
  });
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset: makeDataset('VII', [f1]),
    features: [f1],
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);

  const res = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      studyAreaName: 'Verificación Simbología',
      includeStateBoundaries: true,
      includeMunicipalBoundaries: true,
    }),
    disableExternalBasemap: true,
    overrideMunicipalities: muns,
  });

  assert.equal(res.mapAssets.municipalBoundariesIncluded, true);
  assert.equal(res.mapAssets.stateBoundariesIncluded, true);
  assert.equal(res.mapAssets.municipalBoundaryCount, 2);
  assert.equal(res.mapAssets.stateBoundaryCount, 2);

  const pdfStream = await pdfBlobToLatin1Text(res.pdfBlob);

  // Polígono temático (con máscara even-odd W* n y relleno B*) debe dibujarse ANTES que límites municipales
  const thematicFillIdx = pdfStream.indexOf('W*\nn');
  assert.ok(thematicFillIdx >= 0, 'Debe existir la máscara even-odd de polígonos temáticos del AOI');

  // Color RGB municipal #8C969C (0.55 0.59 0.61 RG) y grosor 0.6 pt (0.6 w) con línea continua
  const munColorIdx = pdfStream.indexOf('0.55 0.59 0.61 RG');
  assert.ok(munColorIdx >= 0, 'Debe emitir color municipal #8C969C (0.55 0.59 0.61 RG)');
  const munWindow = pdfStream.slice(Math.max(0, munColorIdx - 120), munColorIdx + 120);
  assert.ok(
    /0\.60?\s+w\b/.test(munWindow),
    `El grosor del límite municipal debe ser 0.6 pt (0.6 w). Ventana: ${munWindow}`
  );
  assert.ok(
    !/\[\s*[\d.]+\s+[\d.]+\s*\]\s+0\s+d/.test(munWindow),
    'Los límites municipales deben ser líneas continuas sin patrón discontinuo'
  );

  // Color RGB estatal #475A60 (0.28 0.35 0.38 RG) y grosor 1.2 pt (1.2 w) con línea continua
  const stateColorIdx = pdfStream.indexOf('0.28 0.35 0.38 RG');
  assert.ok(stateColorIdx >= 0, 'Debe emitir color estatal #475A60 (0.28 0.35 0.38 RG)');
  const stateWindow = pdfStream.slice(Math.max(0, stateColorIdx - 120), stateColorIdx + 120);
  assert.ok(
    /1\.20?\s+w\b/.test(stateWindow),
    `El grosor del límite estatal debe ser 1.2 pt (1.2 w). Ventana: ${stateWindow}`
  );
  assert.ok(
    !/\[\s*[\d.]+\s+[\d.]+\s*\]\s+0\s+d/.test(stateWindow),
    'Los límites estatales deben ser líneas continuas sin patrón discontinuo'
  );

  // Color RGB AOI rojo oscuro #B52B27 (0.71 0.17 0.15 RG) y grosor 1.2 pt (1.2 w)
  const aoiColorIdx = pdfStream.indexOf('0.71 0.17 0.15 RG');
  assert.ok(aoiColorIdx >= 0, 'Debe emitir color rojo oscuro del AOI #B52B27 (0.71 0.17 0.15 RG)');

  // Orden estricto de capas: polígonos temáticos -> límites municipales -> límites estatales -> contorno rojo AOI
  assert.ok(
    thematicFillIdx < munColorIdx &&
      munColorIdx < stateColorIdx &&
      stateColorIdx < aoiColorIdx,
    'El orden de dibujo debe ser: polígonos temáticos -> límites municipales -> límites estatales -> contorno rojo del AOI'
  );

  // 3. Verificar controles personalizados de grosor, color y opacidad
  const customRes = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      studyAreaName: 'Simbología Personalizada',
      includeMunicipalBoundaries: true,
      includeStateBoundaries: true,
      municipalBoundaryColor: '#334455',
      municipalBoundaryWidthPt: 0.9,
      municipalBoundaryOpacity: 0.75,
      stateBoundaryColor: '#112233',
      stateBoundaryWidthPt: 1.8,
      stateBoundaryOpacity: 0.9,
    }),
    disableExternalBasemap: true,
    overrideMunicipalities: muns,
  });
  const customStream = await pdfBlobToLatin1Text(customRes.pdfBlob);
  assert.ok(/\/CA\s+0\.75\b/.test(customStream), 'Debe aplicar opacidad municipal personalizada 75%');
  assert.ok(/\/CA\s+0\.9\b/.test(customStream), 'Debe aplicar opacidad estatal personalizada 90%');
  assert.ok(
    /(?:0\.90*\d*|0\.899\d*)\s+w\b/.test(customStream),
    'Debe aplicar grosor municipal personalizado 0.9 pt'
  );
  assert.ok(
    /(?:1\.80*\d*|1\.799\d*)\s+w\b/.test(customStream),
    'Debe aplicar grosor estatal personalizado 1.8 pt'
  );

  // 4. Si las fuentes oficiales no están disponibles, debe informar explícitamente sin sustituir por aproximaciones
  const offlineRes = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig({
      studyAreaName: 'Sin Red Oficial',
      includeMunicipalBoundaries: true,
      includeStateBoundaries: true,
    }),
    disableExternalBasemap: true,
  });
  assert.equal(offlineRes.mapAssets.municipalBoundariesIncluded, false);
  assert.equal(offlineRes.mapAssets.stateBoundariesIncluded, false);
  assert.ok(
    offlineRes.mapAssets.administrativeBoundaryWarning &&
      offlineRes.mapAssets.administrativeBoundaryWarning.includes('INEGI'),
    'Debe reportar advertencia explícita al usuario cuando no sea posible consultar las fuentes oficiales'
  );
});




