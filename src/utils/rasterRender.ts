import type { CategoricalRasterBuffer, RenderedRasterOverlay } from '../types/landcover';

export const MASKED_PIXEL_VALUE = 65535;

/**
 * Renders an original categorical raster buffer (Uint16Array of integer class codes)
 * into a transparent PNG data URL for Leaflet display, showing only selectedCodes.
 * Note: This function is used strictly for visual rendering — statistics are ALWAYS
 * computed directly from the original numeric `buffer.values`, never from RGBA colors.
 */
export function renderCategoricalBufferToOverlay(
  buffer: CategoricalRasterBuffer,
  selectedCodes: number[]
): RenderedRasterOverlay {
  const { width, height, values, classes, bbox, source } = buffer;
  const selectedSet = new Set(selectedCodes);

  const colorLut = new Map<number, [number, number, number]>();
  for (const cls of classes) {
    if (selectedSet.has(cls.code)) {
      colorLut.set(cls.code, cls.rgb);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: '',
      bounds: [
        [bbox[1], bbox[0]],
        [bbox[3], bbox[2]],
      ],
      source,
      key: `${source}-${Date.now()}`,
    };
  }

  const imgData = ctx.createImageData(width, height);
  const rgba = imgData.data;

  for (let i = 0; i < values.length; i++) {
    const code = values[i];
    if (code === MASKED_PIXEL_VALUE) continue;
    const rgb = colorLut.get(code);
    if (!rgb) continue;
    const offset = i * 4;
    rgba[offset] = rgb[0];
    rgba[offset + 1] = rgb[1];
    rgba[offset + 2] = rgb[2];
    rgba[offset + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    bounds: [
      [bbox[1], bbox[0]],
      [bbox[3], bbox[2]],
    ],
    source,
    key: `${source}-${buffer.yearLabel}-${width}x${height}-${selectedCodes.join(',')}`,
  };
}
