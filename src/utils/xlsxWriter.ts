import JSZip from 'jszip';

export type XlsxCellValue = string | number | boolean | null | undefined;

export interface XlsxWorksheetSpec {
  name: string;
  headers: string[];
  rows: XlsxCellValue[][];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31) || 'Hoja';
  let candidate = cleaned;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = `_${suffix++}`;
    candidate = `${cleaned.slice(0, 31 - tag.length)}${tag}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function columnIndexToLetters(colIndex: number): string {
  let n = colIndex + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(sheet: XlsxWorksheetSpec): string {
  const allRows: XlsxCellValue[][] = [sheet.headers, ...sheet.rows];
  const colWidths = sheet.headers.map((h) => Math.max(10, Math.min(44, h.length + 3)));

  const rowXmlParts: string[] = [];

  for (let rIdx = 0; rIdx < allRows.length; rIdx++) {
    const row = allRows[rIdx];
    const rowNum = rIdx + 1;
    const styleAttr = rIdx === 0 ? ' s="1"' : '';
    const cellsXml: string[] = [];

    for (let cIdx = 0; cIdx < row.length; cIdx++) {
      const val = row[cIdx];
      if (val === null || val === undefined || val === '') continue;
      const cellRef = `${columnIndexToLetters(cIdx)}${rowNum}`;

      if (typeof val === 'number' && Number.isFinite(val)) {
        const len = String(val).length + 2;
        if (cIdx < colWidths.length && len > colWidths[cIdx]) {
          colWidths[cIdx] = Math.min(44, len);
        }
        cellsXml.push(`<c r="${cellRef}"${styleAttr}><v>${val}</v></c>`);
      } else {
        const str = typeof val === 'boolean' ? (val ? 'Sí' : 'No') : String(val);
        const len = str.length + 2;
        if (cIdx < colWidths.length && len > colWidths[cIdx]) {
          colWidths[cIdx] = Math.min(48, len);
        }
        cellsXml.push(
          `<c r="${cellRef}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(str)}</t></is></c>`
        );
      }
    }

    rowXmlParts.push(`<row r="${rowNum}">${cellsXml.join('')}</row>`);
  }

  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    `</worksheet>`
  );
}

/**
 * Generates a real, standards-compliant OOXML Excel (.xlsx) workbook with multiple
 * worksheets using JSZip (zero external vulnerable spreadsheet dependencies).
 */
export async function createXlsxWorkbookBlob(
  sheets: XlsxWorksheetSpec[]
): Promise<Blob> {
  if (sheets.length === 0) {
    throw new Error('No hay tablas de resultados disponibles para exportar a XLSX.');
  }

  const zip = new JSZip();
  const usedNames = new Set<string>();
  const normalizedSheets = sheets.map((s, idx) => ({
    ...s,
    safeName: sanitizeSheetName(s.name, usedNames),
    sheetIndex: idx + 1,
  }));

  const contentTypesOverrides = normalizedSheets
    .map(
      (s) =>
        `<Override PartName="/xl/worksheets/sheet${s.sheetIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      contentTypesOverrides +
      `</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`
  );

  const sheetsEntriesXml = normalizedSheets
    .map(
      (s) =>
        `<sheet name="${escapeXml(s.safeName)}" sheetId="${s.sheetIndex}" r:id="rId${s.sheetIndex}"/>`
    )
    .join('');

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${sheetsEntriesXml}</sheets>` +
      `</workbook>`
  );

  const wbRelsXml = [
    ...normalizedSheets.map(
      (s) =>
        `<Relationship Id="rId${s.sheetIndex}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.sheetIndex}.xml"/>`
    ),
    `<Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      wbRelsXml +
      `</Relationships>`
  );

  // Minimal clean styles: style 0 = default body, style 1 = bold forest-tinted header
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="2">` +
      `<font><sz val="10"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="10"/><color rgb="FF1B4332"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="3">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFE6F0EA"/><bgColor indexed="64"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="2">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `</cellXfs>` +
      `</styleSheet>`
  );

  for (const s of normalizedSheets) {
    zip.file(`xl/worksheets/sheet${s.sheetIndex}.xml`, buildWorksheetXml(s));
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    compression: 'DEFLATE',
  });
}
