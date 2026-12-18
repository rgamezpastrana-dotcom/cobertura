import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature } from 'geojson';
import { INEGI_ARCGIS_VECTOR_SOURCES } from '../src/config/inegiCatalog';
import {
  esriPolygonToGeoJson,
  getRestErrorCategoryLabel,
  InegiArcGisRestError,
  inspectAndNormalizeSpatialReference,
} from '../src/services/inegiArcgisRest';
import {
  adaptInegiFeatureAttributes,
  integrateVegetationAndAgroLayers,
} from '../src/services/inegiSeriesAdapters';
import type {
  InegiRestErrorCategory,
  InegiVectorFeature,
} from '../src/types/mexicoVegetation';

describe('Catálogo de servicios vectoriales históricos INEGI (Series I–VII)', () => {
  it('configura capas oficiales INFOTECA correctas en Series I–V y conserva Series VI–VII', () => {
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.I[0].url.endsWith('/MapServer/3'));
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.II[0].url.endsWith('/MapServer/6'));
    assert.ok(
      INEGI_ARCGIS_VECTOR_SOURCES.II[0].complementaryAgroUrl?.endsWith('/MapServer/9')
    );
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.III[0].url.endsWith('/MapServer/12'));
    assert.ok(
      INEGI_ARCGIS_VECTOR_SOURCES.III[0].complementaryAgroUrl?.endsWith('/MapServer/15')
    );
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.IV[0].url.endsWith('/MapServer/18'));
    assert.ok(
      INEGI_ARCGIS_VECTOR_SOURCES.IV[0].complementaryAgroUrl?.endsWith('/MapServer/22')
    );
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.V[0].url.endsWith('/MapServer/25'));
    assert.ok(
      INEGI_ARCGIS_VECTOR_SOURCES.V[0].complementaryAgroUrl?.endsWith('/MapServer/28')
    );
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.VI[0].url.endsWith('/MapServer/2'));
    assert.ok(INEGI_ARCGIS_VECTOR_SOURCES.VII[0].url.endsWith('/MapServer/1'));

    for (const s of ['I', 'II', 'III', 'IV', 'V'] as const) {
      assert.equal(INEGI_ARCGIS_VECTOR_SOURCES[s].length, 2);
      assert.ok(
        INEGI_ARCGIS_VECTOR_SOURCES[s][0].url.includes('gisviewer.semarnat.gob.mx')
      );
      assert.ok(
        INEGI_ARCGIS_VECTOR_SOURCES[s][1].url.includes('geomatica.semarnat.gob.mx')
      );
    }
  });
});

