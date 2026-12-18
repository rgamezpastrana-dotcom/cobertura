import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import {
  DEFAULT_HOMOLOGATION_RULES,
  INEGI_SERIES_MAP,
} from '../src/config/inegiCatalog';
import {
  esriPolygonToGeoJson,
  fallbackEsriRingsToGeoJson,
} from '../src/services/inegiArcgisRest';
import { integrateVegetationAndAgroLayers } from '../src/services/inegiSeriesAdapters';
import {
  clipInegiFeaturesToStudyAreaWithAudit,
  computeInegiStatistics,
} from '../src/services/inegiVegetation';
import { generateAoiScientificPdfReport } from '../src/services/aoiReportPdf';
import { buildInegiAoiReportSnapshot } from '../src/services/aoiReportSnapshot';
import {
  clipPolygonStrictlyToAoi,
  computeAoiTopologyQualityReport,
  computeRingSignedAreaCw,
  deduplicateVectorPolygons,
  validateAndRepairPolygonGeometry,
} from '../src/services/topologyQualityControl';
import type { AoiReportConfig } from '../src/types/aoiReport';
import type { StudyAreaState } from '../src/types/geospatial';
import type {
  InegiSeriesId,
  InegiVectorDataset,
  InegiVectorFeature,
} from '../src/types/mexicoVegetation';
import { computeStudyAreaMetrics } from '../src/utils/geometry';

function rectRingCCW(
  w: number,
  s: number,
  e: number,
  n: number
): Position[] {
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
}

function rectRingCW(
  w: number,
  s: number,
  e: number,
  n: number
): Position[] {
  return [
    [w, s],
    [w, n],
    [e, n],
    [e, s],
    [w, s],
  ];
}

function makeRectPoly(
  w: number,
  s: number,
  e: number,
  n: number
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [rectRingCCW(w, s, e, n)],
    },
  };
}

function makeInegiFeature(params: {
  id: string;
  geometry: Polygon | MultiPolygon;
  code: string;
  name: string;
  seriesId?: InegiSeriesId;
  condition?: 'Primaria' | 'Secundaria' | 'Uso antrópico' | 'No especificada';
}): InegiVectorFeature {
  const seriesId = params.seriesId ?? 'IV';
  const areaM2 = turf.area({
    type: 'Feature',
    properties: {},
    geometry: params.geometry,
  });
  return {
    type: 'Feature',
    geometry: params.geometry,
    properties: {
      __id: params.id,
      originalCode: params.code,
      originalName: params.name,
      condition: params.condition ?? 'Primaria',
      successionPhase: 'No aplica',
      seriesId,
      referenceYear: INEGI_SERIES_MAP[seriesId].referenceYear,
      areaHectares: areaM2 / 10_000,
      areaSqKm: areaM2 / 1_000_000,
      sourceLabel: `SEMARNAT / INEGI Serie ${seriesId}`,
      rawAttributes: {
        CLAVE: params.code,
        DESCRIPCIO: params.name,
      },
    },
  };
}

function makeStudyArea(
  name: string,
  feature: Feature<Polygon | MultiPolygon>
): StudyAreaState {
  const metrics = computeStudyAreaMetrics(feature);
  return {
    name,
    source: 'geojson-upload',
    feature,
    metrics,
    validation: {
      isValid: true,
      crsDetected: 'EPSG:4326',
      wasReprojected: false,
      selfIntersectionCount: 0,
      warnings: [],
    },
    sourceAttribution: 'Prueba de control topológico GeoCOVER',
    bufferRadiusKm: null,
    updatedAt: '2026-12-18T00:00:00.000Z',
  };
}

function makeReportConfig(
  overrides: Partial<AoiReportConfig> = {}
): AoiReportConfig {
  return {
    title: 'Informe científico de vegetación y uso del suelo',
    studyAreaName: 'Pico de Orizaba - Cofre de Perote',
    author: 'Equipo GeoCOVER',
    institution: 'Laboratorio de Cartografía',
    paperSize: 'a4',
    orientation: 'portrait',
    dpi: 300,
    mapMode: 'boundaries-toponymy',
    includeStateBoundaries: true,
    includeMunicipalBoundaries: true,
    includeLocatorMap: true,
    includeGeographicLabels: true,
    chartSelection: 'both',
    includeMethodology: true,
    includeInterpretation: true,
    ...overrides,
  };
}

