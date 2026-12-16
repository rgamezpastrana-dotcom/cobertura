/**
 * Injects a standards-compliant PNG `pHYs` chunk specifying exact physical pixel
 * density (pixels per meter) so exported PNG maps and charts carry verifiable
 * 150 DPI or 300 DPI metadata in GIS/desktop tools (QGIS, Photoshop, Preview, exiftool).
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, length: number): number {
  let c = 0xffffffff;
  for (let i = start; i < start + length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export async function injectPngDpiMetadata(
  pngBlob: Blob,
  dpi: number
): Promise<Blob> {
  const rawBuf = await pngBlob.arrayBuffer();
  const src = new Uint8Array(rawBuf);

  // Verify PNG signature (8 bytes) + IHDR chunk (4 len + 4 type + 13 data + 4 crc = 25 bytes)
  if (src.length < 33 || src[0] !== 0x89 || src[1] !== 0x50) {
    return pngBlob;
  }

  const ihdrLen =
    ((src[8] << 24) | (src[9] << 16) | (src[10] << 8) | src[11]) >>> 0;
  const insertPos = 8 + 12 + ihdrLen;
  if (insertPos > src.length) return pngBlob;

  const ppm = Math.round(dpi / 0.0254); // pixels per meter (exact IEEE/PNG pHYs spec)

  // pHYs chunk: 4-byte length (9) + 4-byte type ("pHYs") + 9-byte data + 4-byte CRC = 21 bytes
  const physChunk = new Uint8Array(21);
  const view = new DataView(physChunk.buffer);
  view.setUint32(0, 9, false); // big-endian length
  physChunk[4] = 0x70; // 'p'
  physChunk[5] = 0x48; // 'H'
  physChunk[6] = 0x59; // 'Y'
  physChunk[7] = 0x73; // 's'
  view.setUint32(8, ppm, false); // X pixels per unit
  view.setUint32(12, ppm, false); // Y pixels per unit
  physChunk[16] = 1; // unit specifier = meter
  const chunkCrc = crc32(physChunk, 4, 13);
  view.setUint32(17, chunkCrc, false);

  const out = new Uint8Array(src.length + physChunk.length);
  out.set(src.subarray(0, insertPos), 0);
  out.set(physChunk, insertPos);
  out.set(src.subarray(insertPos), insertPos + physChunk.length);

  return new Blob([out], { type: 'image/png' });
}

export async function canvasToDpiPngBlob(
  canvas: HTMLCanvasElement,
  dpi: number
): Promise<Blob> {
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('No fue posible codificar la imagen PNG en memoria.'));
      },
      'image/png',
      1.0
    );
  });
  return injectPngDpiMetadata(rawBlob, dpi);
}
