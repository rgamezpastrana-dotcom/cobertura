import {
  sampleSpectralColorRamp,
  SPECTRAL_INDEX_MAP,
} from '../config/spectralIndices';
import type {
  AnnualEvolutionPoint,
  IndividualTerritorialStats,
  SnapshotClassDef,
} from '../types/analysis';
import type { LandscapeAnalysisResult } from '../types/landscape';
import type {
  SpectralAreaStats,
  SpectralIndexId,
  SpectralRasterLayer,
  SpectralTemporalProfilePoint,
} from '../types/spectral';
import { canvasToDpiPngBlob } from '../utils/pngDpi';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncateLabel(s: string, maxLen: number): string {
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

/**
 * Generates a clean publication-ready vector SVG for Territorial Land-Cover Composition.
 */
export function buildCompositionChartSvg(
  stats: IndividualTerritorialStats
): string {
  const rows = stats.categories.slice(0, 10);
  const W = 760;
  const rowH = 30;
  const topPad = 56;
  const bottomPad = 38;
  const H = Math.max(240, topPad + rows.length * rowH + bottomPad);
  const labelW = 210;
  const rightPad = 115;
  const plotW = W - labelW - rightPad;
  const maxPct = Math.max(10, ...rows.map((r) => r.pctOfValidArea));

  const bars = rows
    .map((r, i) => {
      const y = topPad + i * rowH;
      const bw = Math.max(2, (r.pctOfValidArea / maxPct) * plotW);
      return [
        `<text x="${labelW - 10}" y="${y + 18}" text-anchor="end" font-size="11.5" fill="#17231B" font-family="Public Sans, Arial, sans-serif">${esc(truncateLabel(r.nameEs, 28))}</text>`,
        `<rect x="${labelW}" y="${y + 5}" width="${bw.toFixed(1)}" height="18" fill="${esc(r.color)}" />`,
        `<text x="${(labelW + bw + 8).toFixed(1)}" y="${y + 18}" font-size="11" fill="#17231B" font-family="IBM Plex Mono, monospace">${r.pctOfValidArea.toFixed(1)}% (${r.areaHectares.toFixed(1)} ha)</text>`,
      ].join('');
    })
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#D6DFD8"/>` +
    `<text x="18" y="26" font-size="14" font-weight="700" fill="#1B4332" font-family="Plus Jakarta Sans, Arial, sans-serif">Composición de la cobertura terrestre (% del área válida)</text>` +
    `<text x="18" y="43" font-size="10.5" fill="#6C7D72" font-family="IBM Plex Mono, monospace">${esc(stats.sourceLabel)} · ${esc(stats.dateLabel)} · Área válida: ${stats.validAreaHa.toFixed(1)} ha</text>` +
    `<line x1="${labelW}" y1="${topPad - 4}" x2="${labelW}" y2="${H - bottomPad + 4}" stroke="#9EB0A3"/>` +
    bars +
    `<text x="${W - 18}" y="${H - 12}" text-anchor="end" font-size="9.5" fill="#6C7D72" font-family="IBM Plex Mono, monospace">GeoCOVER · Superficies geodésicas WGS84</text>` +
    `</svg>`
  );
}

/**
 * Generates a vector SVG for Multi-Year Land Cover Evolution.
 */
