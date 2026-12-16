/**
 * Pure client-side IEEE-754 Float32 GeoTIFF writer (Little-Endian, uncompressed,
 * EPSG:4326 WGS84 GeoKeyDirectoryTag + ModelPixelScaleTag + ModelTiepointTag + GDAL_NODATA).
 * Produces standard GeoTIFF files directly readable by QGIS, ArcGIS, GDAL, and GeoTIFF.js.
 */

export function createFloat32GeoTiffBlob(params: {
  values: Float32Array;
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  nodata?: number;
}): Blob {
  const { values, width, height, bbox, nodata = -9999 } = params;
  const [west, south, east, north] = bbox;
  const scaleX = (east - west) / Math.max(1, width);
  const scaleY = (north - south) / Math.max(1, height);

  const pixelCount = width * height;
  const stripByteCount = pixelCount * 4;

  const nodataStr = `${nodata}\0`;
  const nodataBytes = new TextEncoder().encode(nodataStr);

  // 14 IFD entries sorted strictly by ascending TIFF tag ID
  const numEntries = 14;
  const headerSize = 8;
  const ifdOffset = headerSize;
  const ifdSize = 2 + numEntries * 12 + 4;

  // Auxiliary data arrays placed immediately after IFD (aligned to 8 bytes)
  const auxStart = Math.ceil((ifdOffset + ifdSize) / 8) * 8;
  const pixelScaleOffset = auxStart; // 3 x float64 = 24 bytes
  const tiepointOffset = pixelScaleOffset + 24; // 6 x float64 = 48 bytes
  const geoKeyOffset = tiepointOffset + 48; // 16 x uint16 = 32 bytes
  const nodataOffset = geoKeyOffset + 32; // ASCII bytes
  const pixelDataOffset =
    Math.ceil((nodataOffset + nodataBytes.length) / 8) * 8;

  const totalBytes = pixelDataOffset + stripByteCount;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // TIFF Header: 'II' (little-endian), magic 42, first IFD offset
  view.setUint8(0, 0x49); // 'I'
  view.setUint8(1, 0x49); // 'I'
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  // IFD Entry writer helper
  let pos = ifdOffset;
  view.setUint16(pos, numEntries, true);
  pos += 2;

  const writeEntry = (
    tag: number,
    type: number,
    count: number,
    valueOrOffset: number
  ) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(pos + 8, valueOrOffset, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, valueOrOffset, true);
    }
    pos += 12;
  };

  // TIFF Types: 2=ASCII, 3=SHORT, 4=LONG, 12=DOUBLE
  writeEntry(256, 4, 1, width); // ImageWidth
  writeEntry(257, 4, 1, height); // ImageLength
  writeEntry(258, 3, 1, 32); // BitsPerSample = 32
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(262, 3, 1, 1); // PhotometricInterpretation = BlackIsZero
  writeEntry(273, 4, 1, pixelDataOffset); // StripOffsets
  writeEntry(277, 3, 1, 1); // SamplesPerPixel = 1
  writeEntry(278, 4, 1, height); // RowsPerStrip
  writeEntry(279, 4, 1, stripByteCount); // StripByteCounts
  writeEntry(339, 3, 1, 3); // SampleFormat = IEEE Floating Point (3)
  writeEntry(33550, 12, 3, pixelScaleOffset); // ModelPixelScaleTag
  writeEntry(33922, 12, 6, tiepointOffset); // ModelTiepointTag
  writeEntry(34735, 3, 16, geoKeyOffset); // GeoKeyDirectoryTag
  writeEntry(42113, 2, nodataBytes.length, nodataOffset); // GDAL_NODATA

  // Next IFD offset = 0
  view.setUint32(pos, 0, true);

  // ModelPixelScaleTag: [scaleX, scaleY, 0]
  view.setFloat64(pixelScaleOffset, scaleX, true);
  view.setFloat64(pixelScaleOffset + 8, scaleY, true);
  view.setFloat64(pixelScaleOffset + 16, 0, true);

  // ModelTiepointTag: [0, 0, 0, west, north, 0]
  view.setFloat64(tiepointOffset, 0, true);
  view.setFloat64(tiepointOffset + 8, 0, true);
  view.setFloat64(tiepointOffset + 16, 0, true);
  view.setFloat64(tiepointOffset + 24, west, true);
  view.setFloat64(tiepointOffset + 32, north, true);
  view.setFloat64(tiepointOffset + 40, 0, true);

  // GeoKeyDirectoryTag: WGS84 Geographic (EPSG:4326), RasterPixelIsArea (1)
  const geoKeys = [
    1, 1, 0, 3, // KeyDirectoryVersion=1, KeyRevision=1, MinorRevision=0, NumberOfKeys=3
    1024, 0, 1, 2, // GTModelTypeGeoKey = ModelTypeGeographic (2)
    1025, 0, 1, 1, // GTRasterTypeGeoKey = RasterPixelIsArea (1)
    2048, 0, 1, 4326, // GeographicTypeGeoKey = GCS_WGS_84 (4326)
  ];
  for (let i = 0; i < geoKeys.length; i++) {
    view.setUint16(geoKeyOffset + i * 2, geoKeys[i], true);
  }

  // GDAL_NODATA ASCII string
  bytes.set(nodataBytes, nodataOffset);

  // Float32 pixel values (replace NaN / Infinity with nodata)
  let pixPos = pixelDataOffset;
  for (let i = 0; i < pixelCount; i++) {
    const v = values[i];
    view.setFloat32(pixPos, Number.isFinite(v) ? v : nodata, true);
    pixPos += 4;
  }

  return new Blob([buffer], { type: 'image/tiff' });
}

