import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import * as turf from '@turf/turf';
import { serialize as serializeFlatGeobuf } from 'flatgeobuf/geojson';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import JSZip from 'jszip';

// Ensure browser-style `self` global exists in Node.js for shpjs
if (typeof (globalThis as Record<string, unknown>).self === 'undefined') {
  (globalThis as Record<string, unknown>).self = globalThis;
}

import {
  DEFAULT_HOMOLOGATION_RULES,
  MEXICAN_ENTITIES,
} from '../src/config/inegiCatalog';
import { generateAoiScientificPdfReport } from '../src/services/aoiReportPdf';
import { buildInegiAoiReportSnapshot } from '../src/services/aoiReportSnapshot';
import {
  clearExternalVectorCache,
  getExternalCacheStats,
} from '../src/services/inegiExternalCache';
import {
  detectFormatFromMagicBytes,
  inferFormatFromUrl,
  inferSeriesHintFromText,
  probeExternalVectorUrl,
  validateExternalVectorUrl,
} from '../src/services/inegiExternalProbe';
import {
  computeInegiStatistics,
  fetchExternalInegiVector,
  fetchMultiEntityExternalInegiVectors,
  parseExternalCatalogPayload,
} from '../src/services/inegiVegetation';
import { DEFAULT_AOI_REPORT_CONFIG } from '../src/types/aoiReport';
import type { StudyAreaState } from '../src/types/geospatial';
import { computeStudyAreaMetrics } from '../src/utils/geometry';

// Official Pico de Orizaba–Cofre de Perote preset bbox used in GeoCOVER
const PICO_AOI_BBOX: [number, number, number, number] = [
  -97.35, 18.95, -97.02, 19.55,
];

function makeRect(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  properties: Record<string, string | number> = {}
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties,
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
  feature: Feature<Polygon>
): StudyAreaState {
  return {
    name,
    source: 'draw-polygon',
    sourceAttribution: 'Prueba automatizada GeoCOVER',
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
    updatedAt: '2026-12-17T12:00:00.000Z',
  };
}

/**
 * Serializes a GeoJSON FeatureCollection into a genuine FlatGeobuf (.fgb) binary
 * WITH a packed R-Tree spatial index (indexNodeSize = 16, identical to GDAL/OGR output),
 * enabling real HTTP Range (206 Partial Content) spatial BBOX queries.
 */
function serializeIndexedFlatGeobuf(
  fc: FeatureCollection,
  crsCode = 4326,
  nodeSize = 16
): Buffer {
  const unindexed = Buffer.from(serializeFlatGeobuf(fc, crsCode));
  const magic = unindexed.subarray(0, 8);
  const headerLen = unindexed.readUInt32LE(8);
  const headerBlock = Buffer.from(unindexed.subarray(8, 12 + headerLen));
  const featuresBlock = unindexed.subarray(12 + headerLen);

  // Patch Header.indexNodeSize (vtable slot offset 22) from 0 -> nodeSize
  const rootPos = 4 + headerBlock.readInt32LE(4);
  const vtablePos = rootPos - headerBlock.readInt32LE(rootPos);
  const indexNodeFieldOff = headerBlock.readUInt16LE(vtablePos + 22);
  if (indexNodeFieldOff > 0) {
    headerBlock.writeUInt16LE(nodeSize, rootPos + indexNodeFieldOff);
  }

  // Record exact byte offset of each size-prefixed feature inside featuresBlock
  const featureOffsets: number[] = [];
  let cursor = 0;
  while (cursor + 4 <= featuresBlock.byteLength) {
    featureOffsets.push(cursor);
    const featLen = featuresBlock.readUInt32LE(cursor);
    cursor += 4 + featLen;
  }

  const numItems = fc.features.length;
  assert.equal(featureOffsets.length, numItems);

  // Compute packed R-Tree level bounds (matches flatgeobuf/lib/mjs/packedrtree.js)
  let n = numItems;
  let totalNodes = n;
  const levelSizes: number[] = [n];
  do {
    n = Math.ceil(n / nodeSize);
    totalNodes += n;
    levelSizes.push(n);
  } while (n !== 1);

  const levelBounds: Array<[number, number]> = [];
  let remaining = totalNodes;
  for (const sz of levelSizes) {
    levelBounds.push([remaining - sz, remaining]);
    remaining -= sz;
  }

  const NODE_BYTES = 40;
  const treeBuf = Buffer.alloc(totalNodes * NODE_BYTES);

  // Fill leaf level (level 0)
  const [leafStart] = levelBounds[0];
  for (let i = 0; i < numItems; i++) {
    const [minX, minY, maxX, maxY] = turf.bbox(fc.features[i]);
    const pos = (leafStart + i) * NODE_BYTES;
    treeBuf.writeDoubleLE(minX, pos + 0);
    treeBuf.writeDoubleLE(minY, pos + 8);
    treeBuf.writeDoubleLE(maxX, pos + 16);
    treeBuf.writeDoubleLE(maxY, pos + 24);
    treeBuf.writeBigUInt64LE(BigInt(featureOffsets[i]), pos + 32);
  }

  // Fill upper internal levels bottom-up
  for (let lvl = 1; lvl < levelBounds.length; lvl++) {
    const [childStart, childEnd] = levelBounds[lvl - 1];
    const [parentStart, parentEnd] = levelBounds[lvl];
    for (let p = parentStart; p < parentEnd; p++) {
      const localIdx = p - parentStart;
      const cFrom = childStart + localIdx * nodeSize;
      const cTo = Math.min(cFrom + nodeSize, childEnd);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let c = cFrom; c < cTo; c++) {
        const cPos = c * NODE_BYTES;
        minX = Math.min(minX, treeBuf.readDoubleLE(cPos + 0));
        minY = Math.min(minY, treeBuf.readDoubleLE(cPos + 8));
        maxX = Math.max(maxX, treeBuf.readDoubleLE(cPos + 16));
        maxY = Math.max(maxY, treeBuf.readDoubleLE(cPos + 24));
      }
      const pPos = p * NODE_BYTES;
      treeBuf.writeDoubleLE(minX, pPos + 0);
      treeBuf.writeDoubleLE(minY, pPos + 8);
      treeBuf.writeDoubleLE(maxX, pPos + 16);
      treeBuf.writeDoubleLE(maxY, pPos + 24);
      treeBuf.writeBigUInt64LE(BigInt(cFrom), pPos + 32);
    }
  }

  return Buffer.concat([magic, headerBlock, treeBuf, featuresBlock]);
}