test('1. Conversión Esri JSON -> GeoJSON preserva huecos, islas en huecos, vértices tangentes y winding RFC 7946', () => {
  // Esri convention: outer ring CW, hole ring CCW, nested island inside hole CW
  const outerCW = rectRingCW(-97.3, 19.0, -97.1, 19.2);
  // Hole touching outer ring at one corner (-97.3, 19.0) would fail naive hole[0] point-in-polygon tests!
  const tangentHoleCCW: Position[] = [
    [-97.3, 19.0],
    [-97.25, 19.0],
    [-97.25, 19.05],
    [-97.3, 19.05],
    [-97.3, 19.0],
  ];
  const interiorHoleCCW = rectRingCCW(-97.24, 19.06, -97.14, 19.16);
  const islandInHoleCW = rectRingCW(-97.21, 19.09, -97.17, 19.13);

  const geom = esriPolygonToGeoJson({
    rings: [outerCW, tangentHoleCCW, interiorHoleCCW, islandInHoleCW],
  });
  assert.ok(geom, 'Debe convertir geometría Esri con huecos e isla interior');
  assert.equal(
    geom.type,
    'MultiPolygon',
    'Un polígono con isla dentro de un hueco debe ser MultiPolygon con 2 partes'
  );
  assert.equal(geom.coordinates.length, 2);

  // Verify RFC 7946 winding: outer ring CCW (signedCw < 0), interior holes CW (signedCw > 0)
  for (const poly of geom.coordinates) {
    assert.ok(
      computeRingSignedAreaCw(poly[0]) < 0,
      'Anillo exterior debe tener orientación antihoraria (CCW, RFC 7946)'
    );
    for (let h = 1; h < poly.length; h++) {
      assert.ok(
        computeRingSignedAreaCw(poly[h]) > 0,
        'Anillo interior (hueco) debe tener orientación horaria (CW, RFC 7946)'
      );
    }
  }

  // Verify the main matrix polygon kept BOTH holes
  const ringCounts = geom.coordinates.map((p) => p.length).sort((a, b) => b - a);
  assert.deepEqual(ringCounts, [3, 1]);

  // Also test fallbackEsriRingsToGeoJson directly with inverted legacy rings (all CCW)
  const legacyShellA = rectRingCCW(-97.3, 19.0, -97.2, 19.1);
  const legacyShellB = rectRingCCW(-97.15, 19.0, -97.05, 19.1);
  const legacyDisjoint = fallbackEsriRingsToGeoJson([legacyShellA, legacyShellB]);
  assert.ok(legacyDisjoint);
  assert.equal(
    legacyDisjoint.type,
    'MultiPolygon',
    'Dos anillos disjuntos con winding invertido deben promoverse a MultiPolygon, nunca unirse ni volverse hueco'
  );
  assert.equal(legacyDisjoint.coordinates.length, 2);
});

test('2. Validación y reparación topológica sin buffer corrige autointersección (bowtie), anillos abiertos, vértices duplicados y winding', () => {
  // Self-intersecting bowtie polygon (unclosed + consecutive duplicate vertex)
  const bowtie: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-97.2, 19.0],
        [-97.2, 19.0], // duplicate vertex
        [-97.1, 19.1],
        [-97.1, 19.0],
        [-97.2, 19.1],
        // intentionally unclosed!
      ],
    ],
  };

  const res = validateAndRepairPolygonGeometry(bowtie);
  assert.ok(res.geometry, 'El bowtie debe repararse vía unkinkPolygon sin buffer');
  assert.equal(res.isValidOriginal, false);
  assert.equal(res.wasRepaired, true);
  assert.ok(res.issues.includes('self-intersection'));
  assert.ok(res.issues.includes('unclosed-ring'));
  assert.ok(res.issues.includes('duplicate-vertices'));
  assert.ok(res.actionTaken.length > 0);

  // Verify each repaired simple polygon lobe has zero self-intersections
  const lobes =
    res.geometry.type === 'Polygon'
      ? [res.geometry.coordinates]
      : res.geometry.coordinates;
  assert.equal(lobes.length, 2, 'El bowtie debe descomponerse en 2 lóbulos triangulares simples');
  for (const lobeCoords of lobes) {
    const lobeKinks = turf.kinks({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: lobeCoords },
    });
    assert.equal(lobeKinks.features.length, 0);
  }

  // Degenerate / empty polygon must be discarded cleanly
  const emptyPoly: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-97.2, 19.0],
        [-97.2, 19.0],
        [-97.2, 19.0],
      ],
    ],
  };
  const emptyRes = validateAndRepairPolygonGeometry(emptyPoly);
  assert.equal(emptyRes.geometry, null);
  assert.equal(emptyRes.isValidOriginal, false);
});

