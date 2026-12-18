import { deserialize as deserializeFlatGeobuf } from 'flatgeobuf/geojson';
import { INEGI_SERIES_MAP } from '../config/inegiCatalog';

interface FlatGeobufHeaderMeta {
  indexNodeSize: number;
  featuresCount: number;
  title?: string | null;
  description?: string | null;
  metadata?: string | null;
  crs?: {
    org?: string | null;
    code?: number;
    name?: string | null;
    wkt?: string | null;
    code_string?: string | null;
  } | null;
}
import type {
  ExternalProbeCheckItem,
  ExternalUrlProbeResult,
  InegiExternalCatalogEntry,
  InegiExternalVectorFormat,
  InegiSeriesId,
} from '../types/mexicoVegetation';
import { DEFAULT_HTTP_TIMEOUT_MS, fetchWithTimeout } from '../utils/http';

// Official FlatGeobuf magic header bytes: 'f','g','b',0x03,'f','g','b'
const FGB_MAGIC = [0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62];
// ZIP local file header magic bytes: 'P','K',0x03,0x04 or empty archive PK\x05\x06
const ZIP_MAGIC_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const ZIP_MAGIC_EMPTY = [0x50, 0x4b, 0x05, 0x06];

export function validateExternalVectorUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string | null;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: null,
      error: 'Ingrese una dirección HTTPS válida hacia un archivo .fgb, .geojson o .zip.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      error: 'La dirección ingresada no tiene un formato de URL válido.',
    };
  }

  const isLocalHost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';

  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    return {
      valid: false,
      normalizedUrl: null,
      error:
        'Para compatibilidad con GitHub Pages y navegadores modernos, utilice una dirección segura https://.',
    };
  }

  if (!parsed.hostname || parsed.hostname.includes(' ')) {
    return {
      valid: false,
      normalizedUrl: null,
      error: 'La URL debe incluir un dominio válido.',
    };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

export function inferFormatFromUrl(
  rawUrl: string
): InegiExternalVectorFormat | null {
  try {
    const pathname = new URL(rawUrl.trim()).pathname.toLowerCase();
    if (pathname.endsWith('.fgb')) return 'fgb';
    if (pathname.endsWith('.geojson') || pathname.endsWith('.json')) {
      return 'geojson';
    }
    if (pathname.endsWith('.zip')) return 'zip';
  } catch {
    const lower = rawUrl.trim().toLowerCase();
    if (lower.endsWith('.fgb')) return 'fgb';
    if (lower.endsWith('.geojson') || lower.endsWith('.json')) return 'geojson';
    if (lower.endsWith('.zip')) return 'zip';
  }
  return null;
}

export function detectFormatFromMagicBytes(
  bytes: Uint8Array
): InegiExternalVectorFormat | 'html' | 'unknown' {
  if (bytes.length >= FGB_MAGIC.length) {
    let isFgb = true;
    for (let i = 0; i < FGB_MAGIC.length; i++) {
      if (bytes[i] !== FGB_MAGIC[i]) {
        isFgb = false;
        break;
      }
    }
    if (isFgb) return 'fgb';
  }

  if (bytes.length >= 4) {
    const isZipLocal = ZIP_MAGIC_LOCAL.every((b, i) => bytes[i] === b);
    const isZipEmpty = ZIP_MAGIC_EMPTY.every((b, i) => bytes[i] === b);
    if (isZipLocal || isZipEmpty) return 'zip';
  }

  // Inspect UTF-8 text preview (strip UTF-8 BOM if present)
  let offset = 0;
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    offset = 3;
  }

  const text = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(offset, Math.min(bytes.length, 1024)))
    .trimStart();

  if (
    /^<!doctype\s+html/i.test(text) ||
    /^<html/i.test(text) ||
    /^<\?xml/i.test(text)
  ) {
    return 'html';
  }

  if (
    text.startsWith('{') &&
    (/"type"\s*:\s*"(FeatureCollection|Feature)"/i.test(text) ||
      /"features"\s*:/i.test(text) ||
      /"geometry"\s*:/i.test(text) ||
      /"crs"\s*:/i.test(text))
  ) {
    return 'geojson';
  }

  if (text.startsWith('{')) {
    return 'geojson';
  }

  return 'unknown';
}

