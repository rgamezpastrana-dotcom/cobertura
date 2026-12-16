import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  BoundaryCandidate,
  GeocodingCandidate,
  ImportedFeatureOption,
} from '../types/geospatial';
import { checkWgs84CoordinateBounds } from './geometry';
import { fetchWithTimeout } from './http';

interface NominatimItem {
  place_id: number;
  display_name: string;
  name?: string;
  lat: string;
  lon: string;
  type?: string;
  class?: string;
  addresstype?: string;
  geojson?: {
    type: string;
    coordinates: unknown;
  };
}

/**
 * Searches real geographic places using OpenStreetMap Nominatim.
 */
export async function searchGeographicSites(
  query: string,
  signal?: AbortSignal
): Promise<GeocodingCandidate[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({
    format: 'jsonv2',
    q: trimmed,
    limit: '6',
    addressdetails: '1',
    'accept-language': 'es',
  });

  const response = await fetchWithTimeout(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    {
      signal,
      headers: {
        Accept: 'application/json',
      },
    },
    { timeoutMs: 15_000, contextLabel: 'OpenStreetMap Nominatim' }
  );

  if (!response.ok) {
    throw new Error(
      `El servicio de búsqueda geográfica respondió con estado ${response.status}. Intente nuevamente en unos segundos.`
    );
  }

  const data = (await response.json()) as NominatimItem[];
  return data
    .map((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return {
        id: String(item.place_id),
        name: item.name || item.display_name.split(',')[0],
        displayName: item.display_name,
        lat,
        lng,
        type: item.addresstype || item.type || 'sitio',
        category: item.class || 'place',
      } satisfies GeocodingCandidate;
    })
    .filter((item): item is GeocodingCandidate => item !== null);
}

/**
 * Searches verified polygon boundaries for Mexican Municipalities or Protected Natural Areas
 * via OpenStreetMap Nominatim (polygon_geojson=1), strictly returning real Polygon/MultiPolygon geometries.
 */
export async function searchVerifiedBoundaries(
  category: 'municipio' | 'anp',
  query: string,
  signal?: AbortSignal
): Promise<BoundaryCandidate[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const searchQuery =
    category === 'municipio' ? `${trimmed}, México` : `${trimmed}, México`;

  const params = new URLSearchParams({
    format: 'jsonv2',
    q: searchQuery,
    countrycodes: 'mx',
    polygon_geojson: '1',
    addressdetails: '1',
    limit: '8',
    'accept-language': 'es',
  });

  const response = await fetchWithTimeout(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    {
      signal,
      headers: {
        Accept: 'application/json',
      },
    },
    { timeoutMs: 18_000, contextLabel: 'OpenStreetMap Nominatim (límites territoriales)' }
  );

  if (!response.ok) {
    throw new Error(
      `No se pudo consultar el servicio de límites territoriales (HTTP ${response.status}).`
    );
  }

  const data = (await response.json()) as NominatimItem[];
  const results: BoundaryCandidate[] = [];

  for (const item of data) {
    if (
      !item.geojson ||
      (item.geojson.type !== 'Polygon' && item.geojson.type !== 'MultiPolygon')
    ) {
      continue;
    }

    const feature: Feature<Polygon | MultiPolygon> = {
      type: 'Feature',
      properties: {
        name: item.name || item.display_name.split(',')[0],
        display_name: item.display_name,
        osm_class: item.class,
        osm_type: item.type,
        source: 'OpenStreetMap / Nominatim',
      },
      geometry: item.geojson as unknown as Polygon | MultiPolygon,
    };

    const boundsCheck = checkWgs84CoordinateBounds(feature);
    if (!boundsCheck.ok) continue;

    let areaSqKm = 0;
    try {
      areaSqKm = turf.area(feature) / 1_000_000;
    } catch {
      continue;
    }

    if (!Number.isFinite(areaSqKm) || areaSqKm <= 0) continue;

    results.push({
      id: String(item.place_id),
      name: item.name || item.display_name.split(',')[0],
      displayName: item.display_name,
      category,
      attribution:
        category === 'municipio'
          ? 'OpenStreetMap / Nominatim (Límites administrativos)'
          : 'OpenStreetMap / Nominatim (Áreas protegidas)',
      feature,
      areaSqKm,
    });
  }

  return results;
}

/**
 * Fetches a user-provided verified WFS / ArcGIS REST (f=geojson) / GeoJSON endpoint
 * (e.g. CONAGUA Cuencas/Subcuencas, CONANP, INEGI) and validates its polygons.
 */
export async function fetchRemoteGeoJsonEndpoint(
  rawUrl: string,
  signal?: AbortSignal
): Promise<ImportedFeatureOption[]> {
  const trimmed = rawUrl.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('Ingrese una URL válida que comience con https://.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Solo se admiten endpoints HTTP o HTTPS.');
  }

  const response = await fetchWithTimeout(
    parsedUrl.toString(),
    {
      signal,
      headers: { Accept: 'application/geo+json, application/json' },
    },
    {
      timeoutMs: 25_000,
      contextLabel: 'el servicio GeoJSON / WFS remoto',
    }
  );

  if (!response.ok) {
    throw new Error(
      `El servicio remoto respondió con código HTTP ${response.status}. Verifique los parámetros de consulta (p. ej. f=geojson u outputFormat=application/json).`
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('La respuesta del servicio no corresponde a un GeoJSON válido.');
  }

  const rawFeatures: Feature[] = [];
  if (
    data &&
    typeof data === 'object' &&
    (data as FeatureCollection).type === 'FeatureCollection' &&
    Array.isArray((data as FeatureCollection).features)
  ) {
    rawFeatures.push(...(data as FeatureCollection).features);
  } else if (
    data &&
    typeof data === 'object' &&
    (data as Feature).type === 'Feature'
  ) {
    rawFeatures.push(data as Feature);
  } else {
    throw new Error(
      'El servicio no devolvió un FeatureCollection ni un Feature GeoJSON.'
    );
  }

  const options: ImportedFeatureOption[] = [];
  for (let i = 0; i < rawFeatures.length && options.length < 150; i++) {
    const f = rawFeatures[i];
    if (
      !f?.geometry ||
      (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')
    ) {
      continue;
    }

    const polyFeat = f as Feature<Polygon | MultiPolygon>;
    const bounds = checkWgs84CoordinateBounds(polyFeat);
    if (!bounds.ok) {
      throw new Error(bounds.reason);
    }

    let areaSqKm = 0;
    try {
      areaSqKm = turf.area(polyFeat) / 1_000_000;
    } catch {
      continue;
    }

    if (!Number.isFinite(areaSqKm) || areaSqKm <= 0) continue;

    const props = (polyFeat.properties ?? {}) as Record<string, unknown>;
    const nameKey = [
      'NOM_SUBCUE',
      'NOM_CUENCA',
      'CUENCA',
      'SUBCUENCA',
      'NOMBRE',
      'NOMGEO',
      'NOM_MUN',
      'name',
      'NAME',
    ].find((k) => typeof props[k] === 'string' && String(props[k]).trim().length > 0);

    const name = nameKey ? String(props[nameKey]).trim() : `Polígono ${i + 1}`;
    options.push({
      id: `remote-${i}`,
      name,
      feature: polyFeat,
      areaSqKm,
    });
  }

  if (options.length === 0) {
    throw new Error(
      'El servicio respondió correctamente pero no contiene polígonos válidos en WGS84.'
    );
  }

  return options;
}