/**
 * Generates a minimal, spec-compliant ESRI Shapefile (.shp + .shx + .dbf + .prj)
 * packed as a ZIP ArrayBuffer containing one WGS84 polygon with INEGI attributes.
 */
async function buildMinimalInegiShapefileZip(params: {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
  cveUnion: string;
  descripcio: string;
}): Promise<Uint8Array> {
  const { minLng, minLat, maxLng, maxLat, cveUnion, descripcio } = params;
  // Clockwise outer ring (ESRI Shapefile convention)
  const pts: Array<[number, number]> = [
    [minLng, minLat],
    [minLng, maxLat],
    [maxLng, maxLat],
    [maxLng, minLat],
    [minLng, minLat],
  ];

  // Polygon content: shapeType(4) + bbox(32) + numParts(4) + numPoints(4) + parts[1](4) + points[5](80) = 128 bytes
  const contentLenBytes = 4 + 32 + 4 + 4 + 4 + pts.length * 16;
  const shpLenBytes = 100 + 8 + contentLenBytes;
  const shpBuf = Buffer.alloc(shpLenBytes);

  // SHP Main File Header (100 bytes)
  shpBuf.writeInt32BE(9994, 0);
  shpBuf.writeInt32BE(shpLenBytes / 2, 24);
  shpBuf.writeInt32LE(1000, 28);
  shpBuf.writeInt32LE(5, 32); // Shape Type 5 = Polygon
  shpBuf.writeDoubleLE(minLng, 36);
  shpBuf.writeDoubleLE(minLat, 44);
  shpBuf.writeDoubleLE(maxLng, 52);
  shpBuf.writeDoubleLE(maxLat, 60);

  // Record 1 Header
  shpBuf.writeInt32BE(1, 100);
  shpBuf.writeInt32BE(contentLenBytes / 2, 104);

  // Record 1 Body
  let off = 108;
  shpBuf.writeInt32LE(5, off);
  off += 4;
  shpBuf.writeDoubleLE(minLng, off);
  off += 8;
  shpBuf.writeDoubleLE(minLat, off);
  off += 8;
  shpBuf.writeDoubleLE(maxLng, off);
  off += 8;
  shpBuf.writeDoubleLE(maxLat, off);
  off += 8;
  shpBuf.writeInt32LE(1, off); // numParts
  off += 4;
  shpBuf.writeInt32LE(pts.length, off); // numPoints
  off += 4;
  shpBuf.writeInt32LE(0, off); // part 0 start
  off += 4;
  for (const [x, y] of pts) {
    shpBuf.writeDoubleLE(x, off);
    off += 8;
    shpBuf.writeDoubleLE(y, off);
    off += 8;
  }

  // SHX Index File (100 header + 8 bytes record)
  const shxBuf = Buffer.alloc(108);
  shpBuf.copy(shxBuf, 0, 0, 100);
  shxBuf.writeInt32BE(108 / 2, 24);
  shxBuf.writeInt32BE(50, 100); // offset in 16-bit words (100 bytes = 50 words)
  shxBuf.writeInt32BE(contentLenBytes / 2, 104);

  // DBF File (dBASE III with 2 string fields: CVE_UNION[12], DESCRIPCIO[48])
  const headerSize = 32 + 32 * 2 + 1; // 97 bytes
  const recordSize = 1 + 12 + 48; // 61 bytes
  const dbfBuf = Buffer.alloc(headerSize + recordSize + 1);
  dbfBuf.writeUInt8(0x03, 0); // dBASE III
  dbfBuf.writeUInt8(126, 1); // year
  dbfBuf.writeUInt8(12, 2);
  dbfBuf.writeUInt8(17, 3);
  dbfBuf.writeUInt32LE(1, 4); // 1 record
  dbfBuf.writeUInt16LE(headerSize, 8);
  dbfBuf.writeUInt16LE(recordSize, 10);

  // Field 1: CVE_UNION
  dbfBuf.write('CVE_UNION', 32, 'ascii');
  dbfBuf.write('C', 43, 'ascii');
  dbfBuf.writeUInt8(12, 48);

  // Field 2: DESCRIPCIO
  dbfBuf.write('DESCRIPCIO', 64, 'ascii');
  dbfBuf.write('C', 75, 'ascii');
  dbfBuf.writeUInt8(48, 80);

  // Header terminator
  dbfBuf.writeUInt8(0x0d, 96);

  // Record 1
  dbfBuf.writeUInt8(0x20, headerSize); // active record
  dbfBuf.write(cveUnion.padEnd(12, ' ').slice(0, 12), headerSize + 1, 'ascii');
  dbfBuf.write(
    descripcio.padEnd(48, ' ').slice(0, 48),
    headerSize + 13,
    'ascii'
  );
  // EOF marker
  dbfBuf.writeUInt8(0x1a, headerSize + recordSize);

  const prjText =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

  const zip = new JSZip();
  zip.file('usv250s7_muestra.shp', shpBuf);
  zip.file('usv250s7_muestra.shx', shxBuf);
  zip.file('usv250s7_muestra.dbf', dbfBuf);
  zip.file('usv250s7_muestra.prj', prjText);
  return zip.generateAsync({ type: 'uint8array' });
}