export function buildAnnualEvolutionChartSvg(
  points: AnnualEvolutionPoint[],
  classes: SnapshotClassDef[]
): string {
  const W = 760;
  const H = 320;
  const padL = 58;
  const padR = 165;
  const padT = 54;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  // Pick top 5 classes by max share
  const rankedClasses = [...classes]
    .map((c) => ({
      cls: c,
      maxPct: Math.max(0, ...points.map((p) => p.byClassPct[c.code] ?? 0)),
    }))
    .filter((x) => x.maxPct > 0.5)
    .sort((a, b) => b.maxPct - a.maxPct)
    .slice(0, 6);

  const maxY = Math.min(
    100,
    Math.ceil(Math.max(20, ...rankedClasses.map((x) => x.maxPct)) / 10) * 10
  );

  const xOf = (idx: number) =>
    padL +
    (points.length <= 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
  const yOf = (val: number) => padT + plotH - (val / Math.max(1, maxY)) * plotH;

  const gridY = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const val = maxY * f;
      const y = yOf(val);
      return (
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="#EDF1EE"/>` +
        `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#4B5D51" font-family="IBM Plex Mono, monospace">${val.toFixed(0)}%</text>`
      );
    })
    .join('');

  const xLabels = points
    .map(
      (p, idx) =>
        `<text x="${xOf(idx).toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="10.5" fill="#17231B" font-family="IBM Plex Mono, monospace">${esc(p.label)}</text>`
    )
    .join('');

  const linesSvg = rankedClasses
    .map(({ cls }, lIdx) => {
      const coords = points
        .map((p, idx) => `${xOf(idx).toFixed(1)},${yOf(p.byClassPct[cls.code] ?? 0).toFixed(1)}`)
        .join(' ');
      const dots = points
        .map(
          (p, idx) =>
            `<circle cx="${xOf(idx).toFixed(1)}" cy="${yOf(p.byClassPct[cls.code] ?? 0).toFixed(1)}" r="3.2" fill="${esc(cls.color)}"/>`
        )
        .join('');
      const ly = padT + 10 + lIdx * 22;
      const legend =
        `<rect x="${padL + plotW + 14}" y="${ly}" width="11" height="11" fill="${esc(cls.color)}"/>` +
        `<text x="${padL + plotW + 30}" y="${ly + 9.5}" font-size="10.5" fill="#17231B" font-family="Public Sans, Arial, sans-serif">${esc(truncateLabel(cls.nameEs, 18))}</text>`;
      return (
        `<polyline fill="none" stroke="${esc(cls.color)}" stroke-width="2.2" points="${coords}"/>` +
        dots +
        legend
      );
    })
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#D6DFD8"/>` +
    `<text x="18" y="26" font-size="14" font-weight="700" fill="#1B4332" font-family="Plus Jakarta Sans, Arial, sans-serif">Evolución temporal por categoría (% del área válida)</text>` +
    `<text x="18" y="42" font-size="10" fill="#6C7D72" font-family="IBM Plex Mono, monospace">Serie multianual (${points[0]?.label ?? ''}–${points[points.length - 1]?.label ?? ''})</text>` +
    gridY +
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    linesSvg +
    xLabels +
    `</svg>`
  );
}

/**
 * Generates a calibrated color-ramp vector SVG Histogram for Sentinel-2 Spectral Indices.
 */
export function buildSpectralHistogramChartSvg(
  layer: SpectralRasterLayer,
  stats: SpectralAreaStats
): string {
  const def = SPECTRAL_INDEX_MAP[layer.indexId];
  const W = 760;
  const H = 300;
  const padL = 56;
  const padR = 24;
  const padT = 56;
  const padB = 48;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const bins = stats.histogram;
  const maxPct = Math.max(5, ...bins.map((b) => b.pctOfValid));
  const barGap = 2;
  const barW = Math.max(4, plotW / Math.max(1, bins.length) - barGap);
  const span = Math.max(1e-6, def.displayMax - def.displayMin);

  const barsSvg = bins
    .map((b, i) => {
      const x = padL + i * (barW + barGap);
      const bh = (b.pctOfValid / maxPct) * plotH;
      const y = padT + plotH - bh;
      const [r, g, bl] = sampleSpectralColorRamp(
        def.colorStops,
        (b.binCenter - def.displayMin) / span
      );
      const tick =
        i % 3 === 0
          ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 24}" text-anchor="middle" font-size="9.5" fill="#4B5D51" font-family="IBM Plex Mono, monospace">${b.binLabel}</text>`
          : '';
      return (
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="rgb(${r},${g},${bl})"/>` +
        tick
      );
    })
    .join('');

  const yTicks = [0, 0.5, 1]
    .map((f) => {
      const val = maxPct * f;
      const y = padT + plotH - f * plotH;
      return (
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="#EDF1EE"/>` +
        `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#4B5D51" font-family="IBM Plex Mono, monospace">${val.toFixed(0)}%</text>`
      );
    })
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#D6DFD8"/>` +
    `<text x="18" y="26" font-size="14" font-weight="700" fill="#1B4332" font-family="Plus Jakarta Sans, Arial, sans-serif">Histograma espectral · ${esc(layer.indexId)} (${layer.effectiveResolutionM} m)</text>` +
    `<text x="18" y="42" font-size="10" fill="#6C7D72" font-family="IBM Plex Mono, monospace">${esc(layer.dateLabel)} · Media: ${stats.mean.toFixed(3)} · Mediana: ${stats.median.toFixed(3)} · DE: ${stats.stdDev.toFixed(3)}</text>` +
    yTicks +
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    barsSvg +
    `</svg>`
  );
}