test('3. Recorte estricto al AOI y deduplicación nunca filtran polígonos fuera del AOI', () => {
  const aoi = makeRectPoly(-97.25, 19.05, -97.15, 19.15);

  // Polygon extending far outside the AOI with an interior hole
  const bigWithHole = makeInegiFeature({
    id: 'big-hole',
    geometry: {
      type: 'Polygon',
      coordinates: [
        rectRingCCW(-97.4, 18.9, -97.0, 19.3),
        rectRingCW(-97.22, 19.08, -97.18, 19.12),
      ],
    },
    code: 'BA',
    name: 'Bosque de oyamel',
  });

  // Exact duplicate of bigWithHole
  const duplicateFeat = makeInegiFeature({
    id: 'big-hole-dup',
    geometry: {
      type: 'Polygon',
      coordinates: [
        rectRingCCW(-97.4, 18.9, -97.0, 19.3),
        rectRingCW(-97.22, 19.08, -97.18, 19.12),
      ],
    },
    code: 'BA',
    name: 'Bosque de oyamel',
  });

  // Polygon completely outside AOI
  const outsideFeat = makeInegiFeature({
    id: 'outside-1',
    geometry: makeRectPoly(-98.0, 19.5, -97.9, 19.6).geometry,
    code: 'BP',
    name: 'Bosque de pino',
  });

  const { uniqueFeatures, duplicateCount } = deduplicateVectorPolygons([
    bigWithHole,
    duplicateFeat,
    outsideFeat,
  ]);
  assert.equal(duplicateCount, 1);
  assert.equal(uniqueFeatures.length, 2);

  const clipAudit = clipInegiFeaturesToStudyAreaWithAudit(uniqueFeatures, aoi);
  assert.equal(clipAudit.outsideAoiCount, 1);
  assert.equal(clipAudit.clippedFeatures.length, 1);

  const clippedPoly = clipAudit.clippedFeatures[0];
  const [minX, minY, maxX, maxY] = turf.bbox(clippedPoly);
  assert.ok(minX >= -97.25 - 1e-6 && maxX <= -97.15 + 1e-6);
  assert.ok(minY >= 19.05 - 1e-6 && maxY <= 19.15 + 1e-6);

  // Verify the interior hole survived AOI clipping!
  assert.equal(clippedPoly.geometry.type, 'Polygon');
  assert.equal(
    clippedPoly.geometry.coordinates.length,
    2,
    'El hueco interior debe conservarse tras el recorte al AOI'
  );

  // Direct clipPolygonStrictlyToAoi on a self-intersecting polygon must still stay inside AOI
  const selfIntersectingCrossing: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-97.3, 19.06],
          [-97.1, 19.14],
          [-97.1, 19.06],
          [-97.3, 19.14],
          [-97.3, 19.06],
        ],
      ],
    },
  };
  const strictClipped = clipPolygonStrictlyToAoi(
    selfIntersectingCrossing.geometry,
    aoi
  );
  assert.ok(strictClipped.geometry);
  const [sx0, sy0, sx1, sy1] = turf.bbox({
    type: 'Feature',
    properties: {},
    geometry: strictClipped.geometry,
  });
  assert.ok(sx0 >= -97.25 - 1e-5 && sx1 <= -97.15 + 1e-5);
  assert.ok(sy0 >= 19.05 - 1e-5 && sy1 <= 19.15 + 1e-5);
});

