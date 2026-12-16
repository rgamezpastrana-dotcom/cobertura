import JSZip from 'jszip';
import shp from 'shpjs';
import { kml as kmlToGeoJson } from '@tmcw/togeojson';
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';
import * as turf from '@turf/turf';
import type { ImportedFeatureOption, StudyAreaSource } from '../types/geospatial';
import { checkWgs84CoordinateBounds } from './geometry';

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB browser safety limit

export interface ImportVectorSuccess {
  source: StudyAreaSource;
  fileName: string;
  crsDetected: string;
  wasReprojected: boolean;
  features: ImportedFeatureOption[];
  pointAnchor?: { lat: number; lng: number; label: string };
}

export interface ImportVectorError {
  error: string;
}

export type ImportVectorResult = ImportVectorSuccess | ImportVectorError;

function deriveFeatureLabel(
  props: Record<string, unknown> | null | undefined,
  fallback: string,
  index: number
): string {
  if (props) {
    const candidateKeys = [
      'name',
      'Name',
      'NAME',
      'NOMGEO',
      'NOM_MUN',
      'NOM_ENT',
      'NOMBRE',
      'nombre',
      'NOM_CUENCA',
      'NOM_SUBCUE',
      'CUENCA',
      'SUBCUENCA',
      'ANP',
      'title',
      'id',
    ];
    for (const key of candidateKeys) {
      const val = props[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
  }
  return index === 0 ? fallback : `${fallback} (${index + 1})`;
}

function extractPrjSummary(prjText: string): {
  crsLabel: string;
  isProjected: boolean;
} {
  const projMatch = prjText.match(/PROJCS\["([^"]+)"/i);
  if (projMatch && projMatch[1]) {
    return {
      crsLabel: `Reproyectado a WGS84 desde ${projMatch[1]}`,
      isProjected: true,
    };
  }
  const geogMatch = prjText.match(/GEOGCS\["([^"]+)"/i);
  if (geogMatch && geogMatch[1]) {
    const name = geogMatch[1];
    const isWgs = /wgs.*84/i.test(name);
    return {
      crsLabel: isWgs ? 'EPSG:4326 (WGS84)' : `Geográfico (${name} → WGS84)`,
      isProjected: !isWgs,
    };
  }
  return {
    crsLabel: 'CRS leído desde .prj → WGS84',
    isProjected: true,
  };
}

function extractPolygonOptionsFromGeoJson(
  raw: unknown,
  baseName: string
):
  | {
      polygons: ImportedFeatureOption[];
      firstPoint?: { lat: number; lng: number; label: string };
    }
  | { error: string } {
  if (!raw || typeof raw !== 'object') {
    return { error: 'El contenido no corresponde a una estructura GeoJSON válida.' };
  }

  const obj = raw as Record<string, unknown>;
  const rawFeatures: Feature[] = [];

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    rawFeatures.push(...(obj.features as Feature[]));
  } else if (obj.type === 'Feature' && obj.geometry) {
    rawFeatures.push(obj as unknown as Feature);
  } else if (
    obj.type === 'Polygon' ||
    obj.type === 'MultiPolygon' ||
    obj.type === 'Point'
  ) {
    rawFeatures.push({
      type: 'Feature',
      properties: { name: baseName },
      geometry: obj as unknown as Polygon | MultiPolygon | Point,
    });
  } else {
    return {
      error:
        'Tipo GeoJSON no compatible. Se requiere FeatureCollection, Feature, Polygon o MultiPolygon.',
    };
  }

  const polygons: ImportedFeatureOption[] = [];
  let firstPoint: { lat: number; lng: number; label: string } | undefined;

  for (let i = 0; i < rawFeatures.length; i++) {
    const feat = rawFeatures[i];
    if (!feat?.geometry) continue;

    if (
      feat.geometry.type === 'Polygon' ||
      feat.geometry.type === 'MultiPolygon'
    ) {
      const polyFeature = feat as Feature<Polygon | MultiPolygon>;
      const boundsCheck = checkWgs84CoordinateBounds(polyFeature);
      if (!boundsCheck.ok) {
        return { error: boundsCheck.reason };
      }

      let areaSqKm = 0;
      try {
        areaSqKm = turf.area(polyFeature) / 1_000_000;
      } catch {
        continue;
      }

      if (!Number.isFinite(areaSqKm) || areaSqKm <= 0) continue;

      const label = deriveFeatureLabel(
        polyFeature.properties as Record<string, unknown> | null,
        baseName,
        polygons.length
      );

      polygons.push({
        id: `feat-${i}`,
        name: label,
        feature: polyFeature,
        areaSqKm,
      });
    } else if (feat.geometry.type === 'Point' && !firstPoint) {
      const [lng, lat] = feat.geometry.coordinates;
      if (
        typeof lng === 'number' &&
        typeof lat === 'number' &&
        Math.abs(lng) <= 180 &&
        Math.abs(lat) <= 90
      ) {
        firstPoint = {
          lat,
          lng,
          label: deriveFeatureLabel(
            feat.properties as Record<string, unknown> | null,
            baseName,
            0
          ),
        };
      }
    }
  }

  if (polygons.length === 0 && !firstPoint) {
    return {
      error:
        'No se encontraron geometrías válidas de tipo Polygon, MultiPolygon o Point dentro del archivo.',
    };
  }

  return { polygons, firstPoint };
}

/**
 * Imports and validates GeoJSON (.geojson, .json), KML (.kml), or Shapefile ZIP (.zip).
 */
export async function importVectorFile(file: File): Promise<ImportVectorResult> {
  if (!file) {
    return { error: 'No se seleccionó ningún archivo.' };
  }

  if (file.size === 0) {
    return { error: 'El archivo seleccionado está vacío.' };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      error: `El archivo excede el límite máximo de 25 MB para procesamiento local en navegador (${(
        file.size /
        (1024 * 1024)
      ).toFixed(1)} MB).`,
    };
  }

  const lowerName = file.name.toLowerCase();
  const baseName =
    file.name.replace(/\.(geojson|json|kml|zip)$/i, '') || 'Área importada';

  // 1. GeoJSON
  if (lowerName.endsWith('.geojson') || lowerName.endsWith('.json')) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const extracted = extractPolygonOptionsFromGeoJson(parsed, baseName);
      if ('error' in extracted) return extracted;

      return {
        source: 'geojson-upload',
        fileName: file.name,
        crsDetected: 'EPSG:4326 (WGS84)',
        wasReprojected: false,
        features: extracted.polygons,
        pointAnchor: extracted.firstPoint,
      };
    } catch {
      return {
        error:
          'No se pudo leer el archivo GeoJSON. Verifique que el formato JSON sea válido (codificación UTF-8).',
      };
    }
  }

  // 2. KML
  if (lowerName.endsWith('.kml')) {
    try {
      const text = await file.text();
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(text, 'application/xml');
      const parseError = xmlDoc.querySelector('parsererror');
      if (parseError) {
        return {
          error:
            'El archivo KML contiene errores de sintaxis XML y no pudo ser interpretado.',
        };
      }

      const geojson = kmlToGeoJson(xmlDoc) as FeatureCollection;
      const extracted = extractPolygonOptionsFromGeoJson(geojson, baseName);
      if ('error' in extracted) return extracted;

      return {
        source: 'kml-upload',
        fileName: file.name,
        crsDetected: 'EPSG:4326 (WGS84 · Estándar KML)',
        wasReprojected: false,
        features: extracted.polygons,
        pointAnchor: extracted.firstPoint,
      };
    } catch {
      return {
        error:
          'Error al convertir el archivo KML. Verifique que sea un KML sin comprimir (si tiene un .kmz, descomprímalo primero para obtener el .kml).',
      };
    }
  }

  // 3. Shapefile ZIP
  if (lowerName.endsWith('.zip')) {
    try {
      const buffer = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(buffer);
      const entries = Object.keys(zip.files).filter(
        (k) => !zip.files[k].dir && !k.startsWith('__MACOSX/')
      );

      const shpEntry = entries.find((k) => k.toLowerCase().endsWith('.shp'));
      if (!shpEntry) {
        return {
          error:
            'El archivo ZIP no contiene ningún archivo .shp. Un Shapefile válido requiere al menos los archivos .shp, .shx y .dbf (y .prj para reproyección automática).',
        };
      }

      const prjEntry = entries.find((k) => k.toLowerCase().endsWith('.prj'));
      let crsDetected = 'EPSG:4326 (WGS84 · sin archivo .prj)';
      let wasReprojected = false;

      if (prjEntry) {
        const prjText = await zip.files[prjEntry].async('string');
        const info = extractPrjSummary(prjText);
        crsDetected = info.crsLabel;
        wasReprojected = info.isProjected;
      }

      const parsed = await shp(buffer);
      const collections: FeatureCollection[] = Array.isArray(parsed)
        ? parsed
        : [parsed];

      const mergedCollection: FeatureCollection = {
        type: 'FeatureCollection',
        features: collections.flatMap((c) => c.features || []),
      };

      const extracted = extractPolygonOptionsFromGeoJson(
        mergedCollection,
        baseName
      );
      if ('error' in extracted) {
        if (!prjEntry && extracted.error.includes('WGS84')) {
          return {
            error:
              'El Shapefile ZIP no incluye un archivo .prj y sus coordenadas parecen estar en unidades proyectadas (metros). Incluya el archivo .prj dentro del ZIP para reproyectarlo automáticamente a WGS84.',
          };
        }
        return extracted;
      }

      return {
        source: 'shapefile-upload',
        fileName: file.name,
        crsDetected,
        wasReprojected,
        features: extracted.polygons,
        pointAnchor: extracted.firstPoint,
      };
    } catch {
      return {
        error:
          'No fue posible descomprimir o leer el Shapefile ZIP. Asegúrese de que el archivo contenga .shp, .shx, .dbf y .prj sin corrupción.',
      };
    }
  }

  return {
    error:
      'Formato de archivo no admitido. Seleccione un archivo GeoJSON (.geojson / .json), KML (.kml) o Shapefile comprimido (.zip).',
  };
}