export function inferSeriesHintFromText(text: string): InegiSeriesId | null {
  const norm = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Check Roman numerals longest-first to prevent VII matching VI or I
  const patterns: Array<{ series: InegiSeriesId; regex: RegExp }> = [
    {
      series: 'VII',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*vii|serie[\s_-]*7|s7|s_?vii|usuev250svii)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'VI',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*vi|serie[\s_-]*6|s6|s_?vi|usuev250svi)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'IV',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*iv|serie[\s_-]*4|s4|s_?iv|usuev250siv)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'V',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*v|serie[\s_-]*5|s5|s_?v|usuev250sv)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'III',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*iii|serie[\s_-]*3|s3|s_?iii|usuev250siii)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'II',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*ii|serie[\s_-]*2|s2|s_?ii|usuev250sii)(?:$|[^a-z0-9])/i,
    },
    {
      series: 'I',
      regex: /(?:^|[^a-z0-9])(?:serie[\s_-]*i|serie[\s_-]*1|s1|s_?i|usuev250si)(?:$|[^a-z0-9])/i,
    },
  ];

  for (const item of patterns) {
    if (item.regex.test(norm)) return item.series;
  }
  return null;
}

function formatBytesHuman(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return 'tamaño no informado';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatFgbCrs(meta: FlatGeobufHeaderMeta): string | null {
  const crs = meta.crs;
  if (!crs) return null;
  if (crs.org && crs.code) {
    return `${crs.org}:${crs.code}${crs.name ? ` (${crs.name})` : ''}`;
  }
  if (crs.code) {
    return `EPSG:${crs.code}${crs.name ? ` (${crs.name})` : ''}`;
  }
  if (crs.name) return crs.name;
  if (crs.code_string) return crs.code_string;
  if (crs.wkt) return 'CRS definido en WKT del encabezado FlatGeobuf';
  return null;
}

async function readPrefixSlice(
  res: Response,
  maxBytes = 512
): Promise<Uint8Array> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.subarray(0, Math.min(buf.length, maxBytes));
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;
      if (total >= maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel error
        }
        break;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore lock error
    }
  }

  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const remaining = merged.length - offset;
    if (remaining <= 0) break;
    merged.set(chunk.subarray(0, remaining), offset);
    offset += Math.min(chunk.byteLength, remaining);
  }
  return merged;
}

/**
 * Inspects FlatGeobuf binary header via HTTP Range without reading feature payloads.
 * Works for both R-Tree indexed files (via flatgeobuf HttpReader) and non-indexed
 * files (via a small 16 KB HTTP Range prefix).
 */
async function inspectFlatGeobufHeader(
  url: string,
  signal?: AbortSignal
): Promise<FlatGeobufHeaderMeta | null> {
  const headerAbort = new AbortController();
  let captured: FlatGeobufHeaderMeta | null = null;

  const onExternalAbort = () => headerAbort.abort();
  if (signal) {
    if (signal.aborted) return null;
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const iter = deserializeFlatGeobuf(url, {
      // Tiny far-away rect ensures zero features are fetched while header is still read
      rect: { minX: 179.99, minY: 89.99, maxX: 179.991, maxY: 89.991 },
      signal: headerAbort.signal,
      headerMetaFn: (meta) => {
        captured = meta;
        headerAbort.abort();
      },
    });
    for await (const _ of iter) {
      break;
    }
  } catch {
    // Expected AbortError after headerMetaFn OR "No index found" on non-indexed .fgb
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (captured) return captured;

  // Fallback for non-indexed .fgb files: read only the initial 16 KB header slice
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        mode: 'cors',
        headers: { Range: 'bytes=0-16383' },
        signal,
      },
      {
        timeoutMs: Math.min(DEFAULT_HTTP_TIMEOUT_MS, 10_000),
        contextLabel: 'inspección de encabezado FlatGeobuf',
      }
    );
    if (!res.ok && res.status !== 206) return null;
    const prefix = await readPrefixSlice(res, 16384);
    if (prefix.byteLength < 16) return null;

    const iter = deserializeFlatGeobuf(prefix, {
      headerMetaFn: (meta) => {
        captured = meta;
      },
    });
    // Advance once to trigger header parsing; ignore truncation error on feature bytes
    await iter.next().catch(() => undefined);
  } catch {
    // Ignore non-fatal header inspection errors
  }

  return captured;
}

/**
 * Executes comprehensive 8-point connectivity and compatibility verification
 * for an external vector URL (.fgb, .geojson, or .zip) without downloading the full file.
 */