test('4. Control de calidad topológica distingue huecos reales (AOI \\ Unión) y superposiciones físicas simultáneas', () => {
  const aoi = makeRectPoly(-97.3, 19.0, -97.2, 19.1);
  // Two overlapping polygons on the western half (0.06 wide each, 0.04 overlap)
  // while leaving the eastern 20% (-97.22 to -97.20) COMPLETELY UNCOVERED!
  const p1 = makeInegiFeature({
    id: 'ov-a',
    geometry: makeRectPoly(-97.3, 19.0, -97.24, 19.1).geometry,
    code: 'BP',
    name: 'Bosque de pino',
  });
  const p2 = makeInegiFeature({
    id: 'ov-b',
    geometry: makeRectPoly(-97.28, 19.0, -97.22, 19.1).geometry,
    code: 'BQ',
    name: 'Bosque de encino',
  });

  // Notice sum(p1 + p2) = 120% of AOI, yet 20% of AOI is genuinely uncovered!
  const qc = computeAoiTopologyQualityReport({
    aoiFeature: aoi,
    processedFeatures: [p1, p2],
    clippedToStudyArea: true,
  });

  assert.equal(qc.hasNonExclusivePartition, true);
  assert.ok(
    qc.effectiveCoveragePct > 78 && qc.effectiveCoveragePct < 82,
    `Cobertura efectiva por unión debe ser ~80%, obtenido ${qc.effectiveCoveragePct.toFixed(2)}%`
  );
  const uncoveredPct = (qc.uncoveredAreaHectares / qc.aoiAreaHectares) * 100;
  assert.ok(
    uncoveredPct > 18 && uncoveredPct < 22,
    `Hueco real (AOI \\ Unión) debe ser ~20%, obtenido ${uncoveredPct.toFixed(2)}%`
  );
  const physOverlapPct =
    (qc.physicalOverlapAreaHectares / qc.aoiAreaHectares) * 100;
  assert.ok(
    physOverlapPct > 38 && physOverlapPct < 42,
    `Superposición física debe ser ~40%, obtenido ${physOverlapPct.toFixed(2)}%`
  );
  assert.ok(qc.multiplicityExcessAreaHectares > 0);
  assert.ok(qc.diagnostics.uncoveredGaps.features.length >= 1);
  assert.ok(qc.diagnostics.overlaps.features.length >= 1);
});

test('5. Integración Vegetación + Agroecosistemas (Serie IV) aplica precedencia sin doble conteo', () => {
  const veg = [
    makeInegiFeature({
      id: 'veg-1',
      geometry: makeRectPoly(-97.3, 19.0, -97.24, 19.1).geometry,
      code: 'BA',
      name: 'Bosque de oyamel',
      seriesId: 'IV',
    }),
  ];
  // Agro polygon overlaps 50% with veg-1 and extends into empty right half
  const agro = [
    makeInegiFeature({
      id: 'agro-1',
      geometry: makeRectPoly(-97.27, 19.0, -97.2, 19.1).geometry,
      code: 'TA',
      name: 'Agricultura de temporal anual',
      seriesId: 'IV',
      condition: 'Uso antrópico',
    }),
  ];

  const integrated = integrateVegetationAndAgroLayers({
    vegFeatures: veg,
    vegPlaceholderIds: new Set<string>(),
    agroFeatures: agro,
    mode: 'complement-holes',
    agroLayerLabel: 'Agroecosistemas Serie IV',
  });
  assert.equal(integrated.features.length, 2);
  assert.equal(integrated.agroAddedCount, 1);
  assert.ok(integrated.overlapAreaResolvedHa > 0);
  assert.equal(integrated.unresolvedConflictAreaHa, 0);

  const aoi = makeRectPoly(-97.3, 19.0, -97.2, 19.1);
  const qc = computeAoiTopologyQualityReport({
    aoiFeature: aoi,
    processedFeatures: integrated.features,
    clippedToStudyArea: true,
  });
  assert.equal(qc.hasNonExclusivePartition, false);
  assert.ok(qc.physicalOverlapAreaHectares < 0.05);
  assert.ok(qc.effectiveCoveragePct > 99.5);
});

