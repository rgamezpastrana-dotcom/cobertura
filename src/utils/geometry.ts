import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import type {
  GeometryValidationResult,
  StudyAreaMetrics,
  StudyAreaState,
} from '../types/geospatial';

/**
 * Validates that every coordinate pair in a Polygon or MultiPolygon falls strictly
 * within valid WGS84 geographic bounds (lng in [-180, 180], lat in [-90, 90]).
 * Rejects projected coordinates (e.g. UTM meters) so they are never treated as degrees.
 */
export function checkWgs84CoordinateBounds(
  feature: Feature<Polygon | MultiPolygon>
): { ok: true } | { ok: false; reason: string } {
  const rings: Position[][] =
    feature.geometry.type === 'Polygon'
      ? feature.geometry.coordinates
      : feature.geometry.coordinates.flat();

  if (rings.length === 0) {
    return { ok: false, reason: 'La geometría no contiene anillos de coordenadas.' };
  }

  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) {
      return {
        ok: false,
        reason: 'Cada anillo poligonal debe tener al menos 4 coordenadas cerradas (3 vértices distintos).',
      };
    }

    for (const coord of ring) {
      if (!Array.isArray(coord) || coord.length < 2) {
        return { ok: false, reason: 'Se detectó una coordenada mal formada.' };
      }
      const [lng, lat] = coord;
      if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
        return { ok: false, reason: 'Se detectaron valores de coordenadas no numéricos o infinitos.' };
      }
      if (Math.abs(lng) > 180 || Math.abs(lat) > 90) {
        return {
          ok: false,
          reason: `Coordenadas fuera de rango geográfico WGS84 (${lng.toFixed(2)}, ${lat.toFixed(2)}). El archivo parece estar en un sistema proyectado (p. ej. UTM o Cónica Conforme de Lambert). Reproyéctelo a EPSG:4326 o impórtelo como Shapefile ZIP con su archivo .prj.`,
        };
      }
    }
  }

  return { ok: true };
}

/**
 * Ensures every ring is properly closed and follows RFC 7946 winding order,
 * then validates coordinates, positive geodetic area, and self-intersections.
 */
export function normalizeAndValidatePolygon(
  inputFeature: Feature<Polygon | MultiPolygon>,
  crsDetected = 'EPSG:4326 (WGS84)',
  wasReprojected = false
):
  | {
      feature: Feature<Polygon | MultiPolygon>;
      validation: GeometryValidationResult;
    }
  | { error: string } {
  // Deep clone and strip Z coordinates if NaN / ensure rings are closed
  const normalized = normalizeRings(inputFeature);

  const boundsCheck = checkWgs84CoordinateBounds(normalized);
  if (!boundsCheck.ok) {
    return { error: boundsCheck.reason };
  }

  let rewound: Feature<Polygon | MultiPolygon>;
  try {
    rewound = turf.rewind(normalized, { mutate: false }) as Feature<
      Polygon | MultiPolygon
    >;
  } catch {
    rewound = normalized;
  }

  let areaSqMeters = 0;
  try {
    areaSqMeters = turf.area(rewound);
  } catch {
    return { error: 'No fue posible calcular la superficie geodésica de la geometría.' };
  }

  if (!Number.isFinite(areaSqMeters) || areaSqMeters <= 0) {
    return {
      error: 'La geometría poligonal tiene superficie nula o vértices colineales.',
    };
  }

  let selfIntersectionCount = 0;
  const warnings: string[] = [];

  try {
    const kinks = turf.kinks(rewound);
    selfIntersectionCount = kinks.features.length;
    if (selfIntersectionCount > 0) {
      warnings.push(
        `Se detectaron ${selfIntersectionCount} autointersección(es) en el borde del polígono. Revise los vértices con la herramienta de edición.`
      );
    }
  } catch {
    // Non-fatal if kinks check encounters degenerate edge
  }

  if (areaSqMeters < 100) {
    warnings.push(
      'El área de estudio es muy pequeña (< 0.01 ha); verifique la escala espacial de los sensores que empleará posteriormente.'
    );
  }

  return {
    feature: rewound,
    validation: {
      isValid: selfIntersectionCount === 0,
      crsDetected,
      wasReprojected,
      selfIntersectionCount,
      warnings,
    },
  };
}

function closeRing(ring: Position[]): Position[] {
  const cleaned: Position[] = ring.map((c) => [Number(c[0]), Number(c[1])]);
  if (cleaned.length >= 3) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      cleaned.push([first[0], first[1]]);
    }
  }
  return cleaned;
}

function normalizeRings(
  feature: Feature<Polygon | MultiPolygon>
): Feature<Polygon | MultiPolygon> {
  if (feature.geometry.type === 'Polygon') {
    return {
      type: 'Feature',
      properties: { ...(feature.properties ?? {}) },
      geometry: {
        type: 'Polygon',
        coordinates: feature.geometry.coordinates.map(closeRing),
      },
    };
  }

  return {
    type: 'Feature',
    properties: { ...(feature.properties ?? {}) },
    geometry: {
      type: 'MultiPolygon',
      coordinates: feature.geometry.coordinates.map((poly) => poly.map(closeRing)),
    },
  };
}

