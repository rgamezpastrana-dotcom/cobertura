/**
 * Official thematic key (CLAVE) detection, validation, and dynamic formatting.
 *
 * Scientific rules enforced across GeoCOVER (results panel, legends, CSV, XLSX, PDF):
 * - Only official thematic identification attributes (e.g. CVE_UNION, CLAVE, CLAVEFOT,
 *   CVE_VEG, CVE_USO, COD_VEG, CODIGO) are accepted as thematic keys.
 * - Record identifiers (OBJECTID, FID, ID, GID, OID, ROWID, etc.) are strictly rejected.
 * - Fictitious, consecutive, or placeholder values (S/C, N/A, No aplicable, -, 0, etc.)
 *   are treated as absent — never invented or displayed as official thematic keys.
 * - When NO category has an official thematic key, the CLAVE column is completely omitted
 *   and the official metadata note is documented.
 * - When only SOME categories lack a key, the CLAVE column is retained and missing
 *   entries explicitly display «No disponible».
 */

export const NO_THEMATIC_CODES_METADATA_NOTE =
  'La fuente vectorial utilizada no proporciona claves temáticas equivalentes para las categorías analizadas.';

export const MISSING_THEMATIC_CODE_LABEL = 'No disponible';

/**
 * Whitelist of official thematic code attribute names used across INEGI USyV Series I–VII
 * and equivalent official Mexican vegetation/land-use vector products.
 */
export const OFFICIAL_INEGI_THEMATIC_CODE_FIELDS: readonly string[] = [
  'CVE_UNION',
  'CLAVE',
  'CLAVEFOT',
  'CLAVE_FOT',
  'CVE_VEG',
  'CVE_USO',
  'COD_VEG',
  'CVE_COB',
  'CVE_USV',
  'CLV_VEG',
  'CLV_USO',
  'CODIGO',
  'CVE',
];

/**
 * Record-level and geometric identifiers that MUST NEVER be used as thematic keys.
 */
const FORBIDDEN_RECORD_ID_FIELDS = new Set<string>([
  'objectid',
  'objectid_1',
  'fid',
  'fid_1',
  'id',
  'gid',
  'oid',
  'rowid',
  'seq',
  'feature_id',
  'featureid',
  'cov_',
  'cov_id',
  'area',
  'perimeter',
  'hectares',
  'shape_area',
  'shape_leng',
  'shape_len',
]);

const PLACEHOLDER_CODES = new Set<string>([
  '',
  's/c',
  'sc',
  's/d',
  'sd',
  'n/a',
  'na',
  'n/d',
  'nd',
  'null',
  'undefined',
  'none',
  'ninguno',
  'ninguna',
  'no aplicable',
  'no disponible',
  'no especificado',
  'no especificada',
  'sin clave',
  'sin dato',
  'sin datos',
  'sin informacion',
  '-',
  '—',
  '–',
  '0',
]);