interface MockAsset {
  bytes: Buffer;
  contentType: string;
  etag: string;
  lastModified: string;
  supportRange?: boolean;
}

interface RecordedRequest {
  method: string;
  url: string;
  range: string | null;
  status: number;
  bytesSent: number;
}

async function startRangeTestServer(assets: Record<string, MockAsset>): Promise<{
  baseUrl: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}> {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];
    const method = (req.method ?? 'GET').toUpperCase();

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Accept-Ranges, Content-Range, Content-Length, ETag, Last-Modified'
    );

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const asset = assets[reqPath];
    if (!asset) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      requests.push({
        method,
        url: reqPath,
        range: null,
        status: 404,
        bytesSent: 9,
      });
      return;
    }

    const total = asset.bytes.byteLength;
    const supportRange = asset.supportRange !== false;
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('ETag', asset.etag);
    res.setHeader('Last-Modified', asset.lastModified);
    if (supportRange) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    if (method === 'HEAD') {
      res.setHeader('Content-Length', String(total));
      res.writeHead(200);
      res.end();
      requests.push({
        method,
        url: reqPath,
        range: null,
        status: 200,
        bytesSent: 0,
      });
      return;
    }

    const rangeHeader =
      typeof req.headers.range === 'string' ? req.headers.range : null;
    if (supportRange && rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start >= 0 && start <= end && start < total) {
          const slice = asset.bytes.subarray(start, end + 1);
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(slice.byteLength),
          });
          res.end(slice);
          requests.push({
            method,
            url: reqPath,
            range: rangeHeader,
            status: 206,
            bytesSent: slice.byteLength,
          });
          return;
        }
      }
    }

    res.writeHead(200, { 'Content-Length': String(total) });
    res.end(asset.bytes);
    requests.push({
      method,
      url: reqPath,
      range: rangeHeader,
      status: 200,
      bytesSent: total,
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

test('Centralized catalog template & URL validation enforce HTTPS and zero fake URLs', () => {
  const catalogPath = path.resolve(
    process.cwd(),
    'public/config/inegi-external-catalog.json'
  );
  const rawJson = JSON.parse(readFileSync(catalogPath, 'utf-8')) as unknown;
  const entries = parseExternalCatalogPayload(rawJson, { allowEmpty: true });
  assert.equal(
    entries.length,
    0,
    'Default centralized catalog must contain 0 fictitious operational URLs'
  );

  // URL validator rules
  assert.equal(validateExternalVectorUrl('').valid, false);
  assert.equal(
    validateExternalVectorUrl('http://public-server.org/usv_s7.fgb').valid,
    false
  );
  assert.equal(
    validateExternalVectorUrl('https://datos.ejemplo.gob.mx/serie_vii_21.fgb')
      .valid,
    true
  );
  assert.equal(
    validateExternalVectorUrl('http://127.0.0.1:8080/test.fgb').valid,
    true
  );

  // Format & series inference
  assert.equal(
    inferFormatFromUrl('https://host.org/inegi/usv_serie_vii_puebla.fgb'),
    'fgb'
  );
  assert.equal(
    inferFormatFromUrl('https://host.org/inegi/usv_s6_veracruz.geojson'),
    'geojson'
  );
  assert.equal(
    inferFormatFromUrl('https://host.org/inegi/usv_s5_oaxaca.zip'),
    'zip'
  );
  assert.equal(inferSeriesHintFromText('usuev250svii_puebla.fgb'), 'VII');
  assert.equal(inferSeriesHintFromText('inegi_serie_vi_veracruz.fgb'), 'VI');
  assert.equal(inferSeriesHintFromText('inegi_serie_iii_21.zip'), 'III');

  // Magic byte detection
  assert.equal(
    detectFormatFromMagicBytes(
      new Uint8Array([0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62, 0x00])
    ),
    'fgb'
  );
  assert.equal(
    detectFormatFromMagicBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])),
    'zip'
  );
  assert.equal(
    detectFormatFromMagicBytes(
      new TextEncoder().encode('<!DOCTYPE html><html><body>404</body></html>')
    ),
    'html'
  );
  assert.equal(
    detectFormatFromMagicBytes(
      new TextEncoder().encode('{"type":"FeatureCollection","features":[]}')
    ),
    'geojson'
  );
});

