import { fromArrayBuffer } from 'geotiff';
import type { GeoTiffMetadataSummary } from '../types/geospatial';

/**
 * Modular GeoTIFF.js metadata reader prepared for Stage 2+ raster modules
 * (Vegetación de México, Cobertura mundial, Dynamic World, Índices espectrales).
 */
export async function inspectGeoTiffFile(file: File): Promise<GeoTiffMetadataSummary> {
  const buffer = await file.arrayBuffer();
  const tiff = await fromArrayBuffer(buffer);
  const image = await tiff.getImage();

  let bbox: number[] | null = null;
  let resolution: number[] | null = null;

  try {
    bbox = image.getBoundingBox();
  } catch {
    bbox = null;
  }

  try {
    resolution = image.getResolution();
  } catch {
    resolution = null;
  }

  return {
    width: image.getWidth(),
    height: image.getHeight(),
    samplesPerPixel: image.getSamplesPerPixel(),
    bbox,
    resolution,
    fileDirectoryKeys: Object.keys(image.getFileDirectory()),
  };
}