describe('Conversión Esri JSON → GeoJSON (@terraformer/arcgis) y validación de CRS', () => {
  it('conserva huecos interiores y multipolígonos al convertir Esri JSON', () => {
    // Polígono exterior horario + hueco antihorario + segunda isla horaria
    const esriGeom = {
      rings: [
        [
          [-97.3, 19.0],
          [-97.3, 19.2],
          [-97.1, 19.2],
          [-97.1, 19.0],
          [-97.3, 19.0],
        ],
        [
          [-97.25, 19.05],
          [-97.15, 19.05],
          [-97.15, 19.15],
          [-97.25, 19.15],
          [-97.25, 19.05],
        ],
        [
          [-97.05, 19.3],
          [-97.05, 19.4],
          [-96.95, 19.4],
          [-96.95, 19.3],
          [-97.05, 19.3],
        ],
      ],
    };

    const geo = esriPolygonToGeoJson(esriGeom);
    assert.ok(geo);
    assert.equal(geo.type, 'MultiPolygon');
    assert.equal(geo.coordinates.length, 2);
    // Primera isla debe conservar el hueco interior (2 anillos)
    const ringCounts = geo.coordinates.map((p) => p.length).sort((a, b) => b - a);
    assert.deepEqual(ringCounts, [2, 1]);
  });

  it('reproyecta coordenadas proyectadas conocidas (EPSG:3857) sin etiquetarlas falsamente como EPSG:4326', () => {
    const webMercatorFeature: Feature = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-10820000, 2170000],
            [-10810000, 2170000],
            [-10810000, 2180000],
            [-10820000, 2180000],
            [-10820000, 2170000],
          ],
        ],
      },
      properties: { id: 1 },
    };

    const res = inspectAndNormalizeSpatialReference({
      features: [webMercatorFeature],
      responseSpatialReference: { wkid: 3857 },
    });

    assert.equal(res.clientReprojected, true);
    assert.ok(res.returnedSpatialReference.includes('3857'));
    const pt =
      res.features[0].geometry.type === 'Polygon'
        ? res.features[0].geometry.coordinates[0][0]
        : [0, 0];
    assert.ok(pt[0] < -97 && pt[0] > -98, `Longitud reproyectada esperada ~ -97.2, obtenida ${pt[0]}`);
    assert.ok(pt[1] > 19 && pt[1] < 20, `Latitud reproyectada esperada ~ 19.1, obtenida ${pt[1]}`);
  });

  it('rechaza coordenadas proyectadas en un CRS no identificado', () => {
    const unknownProjected: Feature = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [500000, 2100000],
            [501000, 2100000],
            [501000, 2101000],
            [500000, 2101000],
            [500000, 2100000],
          ],
        ],
      },
      properties: {},
    };

    assert.throws(
      () =>
        inspectAndNormalizeSpatialReference({
          features: [unknownProjected],
          responseSpatialReference: { wkid: 999999 },
        }),
      (err: unknown) =>
        err instanceof InegiArcGisRestError &&
        err.category === 'unsupported-format'
    );
  });
});

describe('Adaptadores independientes por serie (Series I–V) sin inventar atributos', () => {
  it('Serie I conserva nombres originales, vegetación secundaria (S1VEG_SEC) y código S/C sin inventarlo', () => {
    const adapted = adaptInegiFeatureAttributes({
      adapterKey: 's1-infoteca',
      seriesId: 'I',
      metadataReferenceYear: '1976',
      props: {
        S1ENTIDAD: 'BOSQUE',
        S1TIPO: 'PINO',
        S1VEG_SEC: 'ARBUSTIVA',
      },
    });

    assert.equal(adapted.originalCode, 'S/C');
    assert.equal(adapted.condition, 'Secundaria');
    assert.equal(adapted.successionPhase, 'Arbustiva (VSs)');
    assert.ok(adapted.originalName.toLowerCase().includes('bosque de pino'));
    assert.equal(adapted.referenceYear, '1976');
  });

  it('Serie II identifica polígonos placeholder agrícolas en Capa 6 y adapta Agroecosistemas en Capa 9', () => {
    const placeholder = adaptInegiFeatureAttributes({
      adapterKey: 's2-infoteca-veg',
      seriesId: 'II',
      metadataReferenceYear: '1993',
      props: {
        TIP_INFO: 'AREA AGRICOLA, PECUARIA Y FORESTAL',
        TIP_VEG: 'NO APLICABLE',
        DESVEG: 'NO APLICABLE',
        FASE_VS: 'NO APLICABLE',
        OTROS: 'NO APLICABLE',
      },
    });
    assert.equal(placeholder.isAgroPlaceholder, true);

    const agro = adaptInegiFeatureAttributes({
      adapterKey: 's2-infoteca-agro',
      seriesId: 'II',
      metadataReferenceYear: '1993',
      props: { TIPO: 'TEMPORAL' },
    });
    assert.equal(agro.originalName, 'Agricultura de temporal');
    assert.equal(agro.condition, 'Uso antrópico');

    const skip = adaptInegiFeatureAttributes({
      adapterKey: 's2-infoteca-agro',
      seriesId: 'II',
      props: { TIPO: 'NO APLICABLE' },
    });
    assert.equal(skip.skipFeature, true);
  });

  it('Serie IV y V conservan CLAVEFOT y filtran registros NO APLICABLE en Agroecosistemas', () => {
    const vegS4 = adaptInegiFeatureAttributes({
      adapterKey: 's4-infoteca-veg',
      seriesId: 'IV',
      metadataReferenceYear: '2007',
      props: {
        TIP_VEG: 'BOSQUE DE OYAMEL',
        DESVEG: 'SECUNDARIA',
        FASE_VS: 'ARBOREA',
        CLAVEFOT: 'VSA/BA',
      },
    });
    assert.equal(vegS4.originalCode, 'VSA/BA');
    assert.equal(vegS4.condition, 'Secundaria');
    assert.equal(vegS4.successionPhase, 'Arbórea (VSa)');

    const agroSkip = adaptInegiFeatureAttributes({
      adapterKey: 's5-infoteca-agro',
      seriesId: 'V',
      props: { AGECOSIS: 'NO APLICABLE', TIPAGES: 'NO APLICABLE' },
    });
    assert.equal(agroSkip.skipFeature, true);
  });
});