test('Real FlatGeobuf (.fgb) probe + HTTP Range partial spatial query retrieves only AOI polygons', async () => {
  await clearExternalVectorCache();

  // Build real FeatureCollection: 2 polygons inside Pico de Orizaba + 50 far-away polygons across Sonora/Chihuahua/Yucatán
  const features: Feature<Polygon>[] = [
    makeRect(-97.32, 19.05, -97.18, 19.32, {
      CVE_UNION: 'BP',
      DESCRIPCIO: 'BOSQUE DE PINO',
    }),
    makeRect(-97.18, 19.05, -97.05, 19.32, {
      CVE_UNION: 'BA',
      DESCRIPCIO: 'BOSQUE DE OYAMEL',
    }),
  ];

  // Add 120 distant polygons with verbose metadata so total file is large and clearly outside AOI
  for (let i = 0; i < 120; i++) {
    const lon = -112.5 + (i % 15) * 0.4;
    const lat = 25.5 + Math.floor(i / 15) * 0.4;
    features.push(
      makeRect(lon, lat, lon + 0.3, lat + 0.3, {
        CVE_UNION: 'MD',
        DESCRIPCIO: `MATORRAL DESERTICO MICROFILO SECTOR NORTE ${i} — POLIGONO LEJANO FUERA DE AOI`,
      })
    );
  }

  const fc: FeatureCollection = { type: 'FeatureCollection', features };
  const fgbBytes = serializeIndexedFlatGeobuf(fc, 4326, 16);
  const unindexedFgbBytes = Buffer.from(serializeFlatGeobuf(fc, 4326));

  const server = await startRangeTestServer({
    '/inegi/usv_serie_vii_nacional.fgb': {
      bytes: fgbBytes,
      contentType: 'application/octet-stream',
      etag: '"fgb-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
      supportRange: true,
    },
    '/inegi/usv_serie_vii_sin_indice.fgb': {
      bytes: unindexedFgbBytes,
      contentType: 'application/octet-stream',
      etag: '"fgb-noindex-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
      supportRange: true,
    },
  });

  try {
    const fgbUrl = `${server.baseUrl}/inegi/usv_serie_vii_nacional.fgb`;

    // 1. Run 8-point connectivity probe
    const probe = await probeExternalVectorUrl({
      url: fgbUrl,
      expectedFormat: 'fgb',
      selectedSeriesId: 'VII',
    });

    assert.equal(probe.ok, true);
    assert.equal(probe.httpStatus, 206);
    assert.equal(probe.corsCompatible, true);
    assert.equal(probe.rangeSupported, true);
    assert.equal(probe.detectedFormat, 'fgb');
    assert.equal(probe.spatialIndexAvailable, true);
    assert.ok(probe.crsDetected && probe.crsDetected.includes('4326'));
    assert.equal(probe.seriesMatch, 'match');
    assert.equal(probe.featuresCountHint, 122);
    assert.equal(probe.checks.length, 8);

    // Clear recorded requests before testing actual spatial Range load
    server.requests.length = 0;

    // 2. Fetch via HTTP Range spatial BBOX query on Pico de Orizaba–Cofre de Perote
    const aoiPoly = makeRect(...PICO_AOI_BBOX);
    const dataset = await fetchExternalInegiVector({
      url: fgbUrl,
      format: 'fgb',
      seriesId: 'VII',
      scopeLabel: 'Muestra FlatGeobuf Serie VII',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });

    const getReqs = server.requests.filter((r) => r.method === 'GET');
    assert.ok(
      getReqs.some((r) => r.status === 206 && Boolean(r.range)),
      'FlatGeobuf must issue real HTTP Range (206 Partial Content) requests'
    );

    const totalGetBytes = getReqs.reduce((s, r) => s + r.bytesSent, 0);
    assert.ok(
      totalGetBytes < fgbBytes.byteLength,
      `Partial HTTP Range read (${totalGetBytes} B) must transfer strictly fewer bytes than full file (${fgbBytes.byteLength} B)`
    );

    assert.equal(dataset.accessMethod, 'external-fgb');
    assert.equal(dataset.features.length, 2);
    assert.equal(dataset.totalSourceFeatures, 2);
    assert.equal(dataset.externalMeta?.usedRangeQuery, true);
    assert.equal(dataset.externalMeta?.spatialIndexDetected, true);
    assert.equal(dataset.externalMeta?.fromCache, false);
    assert.ok(
      dataset.features.every((f) => f.properties.areaHectares > 10_000),
      'Clipped polygons must preserve real WGS84 geodesic areas'
    );

    // 3. Also verify non-indexed .fgb probe warning + graceful streaming fallback
    const noIdxUrl = `${server.baseUrl}/inegi/usv_serie_vii_sin_indice.fgb`;
    const noIdxProbe = await probeExternalVectorUrl({
      url: noIdxUrl,
      expectedFormat: 'fgb',
      selectedSeriesId: 'VII',
    });
    assert.equal(noIdxProbe.ok, true);
    assert.equal(noIdxProbe.spatialIndexAvailable, false);
    assert.equal(
      noIdxProbe.checks.find((c) => c.id === 'spatial-index')?.status,
      'warn'
    );

    const noIdxDataset = await fetchExternalInegiVector({
      url: noIdxUrl,
      format: 'fgb',
      seriesId: 'VII',
      scopeLabel: 'Muestra FlatGeobuf sin índice',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(noIdxDataset.features.length, 2);
    assert.equal(noIdxDataset.externalMeta?.usedRangeQuery, false);
    assert.equal(noIdxDataset.externalMeta?.spatialIndexDetected, false);
  } finally {
    await server.close();
  }
});

test('Multi-entity Puebla (21) + Veracruz (30) merges without border double counting and generates AOI PDF report', async () => {
  await clearExternalVectorCache();

  // 1. Confirm multi-entity detection on Pico de Orizaba–Cofre de Perote
  const intersecting = MEXICAN_ENTITIES.filter(
    (e) =>
      e.bbox[0] <= PICO_AOI_BBOX[2] &&
      e.bbox[2] >= PICO_AOI_BBOX[0] &&
      e.bbox[1] <= PICO_AOI_BBOX[3] &&
      e.bbox[3] >= PICO_AOI_BBOX[1]
  );
  const claves = intersecting.map((e) => e.clave).sort();
  assert.deepEqual(claves, ['21', '30']);

  // 2. Construct Puebla (21) and Veracruz (30) FGB layers with an intentional overlapping border polygon!
  const sharedBorderPoly = makeRect(-97.20, 19.10, -97.14, 19.35, {
    CVE_UNION: 'BA',
    DESCRIPCIO: 'BOSQUE DE OYAMEL',
  });

  const pueblaFc: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      makeRect(-97.35, 19.00, -97.20, 19.45, {
        CVE_UNION: 'BP',
        DESCRIPCIO: 'BOSQUE DE PINO',
      }),
      sharedBorderPoly,
    ],
  };

  const veracruzFc: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      sharedBorderPoly, // exact duplicate across entity border
      makeRect(-97.17, 19.10, -97.02, 19.45, {
        CVE_UNION: 'BM',
        DESCRIPCIO: 'BOSQUE MESOFILO DE MONTANA',
      }), // partially overlaps sharedBorderPoly from -97.17 to -97.14!
    ],
  };

  const pueblaFgb = serializeIndexedFlatGeobuf(pueblaFc, 4326, 16);
  const veracruzFgb = serializeIndexedFlatGeobuf(veracruzFc, 4326, 16);

  const server = await startRangeTestServer({
    '/catalog/s7_21_puebla.fgb': {
      bytes: pueblaFgb,
      contentType: 'application/octet-stream',
      etag: '"puebla-s7-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
    '/catalog/s7_30_veracruz.fgb': {
      bytes: veracruzFgb,
      contentType: 'application/octet-stream',
      etag: '"veracruz-s7-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
  });

  try {
    // 3. Parse centralized JSON catalog payload with full metadata fields
    const catalogEntries = parseExternalCatalogPayload({
      version: '1.0',
      layers: [
        {
          seriesId: 'VII',
          entityName: 'Puebla',
          entityClave: '21',
          url: `${server.baseUrl}/catalog/s7_21_puebla.fgb`,
          format: 'fgb',
          crs: 'EPSG:4326',
          referenceDate: '2018-2021',
          originalSource: 'INEGI USyV Serie VII 1:250 000 (Entidad Puebla)',
          scale: '1:250 000',
          usageTerms: 'Libre uso citando fuente INEGI',
        },
        {
          seriesId: 'VII',
          entityName: 'Veracruz de Ignacio de la Llave',
          entityClave: '30',
          url: `${server.baseUrl}/catalog/s7_30_veracruz.fgb`,
          format: 'fgb',
          crs: 'EPSG:4326',
          referenceDate: '2018-2021',
          originalSource: 'INEGI USyV Serie VII 1:250 000 (Entidad Veracruz)',
          scale: '1:250 000',
          usageTerms: 'Libre uso citando fuente INEGI',
        },
      ],
    });
    assert.equal(catalogEntries.length, 2);

    const aoiPoly = makeRect(...PICO_AOI_BBOX);
    const studyArea = makeStudyArea('Pico de Orizaba–Cofre de Perote', aoiPoly);

    // 4. Load & merge both entities automatically
    const mergedDataset = await fetchMultiEntityExternalInegiVectors({
      entries: catalogEntries,
      seriesId: 'VII',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: studyArea.name,
    });

    assert.deepEqual(mergedDataset.externalMeta?.entityClaves, ['21', '30']);
    assert.ok(
      (mergedDataset.externalMeta?.duplicatesRemoved ?? 0) >= 1,
      'Exact duplicate border polygon must be discarded'
    );
    assert.ok(
      (mergedDataset.externalMeta?.overlapAreaResolvedHa ?? 0) > 1_000,
      'Overlapping border area between Puebla and Veracruz must be resolved without double counting'
    );

    const aoiMetrics = studyArea.metrics;
    assert.ok(aoiMetrics, 'Study area metrics must be computed');

    // Compute stats and verify zero double counting against AOI area
    const stats = computeInegiStatistics({
      dataset: mergedDataset,
      mode: 'original',
      homologationRules: DEFAULT_HOMOLOGATION_RULES,
      studyAreaTotalHectares: aoiMetrics.areaHectares,
    });

    assert.ok(
      stats.totalAreaHectares <= aoiMetrics.areaHectares * 1.001,
      `Merged surface (${stats.totalAreaHectares.toFixed(2)} ha) must never exceed AOI (${aoiMetrics.areaHectares.toFixed(2)} ha)`
    );
    assert.equal(stats.categories.length, 3);

    // 5. Verify full AOI PDF Scientific Report integration
    const snapshot = buildInegiAoiReportSnapshot({
      studyArea,
      dataset: mergedDataset,
      features: mergedDataset.features,
      categoryViewMode: 'original',
      homologationRules: DEFAULT_HOMOLOGATION_RULES,
    });

    assert.ok(snapshot, 'AOI report snapshot must be created');
    assert.ok(
      snapshot.methodology.geometryRetrievalMethod.includes('Multientidad') ||
        snapshot.methodology.geometryRetrievalMethod.includes('Puebla'),
      'PDF report snapshot must document multi-entity external provenance'
    );
    assert.ok(
      snapshot.intersectedEntities.some((n) => n.includes('Puebla')) &&
        snapshot.intersectedEntities.some((n) => n.includes('Veracruz')),
      'PDF report snapshot must record Puebla and Veracruz entities'
    );

    const pdfResult = await generateAoiScientificPdfReport({
      snapshot,
      config: {
        ...DEFAULT_AOI_REPORT_CONFIG,
        title: 'Informe Multientidad Puebla + Veracruz (FlatGeobuf)',
        studyAreaName: studyArea.name,
        author: 'Equipo Técnico GeoCOVER',
        institution: 'Laboratorio de Análisis Geoespacial',
        includeLocatorMap: false,
      },
    });

    assert.ok(pdfResult.pdfBlob.size > 4000);
    assert.ok(pdfResult.pageCount >= 4);
  } finally {
    await server.close();
  }
});

