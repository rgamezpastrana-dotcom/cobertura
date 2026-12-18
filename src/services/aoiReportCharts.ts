import type { jsPDF } from 'jspdf';
import type { AoiReportSnapshot } from '../types/aoiReport';
import { formatCategoryLabelWithCode } from '../utils/thematicCode';
import { formatReportNumber } from './aoiReportSnapshot';

const NO_DATA_COLOR = '#CBD5CE';

export interface ChartSliceItem {
  code: string;
  name: string;
  color: string;
  areaHectares: number;
  pctOfAoi: number;
  isNoData?: boolean;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#6C7D72').replace('#', '').trim();
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [108, 125, 114];
}

export function buildChartSlices(snapshot: AoiReportSnapshot): ChartSliceItem[] {
  const items: ChartSliceItem[] = snapshot.categories.map((c) => ({
    code: c.code,
    name: c.name,
    color: c.color,
    areaHectares: c.areaHectares,
    pctOfAoi: c.pctOfAoi,
  }));

  if (snapshot.noDataAreaHectares >= 0.01) {
    const noDataPct =
      snapshot.aoiAreaHectares > 0
        ? (snapshot.noDataAreaHectares / snapshot.aoiAreaHectares) * 100
        : 0;
    items.push({
      code: 'S/D',
      name: 'Sin información',
      color: NO_DATA_COLOR,
      areaHectares: snapshot.noDataAreaHectares,
      pctOfAoi: noDataPct,
      isNoData: true,
    });
  }

  return items;
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(3, maxChars - 1))}…`;
}

/**
 * Draws a crisp, pure-vector donut chart directly onto a jsPDF document
 * using native PDF filled polygon wedges and searchable native text.
 * - Uses identical colors to the map and table.
 * - Displays total AOI surface inside the donut center.
 * - Includes "Sin información" slice when applicable.
 * - Avoids overlapping labels by using a structured complementary legend
 *   alongside the donut and labeling only clear wedges (>= 6%).
 *
 * Returns the bottom Y coordinate (mm) after drawing.
 */
export function drawVectorDonutChartInPdf(params: {
  doc: jsPDF;
  snapshot: AoiReportSnapshot;
  x: number;
  y: number;
  widthMm: number;
  ensureSpace: (neededMm: number) => void;
  getCurrentY: () => number;
  setCurrentY: (nextY: number) => void;
}): number {
  const { doc, snapshot, x, widthMm, ensureSpace, getCurrentY, setCurrentY } =
    params;

  const slices = buildChartSlices(snapshot);
  const totalSliceValue = slices.reduce((s, item) => s + Math.max(0, item.areaHectares), 0);
  if (slices.length === 0 || totalSliceValue <= 0) return getCurrentY();

  const maxLegendRows = Math.min(slices.length, 16);
  const rowH = 4.6;
  const legendNeededH = maxLegendRows * rowH + (slices.length > 16 ? 5 : 2);
  const donutDiam = Math.min(54, widthMm * 0.34);
  const boxH = Math.max(donutDiam + 14, legendNeededH + 14);

  ensureSpace(boxH + 6);
  const topY = getCurrentY();

  // White academic card border
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(214, 223, 216);
  doc.setLineWidth(0.25);
  doc.rect(x, topY, widthMm, boxH, 'FD');

  // Card title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(23, 35, 27);
  doc.text(
    'Distribución porcentual de vegetación y uso del suelo (gráfica de dona)',
    x + 3.5,
    topY + 5.5
  );

  // Donut geometry
  const outerR = donutDiam / 2;
  const innerR = outerR * 0.56;
  const cx = x + 6 + outerR;
  const cy = topY + 9 + (boxH - 11) / 2;

  let startAngle = -Math.PI / 2; // Start at 12 o'clock

  for (const slice of slices) {
    const frac = slice.areaHectares / totalSliceValue;
    const sweep = frac * Math.PI * 2;
    if (sweep <= 0.0005) continue;

    const endAngle = startAngle + sweep;
    const steps = Math.max(6, Math.ceil((sweep / (Math.PI * 2)) * 72));
    const [r, g, b] = hexToRgb(slice.color);

    // Build closed ring segment polygon from outer arc -> inner arc reversed
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + (sweep * i) / steps;
      pts.push([cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR]);
    }
    for (let i = steps; i >= 0; i--) {
      const a = startAngle + (sweep * i) / steps;
      pts.push([cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR]);
    }

    const relLines: Array<[number, number]> = [];
    for (let i = 1; i < pts.length; i++) {
      relLines.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
    }

    doc.setFillColor(r, g, b);
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.2);
    doc.lines(relLines, pts[0][0], pts[0][1], [1, 1], 'FD', true);

    // Draw clean percentage label ONLY on spacious slices (>= 7%) to prevent overlaps
    if (frac >= 0.07) {
      const midA = startAngle + sweep / 2;
      const labelR = (outerR + innerR) / 2;
      const lx = cx + Math.cos(midA) * labelR;
      const ly = cy + Math.sin(midA) * labelR;
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      if (luminance < 145) {
        doc.setTextColor(255, 255, 255);
      } else {
        doc.setTextColor(23, 35, 27);
      }
      doc.text(`${slice.pctOfAoi.toFixed(1)}%`, lx, ly + 1.1, {
        align: 'center',
      });
    }

    startAngle = endAngle;
  }

  // Center KPI inside donut hole: Total AOI surface
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(108, 125, 114);
  doc.text('Superficie AOI', cx, cy - 3.2, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(23, 35, 27);
  doc.text(`${formatReportNumber(snapshot.aoiAreaHectares, 1)} ha`, cx, cy + 1.2, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(75, 93, 81);
  doc.text(`${formatReportNumber(snapshot.aoiAreaSqKm, 2)} km²`, cx, cy + 5.0, {
    align: 'center',
  });

  // Complementary non-overlapping legend on the right
  const legX = cx + outerR + 8;
  const legW = Math.max(40, x + widthMm - legX - 3.5);
  let ly = topY + 10.5;
  const maxNameChars = Math.max(18, Math.floor((legW - 24) / 1.65));

  for (let i = 0; i < maxLegendRows; i++) {
    const item = slices[i];
    const [r, g, b] = hexToRgb(item.color);
    doc.setFillColor(r, g, b);
    doc.setDrawColor(120, 130, 124);
    doc.setLineWidth(0.15);
    doc.rect(legX, ly - 2.4, 2.8, 2.8, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(23, 35, 27);
    const isRaster = snapshot.methodology.dataNature === 'raster-zonal';
    const rawLabel = item.isNoData
      ? snapshot.hasThematicCodes
        ? `[${item.code}] ${item.name}`
        : item.name
      : formatCategoryLabelWithCode(
          item.name,
          item.code,
          snapshot.hasThematicCodes,
          'prefix',
          { isRaster }
        );
    const labelStr = truncateText(rawLabel, maxNameChars);
    doc.text(labelStr, legX + 4.2, ly);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(27, 67, 50);
    doc.text(`${formatReportNumber(item.pctOfAoi, 2)}%`, x + widthMm - 3.5, ly, {
      align: 'right',
    });

    ly += rowH;
  }

  if (slices.length > maxLegendRows) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.8);
    doc.setTextColor(108, 125, 114);
    doc.text(
      `+ ${slices.length - maxLegendRows} categorías menores (véase tabla completa de resultados).`,
      legX,
      ly + 0.6
    );
  }

  const nextY = topY + boxH + 4;
  setCurrentY(nextY);
  return nextY;
}

/**
 * Draws a crisp, pure-vector horizontal bar chart directly onto a jsPDF document
 * sorted descending by area (ha), displaying exact category colors, hectares,
 * and percentage relative to the AOI. Automatically paginates cleanly when there
 * are numerous categories without clipping rows.
 */
export function drawVectorHorizontalBarChartInPdf(params: {
  doc: jsPDF;
  snapshot: AoiReportSnapshot;
  x: number;
  widthMm: number;
  ensureSpace: (neededMm: number) => void;
  getCurrentY: () => number;
  setCurrentY: (nextY: number) => void;
}): number {
  const { doc, snapshot, x, widthMm, ensureSpace, getCurrentY, setCurrentY } =
    params;

  const slices = buildChartSlices(snapshot);
  if (slices.length === 0) return getCurrentY();

  const maxAreaHa = Math.max(
    1e-6,
    ...slices.map((s) => s.areaHectares)
  );

  // Split into clean page-safe chunks of at most 18 bars so large category lists never clip
  const chunkSize = 18;
  const totalChunks = Math.ceil(slices.length / chunkSize);

  for (let c = 0; c < totalChunks; c++) {
    const chunk = slices.slice(c * chunkSize, (c + 1) * chunkSize);
    const rowH = 6.2;
    const headerH = 10;
    const footerH = 6.5;
    const boxH = headerH + chunk.length * rowH + footerH;

    ensureSpace(boxH + 5);
    const topY = getCurrentY();

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(214, 223, 216);
    doc.setLineWidth(0.25);
    doc.rect(x, topY, widthMm, boxH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(23, 35, 27);
    const suffix =
      totalChunks > 1 ? ` (parte ${c + 1} de ${totalChunks})` : '';
    doc.text(
      `Superficie por categoría de vegetación y uso del suelo (ha y % del AOI)${suffix}`,
      x + 3.5,
      topY + 5.6
    );

    const labelColW = Math.min(72, widthMm * 0.39);
    const valueColW = 36;
    const barStartX = x + 3.5 + labelColW + 2;
    const barMaxW = Math.max(30, widthMm - 7 - labelColW - valueColW - 4);
    const maxLabelChars = Math.max(22, Math.floor(labelColW / 1.55));

    // Subtle vertical gridlines at 0%, 50%, 100% of maxAreaHa
    doc.setDrawColor(232, 238, 234);
    doc.setLineWidth(0.2);
    for (const frac of [0, 0.5, 1]) {
      const gx = barStartX + barMaxW * frac;
      doc.line(gx, topY + headerH - 1, gx, topY + boxH - footerH);
    }

    let ry = topY + headerH + 3.6;
    for (const item of chunk) {
      const [r, g, b] = hexToRgb(item.color);

      // Category label
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.0);
      doc.setTextColor(23, 35, 27);
      const isRaster = snapshot.methodology.dataNature === 'raster-zonal';
      const rawLabel = item.isNoData
        ? snapshot.hasThematicCodes
          ? `[${item.code}] ${item.name}`
          : item.name
        : formatCategoryLabelWithCode(
            item.name,
            item.code,
            snapshot.hasThematicCodes,
            'prefix',
            { isRaster }
          );
      const label = truncateText(rawLabel, maxLabelChars);
      doc.text(label, x + 3.5, ry);

      // Background track
      doc.setFillColor(244, 246, 244);
      doc.rect(barStartX, ry - 3.0, barMaxW, 3.8, 'F');

      // Filled bar
      const barW = Math.max(0.8, (item.areaHectares / maxAreaHa) * barMaxW);
      doc.setFillColor(r, g, b);
      doc.setDrawColor(90, 105, 95);
      doc.setLineWidth(0.12);
      doc.rect(barStartX, ry - 3.0, barW, 3.8, 'FD');

      // Numeric value: ha & %
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.9);
      doc.setTextColor(23, 35, 27);
      const valText = `${formatReportNumber(
        item.areaHectares,
        2
      )} ha (${formatReportNumber(item.pctOfAoi, 2)}%)`;
      doc.text(valText, x + widthMm - 3.5, ry, { align: 'right' });

      ry += rowH;
    }

    // X-axis reference ticks
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(108, 125, 114);
    const axisY = topY + boxH - 2.2;
    doc.text('0 ha', barStartX, axisY, { align: 'left' });
    doc.text(
      `${formatReportNumber(maxAreaHa / 2, 1)} ha`,
      barStartX + barMaxW / 2,
      axisY,
      { align: 'center' }
    );
    doc.text(`${formatReportNumber(maxAreaHa, 1)} ha`, barStartX + barMaxW, axisY, {
      align: 'right',
    });

    setCurrentY(topY + boxH + 4);
  }

  return getCurrentY();
}