describe('Integración sin doble conteo de Vegetación + Agroecosistemas', () => {
  const makeFeat = (
    id: string,
    name: string,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    areaHa: number
  ): InegiVectorFeature => ({
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minX, minY],
          [maxX, minY],
          [maxX, maxY],
          [minX, maxY],
          [minX, minY],
        ],
      ],
    },
    properties: {
      __id: id,
      originalName: name,
      originalCode: 'S/C',
      condition: 'Primaria',
      successionPhase: 'No aplica',
      seriesId: 'II',
      referenceYear: '1993',
      sourceLabel: 'Test',
      areaHectares: areaHa,
      areaSqKm: areaHa / 100,
      rawAttributes: {},
    },
  });

  it('reemplaza placeholders agrícolas y elimina superposición con vegetación natural', () => {
    // Vegetación natural ocupa [0,0]..[0.1,0.1]; placeholder ocupa [0.1,0]..[0.2,0.1]
    // Agroecosistema cubre [0.05,0]..[0.2,0.1] (se superpone mitad con bosque!)
    const vegForest = makeFeat('v1', 'Bosque de pino', -97.2, 19.0, -97.1, 19.1, 11700);
    const vegPlaceholder = makeFeat(
      'v2',
      'Uso agrícola-pecuario-forestal (sin desglose)',
      -97.1,
      19.0,
      -97.0,
      19.1,
      11700
    );
    const agroOverlap = makeFeat(
      'a1',
      'Agricultura de temporal',
      -97.15,
      19.0,
      -97.0,
      19.1,
      17550
    );

    const res = integrateVegetationAndAgroLayers({
      vegFeatures: [vegForest, vegPlaceholder],
      vegPlaceholderIds: new Set(['v2']),
      agroFeatures: [agroOverlap],
      mode: 'replace-placeholders',
      agroLayerLabel: 'Agroecosistemas Serie II (Capa 9)',
    });

    assert.equal(res.agroAddedCount, 1);
    assert.equal(res.placeholdersRetainedCount, 0);
    assert.ok(
      res.overlapAreaResolvedHa > 5000,
      `Se esperaba remover ~5850 ha de superposición, resuelto: ${res.overlapAreaResolvedHa}`
    );
    const totalHa = res.features.reduce((s, f) => s + f.properties.areaHectares, 0);
    // Total no debe exceder el dominio combinado (~23,400 ha)
    assert.ok(
      totalHa < 24000,
      `La integración sin doble conteo debe mantener total ~23,400 ha (obtenido: ${totalHa})`
    );
  });

  it('clasifica correctamente las 7 categorías diagnósticas de error', () => {
    const categories: InegiRestErrorCategory[] = [
      'service-unavailable',
      'cors-restriction',
      'query-error',
      'unsupported-format',
      'incomplete-retrieval',
      'no-polygons',
      'source-not-configured',
    ];
    const labels = new Set(categories.map((c) => getRestErrorCategoryLabel(c)));
    assert.equal(labels.size, 7);
  });
});