export async function probeExternalVectorUrl(params: {
  url: string;
  expectedFormat: InegiExternalVectorFormat;
  selectedSeriesId: InegiSeriesId;
  catalogEntry?: InegiExternalCatalogEntry | null;
  label?: string;
  signal?: AbortSignal;
}): Promise<ExternalUrlProbeResult> {
  const {
    url,
    expectedFormat,
    selectedSeriesId,
    catalogEntry,
    label,
    signal,
  } = params;
  const checkedAt = new Date().toISOString();
  const checks: ExternalProbeCheckItem[] = [];

  const validation = validateExternalVectorUrl(url);
  if (!validation.valid || !validation.normalizedUrl) {
    return {
      url,
      label,
      ok: false,
      checkedAt,
      httpStatus: null,
      contentLengthBytes: null,
      etag: null,
      lastModified: null,
      corsCompatible: false,
      rangeSupported: false,
      detectedFormat: 'unknown',
      spatialIndexAvailable: null,
      crsDetected: null,
      seriesMatch: 'unverified',
      featuresCountHint: null,
      summary: validation.error ?? 'URL externa inválida.',
      checks: [
        {
          id: 'existence',
          label: 'Dirección URL',
          status: 'fail',
          detail: validation.error ?? 'URL externa inválida.',
        },
      ],
    };
  }

  const safeUrl = validation.normalizedUrl;

  let httpStatus: number | null = null;
  let contentLengthBytes: number | null = null;
  let etag: string | null = null;
  let lastModified: string | null = null;
  let acceptRangesHeader = '';
  let corsCompatible = false;
  let rangeSupported = false;
  let prefixBytes: Uint8Array = new Uint8Array(0);
  let headWorked = false;

  // 1. Lightweight HEAD probe (checks existence, HTTP status, CORS, Accept-Ranges, ETag)
  try {
    const headRes = await fetchWithTimeout(
      safeUrl,
      { method: 'HEAD', mode: 'cors', signal },
      {
        timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
        contextLabel: 'verificación HEAD de la fuente vectorial externa',
      }
    );
    corsCompatible = true;
    headWorked = true;
    httpStatus = headRes.status;
    etag = headRes.headers.get('etag');
    lastModified = headRes.headers.get('last-modified');
    acceptRangesHeader = (headRes.headers.get('accept-ranges') ?? '').toLowerCase();
    const cl = Number(headRes.headers.get('content-length') ?? NaN);
    if (Number.isFinite(cl) && cl >= 0) contentLengthBytes = cl;
    if (acceptRangesHeader.includes('bytes')) {
      rangeSupported = true;
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    // Some static servers disallow HEAD (or fail CORS preflight); try GET with Range next
  }

  // 2. Partial GET with Range: bytes=0-511 to verify HTTP Range + inspect real file magic bytes
  try {
    const rangeRes = await fetchWithTimeout(
      safeUrl,
      {
        method: 'GET',
        mode: 'cors',
        headers: { Range: 'bytes=0-511' },
        signal,
      },
      {
        timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
        contextLabel: 'comprobación HTTP Range de la fuente vectorial externa',
      }
    );

    corsCompatible = true;
    httpStatus = rangeRes.status;
    etag = etag ?? rangeRes.headers.get('etag');
    lastModified = lastModified ?? rangeRes.headers.get('last-modified');

    const contentRange = rangeRes.headers.get('content-range');
    if (rangeRes.status === 206 || Boolean(contentRange)) {
      rangeSupported = true;
      if (contentRange) {
        const match = contentRange.match(/\/(\d+)$/);
        if (match) {
          const total = Number(match[1]);
          if (Number.isFinite(total)) contentLengthBytes = total;
        }
      }
    } else if (
      (rangeRes.headers.get('accept-ranges') ?? '').toLowerCase().includes('bytes')
    ) {
      rangeSupported = true;
    }

    if (contentLengthBytes === null) {
      const cl = Number(rangeRes.headers.get('content-length') ?? NaN);
      if (Number.isFinite(cl) && cl >= 0 && rangeRes.status === 200) {
        contentLengthBytes = cl;
      }
    }

    if (rangeRes.ok || rangeRes.status === 206) {
      prefixBytes = await readPrefixSlice(rangeRes, 512);
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    if (!headWorked) {
      const detail =
        'El servidor no respondió o bloqueó el acceso desde el navegador por política CORS (falta cabecera Access-Control-Allow-Origin) o error de red/TLS.';
      checks.push(
        {
          id: 'existence',
          label: 'Existencia del archivo',
          status: 'fail',
          detail: 'No se pudo confirmar la existencia del archivo remoto.',
        },
        {
          id: 'cors',
          label: 'Compatibilidad CORS',
          status: 'fail',
          detail,
        }
      );
      return {
        url: safeUrl,
        label,
        ok: false,
        checkedAt,
        httpStatus: null,
        contentLengthBytes: null,
        etag: null,
        lastModified: null,
        corsCompatible: false,
        rangeSupported: false,
        detectedFormat: 'unknown',
        spatialIndexAvailable: null,
        crsDetected: null,
        seriesMatch: 'unverified',
        featuresCountHint: null,
        summary: detail,
        checks,
      };
    }
  }

  const fileExists = httpStatus !== null && httpStatus >= 200 && httpStatus < 300;
  checks.push({
    id: 'existence',
    label: 'Existencia del archivo',
    status: fileExists ? 'pass' : 'fail',
    detail: fileExists
      ? `Archivo accesible (${formatBytesHuman(contentLengthBytes)}).`
      : httpStatus === 404 || httpStatus === 410
        ? `Archivo no encontrado en el servidor (HTTP ${httpStatus}).`
        : `No se pudo acceder al archivo (HTTP ${httpStatus ?? 'sin respuesta'}).`,
  });

  checks.push({
    id: 'http-status',
    label: 'Respuesta HTTP',
    status: fileExists ? 'pass' : 'fail',
    detail: fileExists
      ? `HTTP ${httpStatus} correcto${etag ? ` · ETag presente` : ''}.`
      : `El servidor devolvió HTTP ${httpStatus ?? 'error de red'}.`,
  });

  checks.push({
    id: 'cors',
    label: 'Compatibilidad CORS',
    status: corsCompatible ? 'pass' : 'fail',
    detail: corsCompatible
      ? 'Acceso cross-origin permitido desde navegador (compatible con GitHub Pages).'
      : 'El servidor no permite solicitudes CORS desde el navegador.',
  });

  checks.push({
    id: 'http-range',
    label: 'Consultas parciales (HTTP Range)',
    status: rangeSupported
      ? 'pass'
      : expectedFormat === 'fgb'
        ? 'warn'
        : 'info',
    detail: rangeSupported
      ? 'HTTP 206 Partial Content / Accept-Ranges: bytes soportado (lectura espacial parcial habilitada).'
      : expectedFormat === 'fgb'
        ? 'El servidor no devolvió HTTP 206; no podrá consultar únicamente el BBOX del AOI y requeriría descarga completa.'
        : 'No requerido para este formato (descarga del archivo y recorte local en cliente).',
  });

  const detectedFormat =
    prefixBytes.length > 0 ? detectFormatFromMagicBytes(prefixBytes) : 'unknown';

  let formatStatus: ExternalProbeCheckItem['status'] = 'warn';
  let formatDetail = 'No se pudo identificar la firma binaria del archivo.';

  if (detectedFormat === 'html') {
    formatStatus = 'fail';
    formatDetail =
      'El servidor devolvió una página HTML/XML (p. ej. portal de acceso o error 404), no un archivo vectorial.';
  } else if (detectedFormat === expectedFormat) {
    formatStatus = 'pass';
    formatDetail = `Firma verificada: coincide con el formato seleccionado (${expectedFormat.toUpperCase()}).`;
  } else if (detectedFormat !== 'unknown') {
    formatStatus = 'warn';
    formatDetail = `El archivo real parece ser ${detectedFormat.toUpperCase()}, pero el selector indica ${expectedFormat.toUpperCase()}.`;
  } else if (!fileExists) {
    formatStatus = 'fail';
    formatDetail = 'Sin contenido válido para inspeccionar el formato.';
  }

  checks.push({
    id: 'format',
    label: 'Formato real del archivo',
    status: formatStatus,
    detail: formatDetail,
  });

  // 3. Spatial index & CRS inspection
  let spatialIndexAvailable: boolean | null = null;
  let crsDetected: string | null = catalogEntry?.crs ?? null;
  let featuresCountHint: number | null = null;
  let fgbMetaText = '';

  if (fileExists && detectedFormat === 'fgb') {
    const fgbHeader = await inspectFlatGeobufHeader(safeUrl, signal);
    if (fgbHeader) {
      spatialIndexAvailable = fgbHeader.indexNodeSize > 0;
      featuresCountHint = Number.isFinite(fgbHeader.featuresCount)
        ? fgbHeader.featuresCount
        : null;
      const headerCrs = formatFgbCrs(fgbHeader);
      if (headerCrs) crsDetected = headerCrs;
      fgbMetaText = [fgbHeader.title, fgbHeader.description, fgbHeader.metadata]
        .filter(Boolean)
        .join(' ');
    }
  } else if (fileExists && detectedFormat === 'geojson') {
    const textPreview = new TextDecoder('utf-8', { fatal: false }).decode(
      prefixBytes
    );
    const epsgMatch = textPreview.match(/EPSG[:/]+(\d{4,5})/i);
    if (epsgMatch) {
      crsDetected = `EPSG:${epsgMatch[1]}`;
    } else if (!crsDetected) {
      crsDetected = 'EPSG:4326 (estándar RFC 7946 esperado)';
    }
  } else if (fileExists && detectedFormat === 'zip' && !crsDetected) {
    crsDetected = 'Se leerá desde el archivo .prj dentro del ZIP (reproyección automática si es EPSG:6372)';
  }

  checks.push({
    id: 'spatial-index',
    label: 'Índice espacial',
    status:
      detectedFormat === 'fgb'
        ? spatialIndexAvailable === true
          ? 'pass'
          : spatialIndexAvailable === false
            ? 'warn'
            : 'info'
        : 'info',
    detail:
      detectedFormat === 'fgb'
        ? spatialIndexAvailable === true
          ? `Índice R-Tree empaquetado detectado${
              featuresCountHint !== null
                ? ` (${featuresCountHint.toLocaleString('es-MX')} polígonos totales)`
                : ''
            }: permite consultas espaciales parciales sobre el AOI.`
          : spatialIndexAvailable === false
            ? 'El archivo FlatGeobuf no contiene índice espacial R-Tree; requerirá lectura secuencial completa.'
            : 'No se pudo inspeccionar el encabezado del índice espacial FlatGeobuf.'
        : 'No aplica para GeoJSON/Shapefile ZIP (el filtrado espacial se aplica tras descargar el archivo).',
  });

  checks.push({
    id: 'crs',
    label: 'Sistema de referencia (CRS)',
    status: crsDetected ? 'pass' : 'info',
    detail: crsDetected
      ? crsDetected
      : 'No declarado en encabezados; se validará al inspeccionar las coordenadas del archivo.',
  });

  // 4. Correspondence with selected INEGI series
  const activeSeriesMeta = INEGI_SERIES_MAP[selectedSeriesId];
  const inferredSeries =
    catalogEntry?.seriesId ??
    inferSeriesHintFromText(`${safeUrl} ${fgbMetaText}`);

  let seriesMatch: ExternalUrlProbeResult['seriesMatch'] = 'unverified';
  let seriesStatus: ExternalProbeCheckItem['status'] = 'info';
  let seriesDetail = `Sin identificador explícito de serie en la URL/encabezado; confirme que el archivo corresponde a la ${activeSeriesMeta.label}.`;

  if (inferredSeries) {
    if (inferredSeries === selectedSeriesId) {
      seriesMatch = 'match';
      seriesStatus = 'pass';
      seriesDetail = `Corresponde a la ${activeSeriesMeta.label} (${activeSeriesMeta.referenceYear}).`;
    } else {
      seriesMatch = 'mismatch';
      seriesStatus = 'warn';
      seriesDetail = `Posible discrepancia: la fuente parece corresponder a la Serie ${inferredSeries}, pero está seleccionada la ${activeSeriesMeta.label}.`;
    }
  }

  checks.push({
    id: 'series-match',
    label: 'Correspondencia con la serie',
    status: seriesStatus,
    detail: seriesDetail,
  });

  const ok =
    fileExists &&
    corsCompatible &&
    detectedFormat !== 'html' &&
    detectedFormat !== 'unknown';

  const summary = ok
    ? `Conexión verificada (${detectedFormat.toUpperCase()}${
        rangeSupported ? ' · HTTP Range activo' : ''
      }${spatialIndexAvailable ? ' · Índice R-Tree' : ''}).`
    : checks.find((c) => c.status === 'fail')?.detail ??
      'La fuente remota presentó advertencias de compatibilidad.';

  return {
    url: safeUrl,
    label,
    ok,
    checkedAt,
    httpStatus,
    contentLengthBytes,
    etag,
    lastModified,
    corsCompatible,
    rangeSupported,
    detectedFormat,
    spatialIndexAvailable,
    crsDetected,
    seriesMatch,
    featuresCountHint,
    summary,
    checks,
  };
}