/**
 * Computes true geodetic metrics on the WGS84 ellipsoid/sphere using Turf.js.
 * Never treats geographic degrees as metric units.
 */
export function computeStudyAreaMetrics(
  feature: Feature<Polygon | MultiPolygon>
): StudyAreaMetrics {
  const areaSqMeters = turf.area(feature);
  const areaSqKm = areaSqMeters / 1_000_000;
  const areaHectares = areaSqMeters / 10_000;

  const perimeterLine = turf.polygonToLine(feature);
  const perimeterKm = turf.length(perimeterLine, { units: 'kilometers' });

  const centroidFeature = turf.centroid(feature);
  const [centLng, centLat] = centroidFeature.geometry.coordinates;

  const bboxRaw = turf.bbox(feature);
  const bbox: [number, number, number, number] = [
    bboxRaw[0],
    bboxRaw[1],
    bboxRaw[2],
    bboxRaw[3],
  ];

  const midLng = (bbox[0] + bbox[2]) / 2;
  const midLat = (bbox[1] + bbox[3]) / 2;

  const spanNorthSouthKm = turf.distance(
    turf.point([midLng, bbox[1]]),
    turf.point([midLng, bbox[3]]),
    { units: 'kilometers' }
  );

  const spanEastWestKm = turf.distance(
    turf.point([bbox[0], midLat]),
    turf.point([bbox[2], midLat]),
    { units: 'kilometers' }
  );

  const { vertexCount, ringCount } = countVerticesAndRings(feature);

  return {
    areaSqKm,
    areaHectares,
    perimeterKm,
    centroid: [centLat, centLng],
    bbox,
    spanNorthSouthKm,
    spanEastWestKm,
    vertexCount,
    ringCount,
    geometryType: feature.geometry.type,
  };
}

function countVerticesAndRings(feature: Feature<Polygon | MultiPolygon>): {
  vertexCount: number;
  ringCount: number;
} {
  if (feature.geometry.type === 'Polygon') {
    return {
      ringCount: feature.geometry.coordinates.length,
      vertexCount: feature.geometry.coordinates.reduce(
        (sum, ring) => sum + Math.max(0, ring.length - 1),
        0
      ),
    };
  }
  let ringCount = 0;
  let vertexCount = 0;
  for (const poly of feature.geometry.coordinates) {
    ringCount += poly.length;
    for (const ring of poly) {
      vertexCount += Math.max(0, ring.length - 1);
    }
  }
  return { vertexCount, ringCount };
}

/**
 * Generates a true geodesic circular buffer around a WGS84 point using Turf.js.
 */
export function createGeodesicCircularBuffer(
  lat: number,
  lng: number,
  radiusKm: number,
  name: string
): Feature<Polygon> | null {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(radiusKm) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    radiusKm <= 0 ||
    radiusKm > 1000
  ) {
    return null;
  }

  return turf.circle([lng, lat], radiusKm, {
    steps: 96,
    units: 'kilometers',
    properties: {
      name,
      bufferRadiusKm: radiusKm,
      centerLat: Number(lat.toFixed(6)),
      centerLng: Number(lng.toFixed(6)),
      method: 'geodesic_circle_wgs84',
    },
  });
}

/**
 * Builds a closed GeoJSON Polygon Feature from an array of [lat, lng] coordinates.
 */
export function createPolygonFromLatLngs(
  latLngs: Array<[number, number]>,
  name: string
): Feature<Polygon> | null {
  if (latLngs.length < 3) {
    return null;
  }

  const ring: Position[] = latLngs.map(([lat, lng]) => [
    Number(lng.toFixed(6)),
    Number(lat.toFixed(6)),
  ]);

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }

  return turf.polygon([ring], { name });
}

/**
 * Builds a GeoJSON Polygon Feature from two opposite [lat, lng] corners using Turf bboxPolygon.
 */
export function createBboxPolygonFromCorners(
  cornerA: [number, number],
  cornerB: [number, number],
  name: string
): Feature<Polygon> | null {
  const south = Math.min(cornerA[0], cornerB[0]);
  const north = Math.max(cornerA[0], cornerB[0]);
  const west = Math.min(cornerA[1], cornerB[1]);
  const east = Math.max(cornerA[1], cornerB[1]);

  if (Math.abs(north - south) < 1e-6 || Math.abs(east - west) < 1e-6) {
    return null;
  }

  return turf.bboxPolygon(
    [
      Number(west.toFixed(6)),
      Number(south.toFixed(6)),
      Number(east.toFixed(6)),
      Number(north.toFixed(6)),
    ],
    { properties: { name } }
  );
}