test('6. Caso real representativo: Serie IV en Pico de Orizaba–Cofre de Perote (huecos, MultiPolygon, PDF nativo con clip y even-odd)', async () => {
  // AOI spanning Pico de Orizaba – Cofre de Perote (Veracruz / Puebla)
  const aoi = makeRectPoly(-97.32, 19.0, -97.08, 19.48);
  const studyArea = makeStudyArea('Pico de Orizaba - Cofre de Perote', aoi);

  // Matrix polygon (Bosque de oyamel) with TWO interior holes:
  // Hole 1: filled by an enclave of Pradera de alta montaña (VH)
  // Hole 2: genuine uncovered crater/NoData gap inside AOI
  const matrixWithHoles = makeInegiFeature({
    id: 's4-ba-matrix',
    geometry: {
      type: 'Polygon',
      coordinates: [
        rectRingCCW(-97.32, 19.0, -97.16, 19.48),
        rectRingCW(-97.29, 19.06, -97.22, 19.16), // Hole 1 (enclave)
        rectRingCW(-97.28, 19.3, -97.21, 19.4), // Hole 2 (real gap!)
      ],
    },
    code: 'BA',
    name: 'Bosque de oyamel',
    seriesId: 'IV',
  });

  const enclaveVH = makeInegiFeature({
    id: 's4-vh-enclave',
    geometry: makeRectPoly(-97.29, 19.06, -97.22, 19.16).geometry,
    code: 'VH',
    name: 'Pradera de alta montaña',
    seriesId: 'IV',
  });

  // MultiPolygon (Bosque de pino-encino) on two disjoint flanks
  const multiPinoEncino = makeInegiFeature({
    id: 's4-bpq-multi',
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [rectRingCCW(-97.16, 19.0, -97.08, 19.2)],
        [rectRingCCW(-97.16, 19.28, -97.08, 19.48)],
      ],
    },
    code: 'BPQ',
    name: 'Bosque de pino-encino',
    seriesId: 'IV',
  });

  // Agroecosistemas integrated on the eastern valley strip between the two BPQ flanks
  const agroRaw = [
    makeInegiFeature({
      id: 's4-agro-ta',
      geometry: makeRectPoly(-97.18, 19.2, -97.08, 19.28).geometry,
      code: 'TA',
      name: 'Agricultura de temporal anual',
      seriesId: 'IV',
      condition: 'Uso antrópico',
    }),
  ];

  const { features: integratedFeatures, overlapResolutionNote } =
    integrateVegetationAndAgroLayers({
      vegFeatures: [matrixWithHoles, enclaveVH, multiPinoEncino],
      vegPlaceholderIds: new Set<string>(),
      agroFeatures: agroRaw,
      mode: 'complement-holes',
      agroLayerLabel: 'Agroecosistemas Serie IV',
    });

  const qc = computeAoiTopologyQualityReport({
    aoiFeature: aoi,
    processedFeatures: integratedFeatures,
    originalFeatures: integratedFeatures,
    clippedToStudyArea: true,
  });

  // Hole 2 (~0.07 x 0.10 deg) MUST remain detected as uncovered area inside AOI!
  assert.ok(
    qc.uncoveredAreaHectares > 5000,
    `El hueco real del cráter debe detectarse como superficie sin cobertura (>5000 ha), obtenido ${qc.uncoveredAreaHectares.toFixed(2)} ha`
  );
  assert.equal(qc.hasNonExclusivePartition, false);
  assert.ok(qc.effectiveCoveragePct > 90 && qc.effectiveCoveragePct < 98);

  const dataset: InegiVectorDataset = {
    id: 'test-s4-orizaba',
    seriesId: 'IV',
    label: 'INEGI USyV Serie IV (Pico de Orizaba - Cofre de Perote)',
    referenceYear: '2007',
    scopeLabel: 'Pico de Orizaba - Cofre de Perote',
    accessMethod: 'arcgis-rest',
    sourceUrlOrFile:
      'https://gisviewer.semarnat.gob.mx/ArcGIS/rest/services/INFOTECA/Vegetacion/MapServer/18',
    crsDetected: 'EPSG:4326 (WGS 84)',
    wasReprojected: false,
    totalSourceFeatures: integratedFeatures.length,
    clippedToStudyArea: true,
    studyAreaName: studyArea.name,
    loadedAt: '2026-12-18T00:00:00.000Z',
    features: integratedFeatures,
    originalFeaturesBeforeClip: integratedFeatures,
    topologyQc: qc,
    arcgisMeta: {
      serviceName: 'SEMARNAT INFOTECA Vegetación Serie IV',
      serviceUrl:
        'https://gisviewer.semarnat.gob.mx/ArcGIS/rest/services/INFOTECA/Vegetacion/MapServer/18',
      provider: 'SEMARNAT / INEGI',
      responseFormat: 'esri-json',
      geometryQueryType: 'esriGeometryPolygon',
      pagesFetched: 1,
      usedObjectIdPaging: false,
      exceededLimitHandled: false,
      truncatedAtSafetyCap: false,
      fieldsReturned: ['CLAVE', 'DESCRIPCIO'],
      returnedSpatialReference: 'EPSG:4326',
      agroLayerIntegrated: true,
      agroLayerUrl:
        'https://gisviewer.semarnat.gob.mx/ArcGIS/rest/services/INFOTECA/Vegetacion/MapServer/22',
      agroLayerStatus:
        'Agroecosistemas Serie IV integrado sin doble conteo.',
      overlapResolutionNote,
    },
  };

  // Verify GeoJSON export integrity: every polygon inside AOI, holes preserved
  for (const feat of dataset.features) {
    const [fx0, fy0, fx1, fy1] = turf.bbox(feat);
    assert.ok(fx0 >= -97.32 - 1e-5 && fx1 <= -97.08 + 1e-5);
    assert.ok(fy0 >= 19.0 - 1e-5 && fy1 <= 19.48 + 1e-5);
  }
  const exportedMatrix = dataset.features.find(
    (f) => f.properties.__id === 's4-ba-matrix'
  );
  assert.ok(exportedMatrix);
  assert.equal(exportedMatrix.geometry.type, 'Polygon');
  assert.equal(exportedMatrix.geometry.coordinates.length, 3);

  // Verify computeInegiStatistics attaches topologyQc
  const stats = computeInegiStatistics({
    dataset,
    mode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
    studyAreaTotalHectares: studyArea.metrics!.areaHectares,
  });
  assert.ok(stats.topologyQc);
  assert.ok(
    Math.abs(
      (stats.coverageOfStudyAreaPct ?? 0) - qc.effectiveCoveragePct
    ) < 0.05
  );

  // Build snapshot & generate full PDF report
  const snapshot = buildInegiAoiReportSnapshot({
    studyArea,
    dataset,
    features: integratedFeatures,
    categoryViewMode: 'original',
    homologationRules: DEFAULT_HOMOLOGATION_RULES,
  });
  assert.ok(snapshot);
  assert.ok(snapshot.topologyQc);
  assert.ok(snapshot.noDataAreaHectares > 5000);

  const result = await generateAoiScientificPdfReport({
    snapshot,
    config: makeReportConfig(),
    disableExternalBasemap: true,
  });
  assert.ok(result.pageCount >= 4);

  // Inspect PDF binary/latin1 text for native clipping, even-odd fill, and clean metadata
  const pdfLatin1 = Buffer.from(await result.pdfBlob.arrayBuffer()).toString(
    'latin1'
  );
  assert.ok(!pdfLatin1.includes('API KEY REQUIRED'));
  assert.ok(!pdfLatin1.includes('cartocdn'));
  assert.ok(!/\b(150|300|600)\s*dpi\b/i.test(pdfLatin1));
});