/**
 * Pure client-side Unsigned 16-bit integer GeoTIFF writer (Little-Endian, uncompressed,
 * EPSG:4326 WGS84 GeoKeyDirectoryTag + ModelPixelScaleTag + ModelTiepointTag + GDAL_NODATA).
 * Preserves exact original categorical integer class codes (e.g. Esri 1–11, ESA 10–100, DW 0–8)
 * and NoData = 65535 without interpolation or palette loss.
 */
export function createUint16GeoTiffBlob(params: {
  values: Uint16Array;
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  nodata?: number;
}): Blob {
  const { values, width, height, bbox, nodata = 65535 } = params;
  const [west, south, east, north] = bbox;
  const scaleX = (east - west) / Math.max(1, width);
  const scaleY = (north - south) / Math.max(1, height);

  const pixelCount = width * height;
  const stripByteCount = pixelCount * 2;

  const nodataStr = `${nodata}\0`;
  const nodataBytes = new TextEncoder().encode(nodataStr);

  const numEntries = 14;
  const headerSize = 8;
  const ifdOffset = headerSize;
  const ifdSize = 2 + numEntries * 12 + 4;

  const auxStart = Math.ceil((ifdOffset + ifdSize) / 8) * 8;
  const pixelScaleOffset = auxStart;
  const tiepointOffset = pixelScaleOffset + 24;
  const geoKeyOffset = tiepointOffset + 48;
  const nodataOffset = geoKeyOffset + 32;
  const pixelDataOffset =
    Math.ceil((nodataOffset + nodataBytes.length) / 8) * 8;

  const totalBytes = pixelDataOffset + stripByteCount;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  let pos = ifdOffset;
  view.setUint16(pos, numEntries, true);
  pos += 2;

  const writeEntry = (
    tag: number,
    type: number,
    count: number,
    valueOrOffset: number
  ) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(pos + 8, valueOrOffset, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, valueOrOffset, true);
    }
    pos += 12;
  };

  writeEntry(256, 4, 1, width); // ImageWidth
  writeEntry(257, 4, 1, height); // ImageLength
  writeEntry(258, 3, 1, 16); // BitsPerSample = 16
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(262, 3, 1, 1); // PhotometricInterpretation = BlackIsZero
  writeEntry(273, 4, 1, pixelDataOffset); // StripOffsets
  writeEntry(277, 3, 1, 1); // SamplesPerPixel = 1
  writeEntry(278, 4, 1, height); // RowsPerStrip
  writeEntry(279, 4, 1, stripByteCount); // StripByteCounts
  writeEntry(339, 3, 1, 1); // SampleFormat = Unsigned integer (1)
  writeEntry(33550, 12, 3, pixelScaleOffset); // ModelPixelScaleTag
  writeEntry(33922, 12, 6, tiepointOffset); // ModelTiepointTag
  writeEntry(34735, 3, 16, geoKeyOffset); // GeoKeyDirectoryTag
  writeEntry(42113, 2, nodataBytes.length, nodataOffset); // GDAL_NODATA

  view.setUint32(pos, 0, true);

  view.setFloat64(pixelScaleOffset, scaleX, true);
  view.setFloat64(pixelScaleOffset + 8, scaleY, true);
  view.setFloat64(pixelScaleOffset + 16, 0, true);

  view.setFloat64(tiepointOffset, 0, true);
  view.setFloat64(tiepointOffset + 8, 0, true);
  view.setFloat64(tiepointOffset + 16, 0, true);
  view.setFloat64(tiepointOffset + 24, west, true);
  view.setFloat64(tiepointOffset + 32, north, true);
  view.setFloat64(tiepointOffset + 40, 0, true);

  const geoKeys = [
    1, 1, 0, 3,
    1024, 0, 1, 2,
    1025, 0, 1, 1,
    2048, 0, 1, 4326,
  ];
  for (let i = 0; i < geoKeys.length; i++) {
    view.setUint16(geoKeyOffset + i * 2, geoKeys[i], true);
  }

  bytes.set(nodataBytes, nodataOffset);

  let pixPos = pixelDataOffset;
  for (let i = 0; i < pixelCount; i++) {
    view.setUint16(pixPos, values[i], true);
    pixPos += 2;
  }

  return new Blob([buffer], { type: 'image/tiff' });
}