/**
 * Generates a vector SVG for Multi-Date Spectral Temporal Profile (Mean, P10, P90).
 */
export function buildSpectralProfileChartSvg(
  indexId: SpectralIndexId,
  profile: SpectralTemporalProfilePoint[]
): string {
  const W = 760;
  const H = 290;
  const padL = 56;
  const padR = 28;
  const padT = 52;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = profile.flatMap((p) => [p.p10, p.mean, p.p90]);
  const minY = Math.min(...allVals, 0);
  const maxY = Math.max(...allVals, minY + 0.1);
  const spanY = Math.max(0.05, maxY - minY);

  const xOf = (i: number) =>
    padL +
    (profile.length <= 1 ? plotW / 2 : (i / (profile.length - 1)) * plotW);
  const yOf = (v: number) => padT + plotH - ((v - minY) / spanY) * plotH;

  const p90Pts = profile.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.p90).toFixed(1)}`).join(' ');
  const meanPts = profile.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.mean).toFixed(1)}`).join(' ');
  const p10Pts = profile.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.p10).toFixed(1)}`).join(' ');

  const xTicks = profile
    .map(
      (p, i) =>
        `<text x="${xOf(i).toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="10" fill="#17231B" font-family="IBM Plex Mono, monospace">${esc(truncateLabel(p.label, 14))}</text>`
    )
    .join('');

  const yTicks = [0, 0.5, 1]
    .map((f) => {
      const val = minY + spanY * f;
      const y = yOf(val);
      return (
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="#EDF1EE"/>` +
        `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#4B5D51" font-family="IBM Plex Mono, monospace">${val.toFixed(2)}</text>`
      );
    })
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#D6DFD8"/>` +
    `<text x="18" y="26" font-size="14" font-weight="700" fill="#1B4332" font-family="Plus Jakarta Sans, Arial, sans-serif">Perfil temporal del índice ${esc(indexId)} (Media, P10 y P90)</text>` +
    `<text x="18" y="42" font-size="10" fill="#6C7D72" font-family="IBM Plex Mono, monospace">${profile.length} fechas observadas · Línea sólida: media · Punteadas: P10–P90</text>` +
    yTicks +
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<polyline fill="none" stroke="#74C476" stroke-width="1.6" stroke-dasharray="4 3" points="${p90Pts}"/>` +
    `<polyline fill="none" stroke="#8C510A" stroke-width="1.6" stroke-dasharray="4 3" points="${p10Pts}"/>` +
    `<polyline fill="none" stroke="#1B4332" stroke-width="2.4" points="${meanPts}"/>` +
    profile
      .map(
        (p, i) =>
          `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(p.mean).toFixed(1)}" r="3.5" fill="#1B4332"/>`
      )
      .join('') +
    xTicks +
    `</svg>`
  );
}

/**
 * Generates a vector SVG for Patch Size Distribution (Number of patches & % Habitat Area).
 */