test('Local cache reuses previously downloaded vectors and invalidates automatically when ETag changes', async () => {
  await clearExternalVectorCache();

  const fc: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      makeRect(-97.30, 19.05, -97.10, 19.30, {
        CVE_UNION: 'BPQ',
        DESCRIPCIO: 'BOSQUE DE PINO-ENCINO',
      }),
    ],
  };

  const assets: Record<string, MockAsset> = {
    '/cache/s7_puebla.fgb': {
      bytes: serializeIndexedFlatGeobuf(fc, 4326, 16),
      contentType: 'application/octet-stream',
      etag: '"etag-version-1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
  };

  const server = await startRangeTestServer(assets);

  try {
    const url = `${server.baseUrl}/cache/s7_puebla.fgb`;
    const aoiPoly = makeRect(...PICO_AOI_BBOX);

    // 1st call: network fetch
    const first = await fetchExternalInegiVector({
      url,
      format: 'fgb',
      seriesId: 'VII',
      scopeLabel: 'Puebla',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(first.externalMeta?.fromCache, false);
    const getCountAfterFirst = server.requests.filter(
      (r) => r.method === 'GET'
    ).length;
    assert.ok(getCountAfterFirst >= 1);

    const statsAfterFirst = await getExternalCacheStats();
    assert.ok(statsAfterFirst.entryCount >= 1);

    // 2nd call: same ETag -> must hit cache with ZERO new GET requests
    const second = await fetchExternalInegiVector({
      url,
      format: 'fgb',
      seriesId: 'VII',
      scopeLabel: 'Puebla',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(second.externalMeta?.fromCache, true);
    const getCountAfterSecond = server.requests.filter(
      (r) => r.method === 'GET'
    ).length;
    assert.equal(
      getCountAfterSecond,
      getCountAfterFirst,
      'Cache hit must avoid issuing any GET download request'
    );

    // 3rd call: server updates ETag -> must invalidate cache and fetch fresh data
    assets['/cache/s7_puebla.fgb'].etag = '"etag-version-2"';
    const third = await fetchExternalInegiVector({
      url,
      format: 'fgb',
      seriesId: 'VII',
      scopeLabel: 'Puebla',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(third.externalMeta?.fromCache, false);
    const getCountAfterThird = server.requests.filter(
      (r) => r.method === 'GET'
    ).length;
    assert.ok(
      getCountAfterThird > getCountAfterSecond,
      'Changed ETag must trigger fresh network retrieval'
    );
  } finally {
    await server.close();
  }
});

test('Remote GeoJSON (.geojson), compressed Shapefile (.zip), and HTML/404 error diagnostics work end-to-end', async () => {
  await clearExternalVectorCache();

  const geojsonPayload: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      makeRect(-97.30, 19.05, -97.12, 19.25, {
        CVE_UNION: 'BQ',
        DESCRIPCIO: 'BOSQUE DE ENCINO',
      }),
    ],
  };
  const geojsonBytes = Buffer.from(JSON.stringify(geojsonPayload), 'utf-8');

  const zipBytes = Buffer.from(
    await buildMinimalInegiShapefileZip({
      minLng: -97.28,
      minLat: 19.08,
      maxLng: -97.10,
      maxLat: 19.28,
      cveUnion: 'BP',
      descripcio: 'BOSQUE DE PINO',
    })
  );

  const htmlPageBytes = Buffer.from(
    '<!DOCTYPE html><html><head><title>Login</title></head><body>Portal</body></html>',
    'utf-8'
  );

  const server = await startRangeTestServer({
    '/files/usv_serie_vi_puebla.geojson': {
      bytes: geojsonBytes,
      contentType: 'application/geo+json',
      etag: '"geojson-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
    '/files/usv_serie_vii_veracruz.zip': {
      bytes: zipBytes,
      contentType: 'application/zip',
      etag: '"zip-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
    '/files/fake_portal.fgb': {
      bytes: htmlPageBytes,
      contentType: 'text/html; charset=utf-8',
      etag: '"html-v1"',
      lastModified: 'Thu, 17 Dec 2026 12:00:00 GMT',
    },
  });

  try {
    const aoiPoly = makeRect(...PICO_AOI_BBOX);

    // 1. GeoJSON probe + load
    const geojsonUrl = `${server.baseUrl}/files/usv_serie_vi_puebla.geojson`;
    const gjProbe = await probeExternalVectorUrl({
      url: geojsonUrl,
      expectedFormat: 'geojson',
      selectedSeriesId: 'VI',
    });
    assert.equal(gjProbe.ok, true);
    assert.equal(gjProbe.detectedFormat, 'geojson');
    assert.equal(gjProbe.seriesMatch, 'match');

    const gjDataset = await fetchExternalInegiVector({
      url: geojsonUrl,
      format: 'geojson',
      seriesId: 'VI',
      scopeLabel: 'Puebla GeoJSON',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(gjDataset.accessMethod, 'external-geojson');
    assert.equal(gjDataset.features.length, 1);
    assert.equal(gjDataset.features[0].properties.originalCode, 'BQ');

    // 2. Shapefile ZIP probe + load
    const zipUrl = `${server.baseUrl}/files/usv_serie_vii_veracruz.zip`;
    const zipProbe = await probeExternalVectorUrl({
      url: zipUrl,
      expectedFormat: 'zip',
      selectedSeriesId: 'VII',
    });
    assert.equal(zipProbe.ok, true);
    assert.equal(zipProbe.detectedFormat, 'zip');
    assert.equal(zipProbe.seriesMatch, 'match');

    const zipDataset = await fetchExternalInegiVector({
      url: zipUrl,
      format: 'zip',
      seriesId: 'VII',
      scopeLabel: 'Veracruz Shapefile ZIP',
      clipToStudyArea: true,
      studyAreaFeature: aoiPoly,
      studyAreaName: 'Pico de Orizaba–Cofre de Perote',
    });
    assert.equal(zipDataset.accessMethod, 'external-shapefile');
    assert.equal(zipDataset.features.length, 1);
    assert.equal(zipDataset.features[0].properties.originalCode, 'BP');
    assert.ok(zipDataset.features[0].properties.areaHectares > 10_000);

    // 3. HTML response disguised as .fgb must fail probe with specific HTML diagnostic
    const htmlProbe = await probeExternalVectorUrl({
      url: `${server.baseUrl}/files/fake_portal.fgb`,
      expectedFormat: 'fgb',
      selectedSeriesId: 'VII',
    });
    assert.equal(htmlProbe.ok, false);
    assert.equal(htmlProbe.detectedFormat, 'html');
    assert.equal(
      htmlProbe.checks.find((c) => c.id === 'format')?.status,
      'fail'
    );

    // 4. 404 Not Found must report exact HTTP 404 existence failure
    const missingProbe = await probeExternalVectorUrl({
      url: `${server.baseUrl}/files/no_existe.fgb`,
      expectedFormat: 'fgb',
      selectedSeriesId: 'VII',
    });
    assert.equal(missingProbe.ok, false);
    assert.equal(missingProbe.httpStatus, 404);
    assert.equal(
      missingProbe.checks.find((c) => c.id === 'existence')?.status,
      'fail'
    );
  } finally {
    await server.close();
  }
});