const SYNTHETIC_ID_PATTERN =
  /^(objectid|fid|oid|gid|rowid|id|feat|feature|poly|poligono|clase|cat|row|rec)[_\-\s#:]*\d+$/i;

function normalizeCodeToken(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Returns true if and only if the value represents a real official thematic key
 * (not empty, not a placeholder like S/C or No aplicable, and not a synthetic record ID).
 */
export function isOfficialThematicCode(
  code: string | null | undefined
): boolean {
  if (typeof code !== 'string') return false;
  const trimmed = code.trim();
  if (!trimmed) return false;
  const norm = normalizeCodeToken(trimmed);
  if (PLACEHOLDER_CODES.has(norm)) return false;
  if (SYNTHETIC_ID_PATTERN.test(norm)) return false;
  return true;
}

/**
 * Extracts an official thematic identification attribute from raw vector feature properties.
 * Strictly ignores OBJECTID, FID, ID, GID and other record identifiers, and rejects
 * empty/placeholder values. Returns '' when no official thematic key exists.
 */
export function pickOfficialThematicCodeFromProps(
  props: Record<string, unknown>,
  candidates: readonly string[] = OFFICIAL_INEGI_THEMATIC_CODE_FIELDS
): string {
  const entries = Object.entries(props);

  // Collect record IDs so a generic field (e.g. CODIGO) mirroring OBJECTID/FID is never mistaken for a thematic code
  const recordIdValues = new Set<string>();
  for (const [k, v] of entries) {
    const lk = k.toLowerCase();
    if (
      (lk === 'objectid' || lk === 'objectid_1' || lk === 'fid' || lk === 'gid') &&
      (typeof v === 'number' || typeof v === 'string')
    ) {
      recordIdValues.add(String(v).trim());
    }
  }

  for (const candidate of candidates) {
    const lowerTarget = candidate.toLowerCase();
    if (FORBIDDEN_RECORD_ID_FIELDS.has(lowerTarget)) continue;

    let rawVal: unknown = props[candidate];
    if (rawVal === undefined) {
      const found = entries.find(([k]) => k.toLowerCase() === lowerTarget);
      if (found) rawVal = found[1];
    }

    let strVal = '';
    if (typeof rawVal === 'string') {
      strVal = rawVal.trim();
    } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      strVal = String(rawVal);
    }

    if (!strVal) continue;
    if (!isOfficialThematicCode(strVal)) continue;

    // Guard against generic numeric CODIGO fields that actually store sequential OBJECTID/FID values
    if (
      (lowerTarget === 'codigo' || lowerTarget === 'cve') &&
      /^\d+$/.test(strVal) &&
      recordIdValues.has(strVal) &&
      Number(strVal) > 99
    ) {
      continue;
    }

    return strVal;
  }

  return '';
}

export interface ThematicCodeAvailability {
  /** True when at least one category has a valid official thematic key -> show CLAVE column */
  hasAnyCode: boolean;
  /** True when every category has a valid official thematic key */
  hasAllCodes: boolean;
  /** True when some categories have keys and others do not -> show "No disponible" for missing ones */
  missingSomeCodes: boolean;
  /** Exact official metadata note when CLAVE column is omitted for a vector source */
  metadataNote: string | null;
}

/**
 * Evaluates whether a set of category codes justifies displaying the CLAVE column.
 */
export function evaluateThematicCodeAvailability(
  codes: ReadonlyArray<string | null | undefined>,
  options?: {
    isGeneralized?: boolean;
    isRaster?: boolean;
  }
): ThematicCodeAvailability {
  if (options?.isGeneralized) {
    return {
      hasAnyCode: false,
      hasAllCodes: false,
      missingSomeCodes: false,
      metadataNote: null,
    };
  }

  if (options?.isRaster) {
    const validCount = codes.filter(
      (c) => typeof c === 'string' && c.trim().length > 0
    ).length;
    return {
      hasAnyCode: validCount > 0,
      hasAllCodes: validCount === codes.length && codes.length > 0,
      missingSomeCodes: validCount > 0 && validCount < codes.length,
      metadataNote: null,
    };
  }

  let validCount = 0;
  for (const code of codes) {
    if (isOfficialThematicCode(code)) {
      validCount += 1;
    }
  }

  const hasAnyCode = validCount > 0;
  const hasAllCodes = validCount === codes.length && codes.length > 0;
  return {
    hasAnyCode,
    hasAllCodes,
    missingSomeCodes: hasAnyCode && !hasAllCodes,
    metadataNote: hasAnyCode ? null : NO_THEMATIC_CODES_METADATA_NOTE,
  };
}

/**
 * Formats a CLAVE cell value when the CLAVE column is active.
 * Missing/invalid entries display «No disponible» instead of fictitious or placeholder codes.
 */
export function formatThematicCodeCell(
  code: string | null | undefined,
  options?: { isRaster?: boolean }
): string {
  if (options?.isRaster) {
    return typeof code === 'string' && code.trim()
      ? code.trim()
      : MISSING_THEMATIC_CODE_LABEL;
  }
  return isOfficialThematicCode(code)
    ? String(code).trim()
    : MISSING_THEMATIC_CODE_LABEL;
}

/**
 * Formats a category label for legends, charts, tooltips, and narrative text.
 * Includes the thematic code ONLY when `showCode` is true AND the code is valid;
 * never displays «[S/C]», «[No disponible]», or synthetic IDs.
 */
export function formatCategoryLabelWithCode(
  name: string,
  code: string | null | undefined,
  showCode: boolean,
  style: 'prefix' | 'suffix' = 'suffix',
  options?: { isRaster?: boolean }
): string {
  const valid = options?.isRaster
    ? typeof code === 'string' && code.trim().length > 0
    : isOfficialThematicCode(code);
  if (!showCode || !valid) {
    return name;
  }
  const cleanCode = String(code).trim();
  return style === 'prefix' ? `[${cleanCode}] ${name}` : `${name} [${cleanCode}]`;
}