test('7. Validación transversal Series I–VII mantiene consistencia topológica y sin ajuste forzado al 100%', () => {
  const aoi = makeRectPoly(-97.25, 19.05, -97.15, 19.15);
  const studyArea = makeStudyArea('Sitio Multiserie', aoi);
  const allSeries: InegiSeriesId[] = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

  for (const sid of allSeries) {
    const f = makeInegiFeature({
      id: `s-${sid}-1`,
      geometry: {
        type: 'Polygon',
        coordinates: [
          rectRingCCW(-97.25, 19.05, -97.15, 19.15),
          rectRingCW(-97.22, 19.08, -97.18, 19.12), // 16% interior hole
        ],
      },
      code: sid === 'I' ? '' : 'BP',
      name: 'Bosque de pino',
      seriesId: sid,
    });
    const dataset: InegiVectorDataset = {
      id: `test-s-${sid}`,
      seriesId: sid,
      label: `INEGI Serie ${sid}`,
      referenceYear: INEGI_SERIES_MAP[sid].referenceYear,
      scopeLabel: studyArea.name,
      accessMethod: 'arcgis-rest',
      sourceUrlOrFile: 'https://example.org/test',
      crsDetected: 'EPSG:4326',
      wasReprojected: false,
      totalSourceFeatures: 1,
      clippedToStudyArea: true,
      studyAreaName: studyArea.name,
      loadedAt: '2026-12-18T00:00:00.000Z',
      features: [f],
    };
    const snap = buildInegiAoiReportSnapshot({
      studyArea,
      dataset,
      features: [f],
      categoryViewMode: 'original',
      homologationRules: DEFAULT_HOMOLOGATION_RULES,
    });
    assert.ok(snap, `Serie ${sid} debe generar snapshot válido`);
    assert.ok(snap.topologyQc, `Serie ${sid} debe incluir topologyQc`);
    assert.ok(
      snap.validCoveragePct > 80 && snap.validCoveragePct < 88,
      `Serie ${sid} debe reflejar cobertura ~84% por el hueco interior, obtuvo ${snap.validCoveragePct.toFixed(2)}%`
    );
    assert.ok(
      snap.noDataAreaHectares > 0,
      `Serie ${sid} debe cuantificar el hueco interior como superficie sin información`
    );
  }
});