/**
 * Combines multiple Polygon/MultiPolygon features into a single MultiPolygon feature.
 */
export function combinePolygonsToMultiPolygon(
  features: Array<Feature<Polygon | MultiPolygon>>,
  name: string
): Feature<MultiPolygon> {
  const allCoords: Position[][][] = [];
  for (const f of features) {
    if (f.geometry.type === 'Polygon') {
      allCoords.push(f.geometry.coordinates);
    } else {
      allCoords.push(...f.geometry.coordinates);
    }
  }
  return turf.multiPolygon(allCoords, {
    name,
    featureCount: features.length,
  });
}

/**
 * Exports active StudyAreaState as an enriched RFC 7946 GeoJSON string.
 */
export function serializeStudyAreaToGeoJson(studyArea: StudyAreaState): string {
  if (!studyArea.feature) return '';
  const m = studyArea.metrics;

  const enriched: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    properties: {
      ...(studyArea.feature.properties ?? {}),
      name: studyArea.name,
      crs: 'EPSG:4326',
      area_ha: m ? Number(m.areaHectares.toFixed(4)) : null,
      area_km2: m ? Number(m.areaSqKm.toFixed(4)) : null,
      perimeter_km: m ? Number(m.perimeterKm.toFixed(4)) : null,
      centroid_lat: m ? Number(m.centroid[0].toFixed(6)) : null,
      centroid_lng: m ? Number(m.centroid[1].toFixed(6)) : null,
      bbox_wgs84: m ? m.bbox : null,
      source: studyArea.source,
      attribution: studyArea.sourceAttribution,
      exported_by: 'GeoCOVER',
      exported_at: new Date().toISOString(),
    },
    geometry: studyArea.feature.geometry,
  };

  return JSON.stringify(enriched, null, 2);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatKmlRing(ring: Position[]): string {
  return ring.map((c) => `${c[0]},${c[1]},0`).join(' ');
}

function renderKmlPolygon(coords: Position[][]): string {
  const [outer, ...inners] = coords;
  const innerXml = inners
    .map(
      (inner) => `
      <innerBoundaryIs>
        <LinearRing>
          <coordinates>${formatKmlRing(inner)}</coordinates>
        </LinearRing>
      </innerBoundaryIs>`
    )
    .join('');

  return `
    <Polygon>
      <tessellate>1</tessellate>
      <outerBoundaryIs>
        <LinearRing>
          <coordinates>${formatKmlRing(outer)}</coordinates>
        </LinearRing>
      </outerBoundaryIs>${innerXml}
    </Polygon>`;
}

/**
 * Exports active StudyAreaState as an OGC KML 2.2 XML document.
 */
export function serializeStudyAreaToKml(studyArea: StudyAreaState): string {
  if (!studyArea.feature) return '';

  const name = escapeXml(studyArea.name || 'Area de estudio GeoCOVER');
  const m = studyArea.metrics;
  const descParts = [
    'Área de estudio exportada desde GeoCOVER (WGS84 / EPSG:4326).',
    m ? `Superficie: ${m.areaHectares.toFixed(2)} ha (${m.areaSqKm.toFixed(2)} km²)` : '',
    m ? `Perímetro: ${m.perimeterKm.toFixed(2)} km` : '',
    studyArea.sourceAttribution ? `Fuente: ${studyArea.sourceAttribution}` : '',
  ].filter(Boolean);

  const geom = studyArea.feature.geometry;
  const geometryXml =
    geom.type === 'Polygon'
      ? renderKmlPolygon(geom.coordinates)
      : `
    <MultiGeometry>${geom.coordinates.map((poly) => renderKmlPolygon(poly)).join('')}
    </MultiGeometry>`;

  const extendedData = m
    ? `
    <ExtendedData>
      <Data name="crs"><value>EPSG:4326</value></Data>
      <Data name="area_ha"><value>${m.areaHectares.toFixed(4)}</value></Data>
      <Data name="area_km2"><value>${m.areaSqKm.toFixed(4)}</value></Data>
      <Data name="perimeter_km"><value>${m.perimeterKm.toFixed(4)}</value></Data>
      <Data name="centroid_lat"><value>${m.centroid[0].toFixed(6)}</value></Data>
      <Data name="centroid_lng"><value>${m.centroid[1].toFixed(6)}</value></Data>
    </ExtendedData>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${name}</name>
    <Style id="geocoverAreaStyle">
      <LineStyle>
        <color>ff32431b</color>
        <width>2.5</width>
      </LineStyle>
      <PolyStyle>
        <color>386c9140</color>
      </PolyStyle>
    </Style>
    <Placemark>
      <name>${name}</name>
      <description>${escapeXml(descParts.join(' | '))}</description>
      <styleUrl>#geocoverAreaStyle</styleUrl>${extendedData}${geometryXml}
    </Placemark>
  </Document>
</kml>`;
}