export function buildPatchDistributionChartSvg(
  result: LandscapeAnalysisResult
): string {
  const bins = result.sizeDistribution;
  const W = 760;
  const H = 300;
  const padL = 56;
  const padR = 54;
  const padT = 56;
  const padB = 48;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxCount = Math.max(1, ...bins.map((b) => b.patchCount));
  const groupW = plotW / Math.max(1, bins.length);
  const bw = Math.max(10, groupW * 0.34);

  const groupsSvg = bins
    .map((b, i) => {
      const gx = padL + i * groupW + groupW * 0.14;
      const hCount = (b.patchCount / maxCount) * plotH;
      const hArea = (b.pctOfHabitatArea / 100) * plotH;
      return (
        `<rect x="${gx.toFixed(1)}" y="${(padT + plotH - hCount).toFixed(1)}" width="${bw.toFixed(1)}" height="${hCount.toFixed(1)}" fill="#2D6A4F"/>` +
        `<rect x="${(gx + bw + 4).toFixed(1)}" y="${(padT + plotH - hArea).toFixed(1)}" width="${bw.toFixed(1)}" height="${hArea.toFixed(1)}" fill="#A67C52"/>` +
        `<text x="${(gx + bw).toFixed(1)}" y="${H - 24}" text-anchor="middle" font-size="10" fill="#17231B" font-family="IBM Plex Mono, monospace">${esc(b.label)}</text>`
      );
    })
    .join('');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` +
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#D6DFD8"/>` +
    `<text x="18" y="26" font-size="14" font-weight="700" fill="#1B4332" font-family="Plus Jakarta Sans, Arial, sans-serif">Distribución del tamaño de parches · ${esc(result.habitatLabels.join(', '))}</text>` +
    `<text x="18" y="42" font-size="10" fill="#6C7D72" font-family="IBM Plex Mono, monospace">NP: ${result.metrics.patchCount} parches · Verde: número de parches (máx. ${maxCount}) · Ocre: % superficie del hábitat (0–100%)</text>` +
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<line x1="${padL + plotW}" y1="${padT}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#9EB0A3"/>` +
    `<text x="${padL - 8}" y="${padT + 4}" text-anchor="end" font-size="10" fill="#2D6A4F" font-family="IBM Plex Mono, monospace">${maxCount}</text>` +
    `<text x="${padL - 8}" y="${padT + plotH + 3}" text-anchor="end" font-size="10" fill="#2D6A4F" font-family="IBM Plex Mono, monospace">0</text>` +
    `<text x="${padL + plotW + 8}" y="${padT + 4}" font-size="10" fill="#7A542E" font-family="IBM Plex Mono, monospace">100%</text>` +
    `<text x="${padL + plotW + 8}" y="${padT + plotH + 3}" font-size="10" fill="#7A542E" font-family="IBM Plex Mono, monospace">0%</text>` +
    groupsSvg +
    `</svg>`
  );
}

/**
 * Rasterizes any standalone vector SVG string into a crisp high-resolution PNG Blob
 * with embedded DPI metadata (300 dpi by default) and explicit canvas cleanup.
 */
export async function rasterizeSvgToDpiPngBlob(
  svgString: string,
  scale = 2,
  dpi = 300
): Promise<{ blob: Blob; dataUrl: string; width: number; height: number }> {
  const widthMatch = svgString.match(/width="(\d+)"/);
  const heightMatch = svgString.match(/height="(\d+)"/);
  const baseW = widthMatch ? Number(widthMatch[1]) : 760;
  const baseH = heightMatch ? Number(heightMatch[1]) : 300;
  const outW = Math.round(baseW * scale);
  const outH = Math.round(baseH * scale);

  const svgBlob = new Blob([svgString], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(svgBlob);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('No se pudo rasterizar la gráfica SVG a PNG.'));
      el.src = url;
    });

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexto 2D no disponible.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    const blob = await canvasToDpiPngBlob(canvas, dpi);
    const dataUrl = canvas.toDataURL('image/png');
    return { blob, dataUrl, width: outW, height: outH };
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = 0;
    canvas.height = 0;
  }
}
